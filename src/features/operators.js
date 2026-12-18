const {
  runWithPin,
  renderOperatorHeader,
  renderUsersAndAudit,
  selectOperatorFromList,
  toggleUserActive,
} = (() => {
  let pendingPinCallback = null;
  let pendingRequiredPermission = null;
  let pinVerifyInFlight = false;
  let auditViewMode = 'table';
  const auditPager = createListPager('auditLogPager', () => renderAuditLog(), () => computeAdaptivePageSize('compact'));
  initSubTabs('users', {
    onChange(subtab) {
      if (subtab === 'backups' && typeof window.refreshBackupChecksumDiag === 'function') {
        window.refreshBackupChecksumDiag();
      }
    }
  });

  function computeMonogram(name) {
    const parts = String(name || 'OP').trim().split(/\s+/).filter(Boolean);
    return parts.length >= 2
      ? (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
      : (parts[0] || 'OP').slice(0, 2).toUpperCase();
  }

  function getOperatorObj(name) {
    return (db.users || []).find(u => u.name === name) || db.users[0];
  }

  async function runWithPin(description, onSuccess, targetOperatorName = null, options = {}) {
    if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) {
      if (typeof LoginGate !== 'undefined') LoginGate.applyAuthPresentation();
      return;
    }

    await syncBeforeAction();
    const opName = targetOperatorName || db.activeOperator;
    const op = getOperatorObj(opName);
    const reqPerm = options?.requiredPermission || null;

    // Sem atalho sem PIN: contas sem PIN configurado precisam definir PIN no login antes de confirmar ações sensíveis.
    if (!op || (!op.hasPin && !op.pinHash && !op.pin)) {
      showToast(`O operador ${opName} ainda não possui PIN configurado. Bloqueie e defina um PIN no login.`, 'warn');
      return;
    }

    pendingPinCallback = onSuccess;
    pendingRequiredPermission = reqPerm;

    const modal = document.getElementById('pinModal');
    const opSelect = document.getElementById('pinModalOperator');
    const candidateUsers = (db.users || []).filter(u =>
      u.active !== false &&
      (u.hasPin || u.pinHash || u.pin) &&
      (!reqPerm || typeof AuthService === 'undefined' || AuthService.hasPermission(u.role, reqPerm))
    );

    if (!candidateUsers.length) {
      showToast('Nenhum operador habilitado com permissão e PIN ativo encontrado para esta ação.', 'warn');
      pendingPinCallback = null;
      pendingRequiredPermission = null;
      return;
    }

    const defaultSelected = candidateUsers.some(u => u.name === opName) ? opName : candidateUsers[0].name;
    opSelect.innerHTML = candidateUsers
      .map(u => `<option value="${escapeHtml(u.name)}" ${u.name === defaultSelected ? 'selected' : ''}>${escapeHtml(u.name)} (${escapeHtml(u.role)})</option>`)
      .join('');

    document.getElementById('pinModalTitle').textContent = reqPerm === 'user:manage' || reqPerm === 'backup:import' || reqPerm === 'handover:validate' || reqPerm === 'record:delete'
      ? 'Autorização de Supervisor / PIN'
      : 'Confirmação por PIN';
    document.getElementById('pinModalDesc').textContent = description;
    const input = document.getElementById('pinModalInput');
    input.value = '';
    clearMsg(document.getElementById('pinModalError'));
    modal.classList.remove('hidden');
    setTimeout(() => input.focus(), 40);
  }

  function closePinModal() {
    document.getElementById('pinModal')?.classList.add('hidden');
    pendingPinCallback = null;
    pendingRequiredPermission = null;
  }

  document.getElementById('pinModalCancel')?.addEventListener('click', closePinModal);
  const pinConfirmBtn = document.getElementById('pinModalConfirm');
  pinConfirmBtn?.addEventListener('click', async () => {
    if (pinVerifyInFlight) return;
    const selectedName = document.getElementById('pinModalOperator').value;
    const pinVal = document.getElementById('pinModalInput').value.trim();
    const errEl = document.getElementById('pinModalError');

    pinVerifyInFlight = true;
    pinConfirmBtn.disabled = true;
    try {
      const verify = await AuthService.verifyCredential(selectedName, pinVal);
      if (!verify.ok) {
        showMsg(errEl, verify.error || 'PIN incorreto para o operador selecionado.', 'err');
        return;
      }
      if (pendingRequiredPermission && !AuthService.hasPermission(verify.user.role, pendingRequiredPermission)) {
        const permLabel = AuthService.PERMISSION_LABELS[pendingRequiredPermission] || pendingRequiredPermission;
        showMsg(errEl, `Acesso negado: perfil "${verify.user.role}" não autoriza "${permLabel}".`, 'err');
        return;
      }

      const cb = pendingPinCallback;
      await syncBeforeAction();
      closePinModal();
      if (cb) await cb(selectedName, verify.user);
    } finally {
      pinVerifyInFlight = false;
      pinConfirmBtn.disabled = false;
    }
  });

  document.getElementById('pinModalInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      document.getElementById('pinModalConfirm').click();
    }
  });

  function syncOperatorFields(name) {
    ['storekeeper', 'loanStorekeeper', 'loanInReceiver', 'handoverOutgoing'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = name;
    });
  }

  function renderOperatorHeader() {
    const select = document.getElementById('activeOperator');
    if (!select) return;
    const activeUsers = (db.users || []).filter(u => u.active !== false);
    if (!activeUsers.some(u => u.name === db.activeOperator)) {
      db.activeOperator = activeUsers[0]?.name || 'Operador Padrão';
    }
    select.innerHTML = activeUsers
      .map(u => `<option value="${escapeHtml(u.name)}" ${u.name === db.activeOperator ? 'selected' : ''}>${escapeHtml(u.name)}</option>`)
      .join('');

    const currentOp = getOperatorObj(db.activeOperator);
    const roleBadge = document.getElementById('operatorRoleBadge');
    if (roleBadge) roleBadge.textContent = currentOp?.role || 'Almoxarife';
    const sideOpEl = document.getElementById('sidebarOperatorName');
    if (sideOpEl) sideOpEl.textContent = db.activeOperator;
    const initials = computeMonogram(db.activeOperator);
    const opAvatarEl = document.getElementById('sidebarOpAvatar');
    if (opAvatarEl) opAvatarEl.textContent = initials;
    const userTriggerBtn = document.getElementById('sidebarUserTriggerBtn');
    if (userTriggerBtn) {
      userTriggerBtn.dataset.tooltip = db.activeOperator;
    }

    ['storekeeper', 'loanStorekeeper', 'loanInReceiver', 'handoverOutgoing'].forEach(id => {
      const el = document.getElementById(id);
      if (el && !el.value.trim()) el.value = db.activeOperator;
    });
    if (typeof checkWithdrawalDraftBanner === 'function') checkWithdrawalDraftBanner();
  }

  async function switchAuthenticatedSessionTo(nextName, pinModalDesc) {
    const targetOp = getOperatorObj(nextName);
    if (!targetOp || targetOp.active === false) return;
    if (!targetOp.hasPin && !targetOp.pinHash) {
      showToast(`"${nextName}" ainda não possui PIN pessoal. Use "Sair" para definir no login.`, 'warn');
      renderOperatorHeader();
      return;
    }

    runWithPin(pinModalDesc, async (confirmedName, verifiedUser) => {
      const res = await Repository.transact('Troca de operador', (working) => {
        working.activeOperator = confirmedName;
        working.auditLog.unshift({
          id: CryptoService.randomId('aud'),
          isoTs: new Date().toISOString(),
          ts: new Date().toLocaleString('pt-BR'),
          operator: confirmedName,
          stationId: PersistenceService.stationId,
          action: 'Troca de operador',
          details: `Operador ativo autenticado: ${confirmedName} (${verifiedUser.role})`
        });
      });
      if (!res.ok) {
        showToast(res.error, 'warn');
        return;
      }
      // Atualiza sessão autenticada para o novo operador confirmado.
      AuthService.switchSessionOperator(confirmedName, verifiedUser);
      syncOperatorFields(confirmedName);
      renderOperatorHeader();
      renderUsersAndAudit();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderReports === 'function') renderReports();
      showToast(`Sessão assumida por ${confirmedName} (${verifiedUser.role}).`);
    }, nextName);
  }

  document.getElementById('activeOperator')?.addEventListener('change', (e) => {
    const nextName = e.target.value;
    e.target.value = db.activeOperator;
    switchAuthenticatedSessionTo(nextName, `Informe o PIN de ${nextName} para assumir a tela.`);
  });

  document.getElementById('switchPinBtn')?.addEventListener('click', () => {
    runWithPin('Selecione o operador e valide o PIN para trocar ou revalidar a sessão.', async (confirmedName, verifiedUser) => {
      await Repository.transact('Validação de operador', (working) => {
        working.activeOperator = confirmedName;
        working.auditLog.unshift({
          id: CryptoService.randomId('aud'),
          isoTs: new Date().toISOString(),
          ts: new Date().toLocaleString('pt-BR'),
          operator: confirmedName,
          stationId: PersistenceService.stationId,
          action: 'Validação de operador',
          details: `Sessão revalidada para ${confirmedName} (${verifiedUser.role})`
        });
      });
      AuthService.switchSessionOperator(confirmedName, verifiedUser);
      syncOperatorFields(confirmedName);
      renderOperatorHeader();
      renderUsersAndAudit();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderReports === 'function') renderReports();
    });
  });

  function syncAuditFilterOptions() {
    const opSelect = document.getElementById('auditOperatorFilter');
    const actSelect = document.getElementById('auditActionFilter');
    if (opSelect) {
      const curOp = opSelect.value;
      const ops = [...new Set((db.auditLog || []).map(x => x.operator).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
      opSelect.innerHTML = '<option value="">Todos</option>' +
        ops.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('');
      if (ops.includes(curOp)) opSelect.value = curOp;
    }
    if (actSelect) {
      const curAct = actSelect.value;
      const acts = [...new Set((db.auditLog || []).map(x => x.action).filter(Boolean))]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'));
      actSelect.innerHTML = '<option value="">Todas</option>' +
        acts.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
      if (acts.includes(curAct)) actSelect.value = curAct;
    }
  }

  function renderAuditLog() {
    syncAuditFilterOptions();
    const logBody = document.getElementById('auditLogBody');
    const tableWrap = document.getElementById('auditTableWrap');
    const timelineWrap = document.getElementById('auditTimelineWrap');
    const pagerEl = document.getElementById('auditLogPager');
    if (!logBody) return;

    document.querySelectorAll('#auditViewSwitch [data-audit-view]').forEach(btn => {
      const active = btn.dataset.auditView === auditViewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
    if (tableWrap) tableWrap.classList.toggle('hidden', auditViewMode !== 'table');
    if (timelineWrap) timelineWrap.classList.toggle('hidden', auditViewMode !== 'timeline');

    const q = (document.getElementById('auditSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
    const opFilter = document.getElementById('auditOperatorFilter')?.value || '';
    const actFilter = document.getElementById('auditActionFilter')?.value || '';

    const list = (db.auditLog || []).filter(item => {
      if (opFilter && item.operator !== opFilter) return false;
      if (actFilter && item.action !== actFilter) return false;
      if (!q) return true;
      return [item.ts, item.operator, item.action, item.details, item.stationId].join(' ').toLocaleLowerCase('pt-BR').includes(q);
    });

    if (!list.length) {
      const emptyTxt = (db.auditLog || []).length ? 'Nenhum registro encontrado para estes filtros.' : 'Nenhuma ação registrada no log.';
      logBody.innerHTML = `<tr><td colspan="4" class="muted">${emptyTxt}</td></tr>`;
      if (timelineWrap) timelineWrap.innerHTML = renderEmptyState(emptyTxt);
      if (pagerEl) pagerEl.innerHTML = '';
      return;
    }

    const page = auditPager.slicePage(list);
    if (auditViewMode === 'timeline' && timelineWrap) {
      timelineWrap.innerHTML = `
        <ul class="activity-timeline">
          ${page.visible.map(item => `
            <li class="timeline-item">
              <span class="user-op-avatar" aria-hidden="true">${escapeHtml(computeMonogram(item.operator))}</span>
              <div style="min-width:0">
                <div><strong>${escapeHtml(item.action)}</strong> <span class="tag role-tag">${escapeHtml(item.operator)}</span>${item.stationId ? ` <span class="muted">· ${escapeHtml(item.stationId)}</span>` : ''}</div>
                <div class="muted" style="overflow-wrap:anywhere">${escapeHtml(item.details)}</div>
              </div>
              <span class="muted grid-date-cell">${escapeHtml(item.ts)}</span>
            </li>
          `).join('')}
        </ul>
      `;
    } else {
      logBody.innerHTML = page.visible.map(item => `
        <tr>
          <td>${escapeHtml(item.ts)}</td>
          <td>${escapeHtml(item.operator)}</td>
          <td><b>${escapeHtml(item.action)}</b></td>
          <td>${escapeHtml(item.details)}</td>
        </tr>
      `).join('');
    }
    if (pagerEl) {
      pagerEl.innerHTML = auditPager.pageFooterHtml(page, 'registros de auditoria');
    }
  }

  function renderRbacMatrix() {
    const matrixEl = document.getElementById('rbacMatrixContainer');
    if (!matrixEl || typeof AuthService === 'undefined') return;
    const roles = ['Supervisor', 'Almoxarife', 'Conferente'];
    const labels = AuthService.PERMISSION_LABELS || {};
    const perms = Object.keys(labels);
    matrixEl.innerHTML = `
      <table class="rbac-matrix-tbl" aria-label="Matriz de permissões por perfil">
        <thead>
          <tr>
            <th>Permissão</th>
            <th title="Supervisor">Sup.</th>
            <th title="Almoxarife">Almox.</th>
            <th title="Conferente">Conf.</th>
          </tr>
        </thead>
        <tbody>
          ${perms.map(perm => `
            <tr>
              <td>${escapeHtml(labels[perm])}</td>
              ${roles.map(r => {
                const ok = AuthService.hasPermission(r, perm);
                return `<td><span class="rbac-mark ${ok ? 'is-yes' : 'is-no'}" aria-label="${ok ? 'Permitido' : 'Restrito'}">${ok ? '✓' : '—'}</span></td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;
  }

  function renderUsersAndAudit() {
    const usersEl = document.getElementById('usersList');
    if (usersEl) {
      usersEl.innerHTML = (db.users || []).map((u, idx) => {
        const hasCredential = Boolean(u.hasPin || u.pinHash);
        const inactive = u.active === false;
        return `
          <div class="user-card${u.name === db.activeOperator ? ' is-current' : ''}${inactive ? ' is-inactive' : ''}">
            <div class="user-identity">
              <span class="user-op-avatar" aria-hidden="true">${escapeHtml(computeMonogram(u.name))}</span>
              <strong>${escapeHtml(u.name)}</strong>
              ${u.name === db.activeOperator ? '<span class="tag done">Em uso</span>' : ''}
              <span class="tag role-tag">${escapeHtml(u.role)}</span>
              <span class="tag pin-tag">${hasCredential ? 'PIN protegido (PBKDF2)' : 'Primeiro acesso (definir PIN)'}</span>
              ${inactive ? '<span class="tag inactive-tag">Inativo</span>' : ''}
            </div>
            <div class="actions user-card-actions">
              <button type="button" class="secondary sm" data-action="select-operator" data-value="${escapeHtml(u.name)}">Usar na tela</button>
              <button type="button" class="secondary sm" data-action="toggle-user-active" data-value="${idx}">${inactive ? 'Ativar' : 'Desativar'}</button>
            </div>
          </div>
        `;
      }).join('');
    }

    const secMetaEl = document.getElementById('systemStationInfo');
    if (secMetaEl && typeof PersistenceService !== 'undefined') {
      secMetaEl.innerHTML = `
        <span>Estação: <code>${escapeHtml(PersistenceService.stationId)}</code></span> ·
        <span>Schema: <b>v${Number(db.schemaVersion || 4)}</b></span> ·
        <span>Revisão local: <b>#${Number(db.revision || 0)}</b></span>
      `;
    }

    renderRbacMatrix();
    renderAuditLog();
    if (typeof window.refreshBackupChecksumDiag === 'function') {
      window.refreshBackupChecksumDiag();
    }
  }

  const debouncedAuditSearch = debounce(() => {
    auditPager.reset();
    renderAuditLog();
  }, 220);

  document.getElementById('auditSearch')?.addEventListener('input', debouncedAuditSearch);
  ['auditOperatorFilter', 'auditActionFilter'].forEach(id => {
    document.getElementById(id)?.addEventListener('change', () => {
      auditPager.reset();
      renderAuditLog();
    });
  });
  document.getElementById('auditViewSwitch')?.addEventListener('click', event => {
    const btn = event.target.closest?.('[data-audit-view]');
    if (!btn) return;
    auditViewMode = btn.dataset.auditView === 'timeline' ? 'timeline' : 'table';
    renderAuditLog();
  });

  function selectOperatorFromList(name) {
    switchAuthenticatedSessionTo(name, `Confirme o PIN de ${name} para assumir a sessão.`);
  }

  async function toggleUserActive(idx) {
    const targetName = db.users[idx]?.name;
    if (!targetName) return;
    if (targetName === db.activeOperator) {
      showMsg(document.getElementById('usersMessage'), 'Não é possível desativar o operador atualmente logado.', 'err');
      return;
    }
    const targetUser = db.users[idx];
    if (targetUser?.active !== false) {
      const otherActiveWithPin = (db.users || []).filter(u =>
        u && u.name !== targetName && u.active !== false && (u.hasPin || u.pinHash)
      );
      if (!otherActiveWithPin.length) {
        showMsg(document.getElementById('usersMessage'), 'Mantenha pelo menos um outro operador ativo com PIN configurado antes de desativar este usuário.', 'err');
        return;
      }
    }

    runWithPin(`Autorização de Supervisor para alterar status de ${targetName}.`, async (confirmedOp) => {
      const res = await Repository.transact('Cadastro de usuário', (working) => {
        const u = working.users.find(x => x.name === targetName);
        if (!u) return { abort: true, error: 'Operador não encontrado.' };
        u.active = u.active === false ? true : false;
        working.auditLog.unshift({
          id: CryptoService.randomId('aud'),
          isoTs: new Date().toISOString(),
          ts: new Date().toLocaleString('pt-BR'),
          operator: confirmedOp,
          stationId: PersistenceService.stationId,
          action: 'Cadastro de usuário',
          details: `${u.name} marcado como ${u.active === false ? 'inativo' : 'ativo'} por ${confirmedOp}`
        });
        return { active: u.active };
      }, { requiredPermission: 'user:manage', actorOverride: confirmedOp });

      if (!res.ok) {
        showMsg(document.getElementById('usersMessage'), res.error, 'err');
        return;
      }

      renderOperatorHeader();
      renderUsersAndAudit();
      showMsg(document.getElementById('usersMessage'), `${targetName} ${res.result.active === false ? 'desativado' : 'ativado'}.`, 'ok');
    }, null, { requiredPermission: 'user:manage' });
  }

  function closeOperatorModal() {
    document.getElementById('operatorModalBackdrop')?.classList.add('hidden');
    clearMsg(document.getElementById('operatorModalError'));
  }

  document.getElementById('openNewOperatorModalBtn')?.addEventListener('click', () => {
    try {
      AuthService.assertAuthorized('user:manage');
    } catch (err) {
      showMsg(document.getElementById('usersMessage'), err.message, 'err');
      return;
    }
    const modal = document.getElementById('operatorModalBackdrop');
    if (!modal) return;
    document.getElementById('newUserName').value = '';
    document.getElementById('newUserPin').value = '';
    document.getElementById('newUserRole').value = 'Almoxarife';
    clearMsg(document.getElementById('operatorModalError'));
    modal.classList.remove('hidden');
    setTimeout(() => document.getElementById('newUserName')?.focus(), 40);
  });
  document.getElementById('operatorModalCancelBtn')?.addEventListener('click', closeOperatorModal);

  document.getElementById('addUserBtn')?.addEventListener('click', () => {
    const name = document.getElementById('newUserName').value.trim();
    const role = document.getElementById('newUserRole').value;
    const pin = document.getElementById('newUserPin').value.trim();
    const msgEl = document.getElementById('operatorModalError') || document.getElementById('usersMessage');

    const existing = (db.users || []).find(u => u.name.toLowerCase() === name.toLowerCase());
    const v = ValidationService.validateUserInput({ name, role, pin, requirePin: !existing });
    if (!v.ok) {
      showMsg(msgEl, v.errors[0], 'err');
      return;
    }

    runWithPin(`Autorização de Supervisor para salvar o operador ${name}.`, async (confirmedOp) => {
      const cred = pin ? await CryptoService.createPinCredential(pin) : null;
      const res = await Repository.transact('Salvar operador', (working) => {
        const match = working.users.find(u => u.name.toLowerCase() === name.toLowerCase());
        if (match) {
          match.role = role;
          match.active = true;
          if (cred) {
            Object.assign(match, cred, { factorySeed: false });
            delete match.pin;
          }
          working.auditLog.unshift({
            id: CryptoService.randomId('aud'),
            isoTs: new Date().toISOString(),
            ts: new Date().toLocaleString('pt-BR'),
            operator: confirmedOp,
            stationId: PersistenceService.stationId,
            action: 'Atualização de usuário',
            details: `Operador ${match.name} atualizado (${role}) por ${confirmedOp}`
          });
        } else {
          const newUser = { name, role, active: true, factorySeed: false, ...(cred || { hasPin: false }) };
          working.users.push(newUser);
          working.auditLog.unshift({
            id: CryptoService.randomId('aud'),
            isoTs: new Date().toISOString(),
            ts: new Date().toLocaleString('pt-BR'),
            operator: confirmedOp,
            stationId: PersistenceService.stationId,
            action: 'Novo usuário',
            details: `Operador ${name} cadastrado (${role}) por ${confirmedOp}`
          });
        }
      }, { requiredPermission: 'user:manage', actorOverride: confirmedOp });

      if (!res.ok) {
        showMsg(msgEl, res.error, 'err');
        return;
      }

      document.getElementById('newUserName').value = '';
      document.getElementById('newUserPin').value = '';
      renderOperatorHeader();
      renderUsersAndAudit();
      closeOperatorModal();
      showMsg(document.getElementById('usersMessage'), 'Operador salvo com PIN criptografado (PBKDF2-SHA256).', 'ok');
      showToast(`Operador ${name} salvo.`);
    }, null, { requiredPermission: 'user:manage' });
  });

  return {
    runWithPin,
    renderOperatorHeader,
    renderUsersAndAudit,
    selectOperatorFromList,
    toggleUserActive,
  };
})();
