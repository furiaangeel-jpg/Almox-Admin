const LoginGate = (() => {
  const $ = id => document.getElementById(id);
  const LAST_OP_KEY = 'almox_last_operator_v1';
  let submitInFlight = false;
  let recoveryInFlight = false;
  let exitTimer = null;

  function gateEl() { return $('loginGate'); }
  function cardEl() { return $('loginCard'); }
  function shellEl() { return document.querySelector('.app-shell'); }
  function bottomNavEl() { return document.querySelector('.bottom-nav'); }

  function prefersReducedMotion() {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function populateLoginOperators() {
    const sel = $('loginOperatorSelect');
    if (!sel) return;
    const users = (db.users || []).filter(u => u && u.active !== false);
    let lastUsed = '';
    try { lastUsed = localStorage.getItem(LAST_OP_KEY) || ''; } catch {}
    const selected = sel.value || (users.some(u => u.name === lastUsed) ? lastUsed : '');

    sel.innerHTML = `<option value="" ${!selected ? 'selected' : ''}>Selecione seu perfil</option>` +
      users.map(u => `
        <option value="${escapeHtml(u.name)}" ${u.name === selected ? 'selected' : ''}>
          ${escapeHtml(u.name)} · ${escapeHtml(u.role)}
        </option>
      `).join('');
    updateLoginModeForSelected();
  }

  function populateRecoveryTargets(preferLoginSelection = false) {
    const select = $('loginRecoveryTarget');
    if (!select) return;

    const activeUsers = (db.users || []).filter(u => u && u.active !== false);
    const loginName = $('loginOperatorSelect')?.value || '';
    const current = select.value;
    const selected = preferLoginSelection && activeUsers.some(u => u.name === loginName)
      ? loginName
      : activeUsers.some(u => u.name === current) ? current
      : activeUsers.some(u => u.name === loginName) ? loginName : '';

    select.innerHTML = '<option value="">Selecione o operador</option>' + activeUsers.map(u => {
      const status = (u.hasPin || u.pinHash || u.pin) ? 'PIN configurado' : 'Primeiro acesso';
      return `<option value="${escapeHtml(u.name)}" ${u.name === selected ? 'selected' : ''}>${escapeHtml(u.name)} · ${escapeHtml(u.role)} · ${status}</option>`;
    }).join('');
  }

  function populateRecoverySupervisors() {
    const select = $('loginRecoverySupervisor');
    if (!select) return;

    const targetName = $('loginRecoveryTarget')?.value || '';
    const current = select.value;
    const supervisors = (db.users || []).filter(u =>
      u && u.active !== false &&
      u.role === 'Supervisor' &&
      u.name !== targetName &&
      Boolean(u.hasPin || u.pinHash || u.pin)
    );

    select.innerHTML = supervisors.length
      ? supervisors.map(u => `<option value="${escapeHtml(u.name)}">${escapeHtml(u.name)} · Supervisor</option>`).join('')
      : '<option value="">Nenhum Supervisor com PIN ativo disponível</option>';

    if (supervisors.some(u => u.name === current)) select.value = current;

    const submit = $('loginRecoverySubmitBtn');
    if (submit) submit.disabled = supervisors.length === 0 || !targetName;
    const hint = $('loginRecoveryHint');
    if (hint) {
      hint.textContent = supervisors.length
        ? 'O Supervisor selecionado precisa informar o próprio PIN para autorizar a troca. A ação ficará registrada na auditoria.'
        : 'Não há outro Supervisor ativo com PIN configurado. Procure o responsável pelo sistema; a tela não permite ignorar essa autorização.';
    }
  }

  function closePinRecoveryPanel(clearFields = true) {
    const panel = $('loginPinRecoveryPanel');
    const trigger = $('loginForgotPinBtn');
    if (panel) panel.hidden = true;
    if (trigger) trigger.setAttribute('aria-expanded', 'false');
    if (clearFields) {
      ['loginRecoverySupervisorPin', 'loginRecoveryNewPin', 'loginRecoveryConfirmPin'].forEach(id => {
        const input = $(id);
        if (input) input.value = '';
      });
      clearMsg($('loginRecoveryMessage'));
    }
  }

  function togglePinRecoveryPanel() {
    const panel = $('loginPinRecoveryPanel');
    const trigger = $('loginForgotPinBtn');
    if (!panel || !trigger) return;
    if (panel.hidden) {
      if (!$('loginOperatorSelect')?.value) {
        triggerErrorFeedback('Selecione primeiro o operador que precisa redefinir o PIN.');
        $('loginOperatorSelect')?.focus();
        return;
      }
      populateRecoveryTargets(true);
      populateRecoverySupervisors();
      panel.hidden = false;
      trigger.setAttribute('aria-expanded', 'true');
      $('loginRecoverySupervisor')?.focus();
    } else {
      closePinRecoveryPanel();
    }
  }

  async function handlePinRecoverySubmit() {
    if (recoveryInFlight) return;

    const targetName = $('loginRecoveryTarget')?.value || '';
    const supervisorName = $('loginRecoverySupervisor')?.value || '';
    const supervisorPin = $('loginRecoverySupervisorPin')?.value || '';
    const newPin = $('loginRecoveryNewPin')?.value || '';
    const confirmPin = $('loginRecoveryConfirmPin')?.value || '';
    const submit = $('loginRecoverySubmitBtn');
    const message = $('loginRecoveryMessage');

    if (!targetName) {
      showMsg(message, 'Selecione o operador que precisa redefinir o PIN.', 'err');
      return;
    }
    if (!supervisorName) {
      showMsg(message, 'Nenhum Supervisor autorizador está disponível nesta estação.', 'err');
      return;
    }

    recoveryInFlight = true;
    if (submit) submit.disabled = true;
    try {
      const result = await AuthService.resetOperatorPinBySupervisor(
        targetName, supervisorName, supervisorPin, newPin, confirmPin
      );
      if (!result.ok) {
        showMsg(message, result.error || 'Não foi possível redefinir o PIN.', 'err');
        return;
      }

      const loginOperator = $('loginOperatorSelect');
      if (loginOperator) loginOperator.value = result.user.name;
      updateLoginModeForSelected();
      showMsg(message, `PIN de ${result.user.name} definido/redefinido e registrado na auditoria. Agora entre com o novo PIN.`, 'ok');
      if ($('loginRecoverySupervisorPin')) $('loginRecoverySupervisorPin').value = '';
      if ($('loginRecoveryNewPin')) $('loginRecoveryNewPin').value = '';
      if ($('loginRecoveryConfirmPin')) $('loginRecoveryConfirmPin').value = '';
      if ($('loginPinInput')) $('loginPinInput').value = '';
      $('loginPinInput')?.focus();
    } catch {
      showMsg(message, 'Falha inesperada ao redefinir o PIN. Nenhuma confirmação de sucesso foi emitida.', 'err');
    } finally {
      recoveryInFlight = false;
      populateRecoverySupervisors();
      if (submit) submit.disabled = !($('loginRecoverySupervisor')?.value) || !($('loginRecoveryTarget')?.value);
    }
  }

  function updateLoginModeForSelected() {
    const sel = $('loginOperatorSelect');
    const pinLabel = $('loginPinLabel');
    const confirmWrap = $('loginPinConfirmWrap');
    const hintEl = $('loginSetupHint');
    const submitLabel = $('loginSubmitBtn')?.querySelector('.login-btn-label');
    const pinInput = $('loginPinInput');
    const confirmInput = $('loginPinConfirmInput');
    if (!sel) return;

    const user = sel.value ? (db.users || []).find(u => u.name === sel.value && u.active !== false) : null;
    const needsSetup = Boolean(user && !user.hasPin && !user.pinHash);

    if (confirmWrap) confirmWrap.hidden = !needsSetup;
    if (pinLabel) pinLabel.textContent = needsSetup ? 'Novo PIN pessoal (4 a 6 dígitos)' : 'PIN de acesso';
    if (submitLabel) submitLabel.textContent = needsSetup ? 'Definir PIN e entrar' : 'Entrar';
    if (hintEl) {
      if (needsSetup) {
        hintEl.hidden = false;
        hintEl.textContent = `Primeiro acesso de ${user.name}: defina seu PIN de 4 a 6 dígitos.`;
      } else {
        hintEl.hidden = true;
      }
    }
    if (pinInput) pinInput.value = '';
    if (confirmInput) confirmInput.value = '';
    clearMsg($('loginError'));

    const recoveryTrigger = $('loginForgotPinBtn');
    if (recoveryTrigger) {
      recoveryTrigger.hidden = !user;
      recoveryTrigger.textContent = needsSetup ? 'Definir PIN com Supervisor' : 'Esqueci meu PIN';
      if (!user) closePinRecoveryPanel();
    }
    if (!$('loginPinRecoveryPanel')?.hidden) populateRecoveryTargets(true);
    populateRecoverySupervisors();
  }

  function triggerErrorFeedback(message) {
    const errEl = $('loginError');
    const card = cardEl();
    showMsg(errEl, message, 'err');
    if (card && !prefersReducedMotion()) {
      card.classList.remove('is-error');
      void card.offsetWidth;
      card.classList.add('is-error');
    }
  }

  function setSubmitLoading(loading) {
    const btn = $('loginSubmitBtn');
    const lbl = btn?.querySelector('.login-btn-label');
    submitInFlight = loading;
    if (!btn) return;
    btn.disabled = loading;
    btn.classList.toggle('is-loading', loading);
    if (lbl) {
      if (loading) lbl.textContent = 'Validando...';
      else updateLoginModeForSelected();
    }
  }

  function applyAuthPresentation({ animateExit = false, animateEnter = false } = {}) {
    const authenticated = typeof AuthService !== 'undefined' && AuthService.isAuthenticated();
    const gate = gateEl();
    const shell = shellEl();
    const nav = bottomNavEl();

    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }

    if (authenticated) {
      const session = AuthService.getSession();
      if (session?.operatorName && session.operatorName !== db.activeOperator) {
        db.activeOperator = session.operatorName;
      }
      if (typeof renderOperatorHeader === 'function') renderOperatorHeader();

      const revealWorkspace = () => {
        if (gate) {
          gate.classList.remove('is-entering', 'is-exiting');
          gate.classList.add('hidden');
          gate.setAttribute('aria-hidden', 'true');
        }
        if (shell) {
          shell.classList.remove('is-locked');
          shell.removeAttribute('inert');
          if (animateExit && !prefersReducedMotion()) {
            shell.classList.add('is-entering');
            setTimeout(() => shell.classList.remove('is-entering'), 360);
          }
        }
        if (nav) nav.classList.remove('hidden');
        window.requestAnimationFrame(() => {
          if (typeof updateSidebarIndicator === 'function') updateSidebarIndicator();
        });
      };

      if (animateExit && gate && !gate.classList.contains('hidden') && !prefersReducedMotion()) {
        gate.classList.remove('is-entering');
        gate.classList.add('is-exiting');
        exitTimer = setTimeout(() => {
          exitTimer = null;
          revealWorkspace();
        }, 230);
      } else {
        revealWorkspace();
      }
    } else {
      if (shell) {
        shell.classList.remove('is-entering');
        shell.classList.add('is-locked');
        shell.setAttribute('inert', '');
      }
      if (nav) nav.classList.add('hidden');
      if (gate) {
        gate.classList.remove('hidden', 'is-exiting');
        gate.setAttribute('aria-hidden', 'false');
        if (animateEnter && !prefersReducedMotion()) {
          gate.classList.remove('is-entering');
          void gate.offsetWidth;
          gate.classList.add('is-entering');
        }
      }
      populateLoginOperators();
      setTimeout(() => {
        const sel = $('loginOperatorSelect');
        if (sel && !sel.value) sel.focus();
        else $('loginPinInput')?.focus();
      }, 60);
    }
    return authenticated;
  }

  async function handleLoginSubmit(event) {
    event?.preventDefault?.();
    if (submitInFlight) return;

    const sel = $('loginOperatorSelect');
    const opName = sel?.value;
    const pin = $('loginPinInput')?.value || '';
    const confirmPin = $('loginPinConfirmInput')?.value || '';

    if (!opName) {
      triggerErrorFeedback('Selecione seu perfil de operador.');
      sel?.focus();
      return;
    }

    const user = (db.users || []).find(u => u.name === opName && u.active !== false);
    const needsSetup = Boolean(user && !user.hasPin && !user.pinHash);

    setSubmitLoading(true);
    clearMsg($('loginError'));
    try {
      const res = needsSetup
        ? await AuthService.setupFirstPinAndLogin(opName, pin, confirmPin)
        : await AuthService.loginWithPin(opName, pin);

      if (!res.ok) {
        setSubmitLoading(false);
        triggerErrorFeedback(res.error || 'PIN inválido para o operador selecionado.');
        $('loginPinInput')?.focus();
        $('loginPinInput')?.select?.();
        return;
      }

      try { localStorage.setItem(LAST_OP_KEY, res.user.name); } catch {}
      if ($('loginPinInput')) $('loginPinInput').value = '';
      if ($('loginPinConfirmInput')) $('loginPinConfirmInput').value = '';
      setSubmitLoading(false);

      applyAuthPresentation({ animateExit: true });
      if (typeof window.onPlatformAuthenticated === 'function') {
        window.onPlatformAuthenticated(res.user);
      }
      showToast(`Bem-vindo(a), ${res.user.name}.`);
    } catch {
      setSubmitLoading(false);
      triggerErrorFeedback('Não foi possível validar o acesso agora.');
    }
  }

  function togglePinVisibility() {
    const inp = $('loginPinInput');
    const btn = $('loginTogglePinBtn');
    if (!inp || !btn) return;
    const nextVisible = inp.type === 'password';
    inp.type = nextVisible ? 'text' : 'password';
    btn.setAttribute('aria-pressed', String(nextVisible));
    btn.setAttribute('aria-label', nextVisible ? 'Ocultar PIN' : 'Mostrar PIN');
    const openIco = btn.querySelector('.eye-open');
    const closedIco = btn.querySelector('.eye-closed');
    if (openIco) openIco.hidden = nextVisible;
    if (closedIco) closedIco.hidden = !nextVisible;
    inp.focus();
  }

  function init() {
    $('loginOperatorSelect')?.addEventListener('change', () => {
      updateLoginModeForSelected();
      if ($('loginOperatorSelect')?.value) {
        $('loginPinInput')?.focus();
      }
    });
    $('loginForm')?.addEventListener('submit', handleLoginSubmit);
    $('loginTogglePinBtn')?.addEventListener('click', togglePinVisibility);
    $('loginForgotPinBtn')?.addEventListener('click', togglePinRecoveryPanel);
    $('loginRecoveryTarget')?.addEventListener('change', () => {
      clearMsg($('loginRecoveryMessage'));
      populateRecoverySupervisors();
    });
    $('loginRecoveryCancelBtn')?.addEventListener('click', () => closePinRecoveryPanel());
    $('loginRecoverySubmitBtn')?.addEventListener('click', handlePinRecoverySubmit);

    function lockNow(reason = 'Bloqueio rápido de balcão') {
      if (typeof AuthService === 'undefined' || !AuthService.isAuthenticated()) return;
      AuthService.logout(reason);
      applyAuthPresentation({ animateEnter: true });
      showToast('Tela bloqueada com segurança.');
    }

    $('logoutBtn')?.addEventListener('click', () => lockNow('Saída manual do operador'));
    $('sidebarLockBtn')?.addEventListener('click', () => lockNow('Bloqueio rápido pelo botão lateral'));

    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'l') {
        if (typeof AuthService !== 'undefined' && AuthService.isAuthenticated()) {
          event.preventDefault();
          lockNow('Atalho rápido Ctrl+L');
        }
      }
    });

    ['click', 'keydown'].forEach(evt => {
      document.addEventListener(evt, () => {
        if (typeof AuthService !== 'undefined' && AuthService.isAuthenticated()) {
          AuthService.touchActivity();
        }
      }, { passive: true });
    });

    setInterval(() => {
      if (typeof AuthService !== 'undefined') {
        const wasLocked = gateEl() && !gateEl().classList.contains('hidden');
        const isAuthed = AuthService.isAuthenticated();
        if (!wasLocked && !isAuthed) {
          applyAuthPresentation({ animateEnter: true });
          showToast('Sessão bloqueada por inatividade.', 'warn');
        }
      }
    }, 30000);

    if (typeof PersistenceService !== 'undefined' && typeof localStorage !== 'undefined' && !localStorage.getItem(DB_KEY)) {
      PersistenceService.recoverCurrentFromIdb().then(rec => {
        const box = $('loginIdbRecoveryBox');
        if (!box || !rec) return;
        const count = (rec.withdrawals?.length || 0) + (rec.loansOut?.length || 0) + (rec.stockItems?.length || 0);
        if (count > 0) {
          box.hidden = false;
          const recoverBtn = $('loginIdbRecoverBtn');
          if (recoverBtn) {
            recoverBtn.onclick = async () => {
              const check = ValidationService.validateDbIntegrity(normalizeDb(rec));
              if (!check.ok) return;
              db = normalizeDb(rec);
              saveDb({ silentSync: true });
              await StorageReadyPromise;
              box.hidden = true;
              populateLoginOperators();
              showToast('Base recuperada do espelho local.');
            };
          }
        }
      }).catch(() => {});
    }
  }

  return {
    init,
    applyAuthPresentation(opts) {
      return applyAuthPresentation({ animateEnter: true, ...(opts || {}) });
    },
    populateLoginOperators
  };
})();
