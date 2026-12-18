const {
  renderLoanOutItems,
  renderLoanInItems,
  renderLoansOut,
  renderLoansInTab,
  getLoanOutDraftItems,
  removeLoanOutItem,
  removeLoanInItem,
  editLoanOut,
  deleteLoanOut,
  deleteLoanIn,
  settleLoanOut,
  openLoanReturnModal,
  selectLoanReference,
  pullLoanItemsToEntry,
  getLoanStatusTag,
  isLoanOverdue,
  restoreLoanDraft,
  discardLoanDraft,
} = (() => {
  let loanOutItems = [];
  let loanInItems = [];
  let editingLoanOutItemIndex = -1;
  let editingLoanInItemIndex = -1;
  let editingLoanId = null;
  let lastCompletedLoanOut = null;
  let lastCompletedLoanIn = null;
  let activeReturnLoanId = null;
  let loanOutIdempotencyKey = Repository.newIdempotencyKey('emp');
  let loanInIdempotencyKey = Repository.newIdempotencyKey('ent');

  const loansOutPager = createListPager('loanRecords', () => renderLoansOut(), () => computeAdaptivePageSize('grid'));
  const loansInPager = createListPager('loanInRecordsList', () => renderLoansInTab(), () => computeAdaptivePageSize('grid'));

  const loanOutHub = initSubTabs('loan_out');
  const loanInHub = initSubTabs('loan_in', {
    onChange(subtab) {
      if (subtab === 'new_loan_in') {
        document.querySelector('#loan_in .hub-tab-btn[data-subtab="history_loan_in"]')?.classList.add('active');
      }
    }
  });

  function getLoanPendingItems(loan) {
    return AlmoxCore.getLoanPendingItems(loan);
  }

  function isLoanOverdue(loan) {
    return AlmoxCore.isLoanOverdue(loan);
  }

  function getLoanStatusTag(loan) {
    const life = AlmoxCore.getLoanLifecycleState(loan);
    return `<span class="tag ${life.tagCls}">${escapeHtml(life.label)}</span>`;
  }

  function recomputeLoanStatus(loan, timestampStr) {
    if (!loan) return;
    const pendingItems = getLoanPendingItems(loan);
    const hasPending = pendingItems.some(it => it.pendingQty > 0);
    if (hasPending) {
      loan.status = 'open';
      loan.returnedAt = null;
    } else {
      loan.status = 'returned';
      loan.returnedAt = loan.returnedAt || timestampStr || new Date().toLocaleString('pt-BR');
    }
  }

  function saveLoanDraft() {
    if (editingLoanId || typeof DraftStore === 'undefined') return;
    DraftStore.save('loan_out', {
      requester: document.getElementById('loanRequester')?.value || '',
      receiver: document.getElementById('loanReceiver')?.value || '',
      sector: document.getElementById('loanSector')?.value || '',
      storekeeper: document.getElementById('loanStorekeeper')?.value || '',
      expectedReturn: document.getElementById('loanExpectedReturn')?.value || '',
      reason: document.getElementById('loanReason')?.value || '',
      notes: document.getElementById('loanNotes')?.value || '',
      items: loanOutItems
    });
  }

  function checkLoanDraftBanner() {
    const banner = document.getElementById('loanDraftBanner');
    if (!banner || typeof DraftStore === 'undefined') return;
    const draft = !editingLoanId ? DraftStore.load('loan_out') : null;
    if (!draft) {
      banner.classList.add('hidden');
      return;
    }
    const textEl = document.getElementById('loanDraftText');
    const count = Array.isArray(draft.items) ? draft.items.length : 0;
    if (textEl) {
      textEl.textContent = `Rascunho de empréstimo salvo (${draft.sector || 'sem destino'} · ${count} item/ns${draft.savedAt ? ` · às ${draft.savedAt}` : ''}).`;
    }
    banner.classList.remove('hidden');
  }

  function restoreLoanDraft() {
    if (typeof DraftStore === 'undefined') return;
    const draft = DraftStore.load('loan_out');
    if (!draft) return;
    document.getElementById('loanRequester').value = draft.requester || '';
    document.getElementById('loanReceiver').value = draft.receiver || '';
    document.getElementById('loanSector').value = draft.sector || '';
    document.getElementById('loanStorekeeper').value = draft.storekeeper || db.activeOperator;
    document.getElementById('loanExpectedReturn').value = draft.expectedReturn || '';
    if (draft.reason) document.getElementById('loanReason').value = draft.reason;
    document.getElementById('loanNotes').value = draft.notes || '';
    loanOutItems = Array.isArray(draft.items) ? draft.items.map(i => ({ ...i })) : [];
    editingLoanOutItemIndex = -1;
    syncLoanReasonUi();
    renderLoanOutItems();
    document.getElementById('loanDraftBanner')?.classList.add('hidden');
    if (loanOutItems.length && draft.requester && draft.receiver && draft.sector) {
      loanOutWizard.goTo(2, { skipValidation: true });
    }
    showToast('Rascunho de empréstimo restaurado.');
  }

  function discardLoanDraft() {
    if (typeof DraftStore === 'undefined') return;
    if (!confirm('Descartar o rascunho salvo de empréstimo?')) return;
    DraftStore.clear('loan_out');
    document.getElementById('loanDraftBanner')?.classList.add('hidden');
    showToast('Rascunho descartado.', 'warn');
  }

  const LOAN_OUT_STAGE_META = Object.freeze({
    1: ['Identificação do empréstimo', 25],
    2: ['Seleção de materiais', 50],
    3: ['Condições e envio', 75],
    4: ['Empréstimo concluído', 100]
  });

  const LOAN_IN_STAGE_META = Object.freeze({
    1: ['Entrada de terceiros · Origem', 34],
    2: ['Entrada de terceiros · Itens', 68],
    3: ['Entrada concluída', 100]
  });

  function markLoanInvalidFields(entries) {
    entries.forEach(([id, ok]) => {
      document.getElementById(id)?.classList.toggle('is-field-invalid', !ok);
    });
  }

  function syncLoanReasonUi() {
    const reasonVal = document.getElementById('loanReason')?.value || '';
    document.querySelectorAll('#loanReasonGrid [data-loan-reason-val]').forEach(card => {
      const selected = card.dataset.loanReasonVal === reasonVal;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
  }

  function syncLoanOutStepChrome(step) {
    const numStep = Math.min(4, Math.max(1, Number(step) || 1));
    const meta = LOAN_OUT_STAGE_META[numStep] || LOAN_OUT_STAGE_META[1];
    const titleEl = document.getElementById('loanOutStageTitle');
    const fillEl = document.getElementById('loanOutProgressFill');
    const gridEl = document.querySelector('#loan_out [data-subtab-panel="new_loan_out"] .ops-bento-grid');
    if (titleEl) titleEl.textContent = meta[0];
    if (fillEl) fillEl.style.width = `${meta[1]}%`;
    if (gridEl) gridEl.classList.toggle('is-done-stage', numStep === 4);
  }

  function syncLoanInStepChrome(step) {
    const numStep = Math.min(3, Math.max(1, Number(step) || 1));
    const meta = LOAN_IN_STAGE_META[numStep] || LOAN_IN_STAGE_META[1];
    const titleEl = document.getElementById('loanInStageTitle');
    const fillEl = document.getElementById('loanInProgressFill');
    const gridEl = document.querySelector('#loan_in [data-subtab-panel="new_loan_in"] .ops-bento-grid');
    if (titleEl) titleEl.textContent = meta[0];
    if (fillEl) fillEl.style.width = `${meta[1]}%`;
    if (gridEl) gridEl.classList.toggle('is-done-stage', numStep === 3);
  }

  function syncLoanPendingBadges() {
    const openLoans = (db.loansOut || []).filter(l => l.status === 'open');
    const overdueCount = openLoans.filter(isLoanOverdue).length;
    [document.getElementById('loanOutHubPendingBadge'), document.getElementById('loanInHubPendingBadge')].forEach(badge => {
      if (!badge) return;
      badge.hidden = openLoans.length === 0;
      badge.textContent = String(openLoans.length);
    });
    const outHeroPill = document.getElementById('loanOutHeroStatusPill');
    if (outHeroPill) {
      outHeroPill.textContent = openLoans.length
        ? `${openLoans.length} em aberto${overdueCount ? ` · ${overdueCount} em atraso` : ' · No prazo'}`
        : 'Empréstimos externos e devoluções';
    }
    const inHeroPill = document.getElementById('loanInHeroStatusPill');
    if (inHeroPill) {
      inHeroPill.textContent = openLoans.length
        ? `${openLoans.length} aguardando devolução`
        : 'Tudo quitado no momento';
    }
  }

  function renderLoanMirrorEmptyHtml() {
    return `
      <div class="ops-mirror-empty">
        <div class="ops-mirror-radar" aria-hidden="true">
          <span class="ops-radar-wave w1"></span>
          <span class="ops-radar-wave w2"></span>
          <span class="ops-radar-wave w3"></span>
          <span class="ops-radar-sweep"></span>
          <span class="ops-radar-core">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/></svg>
          </span>
        </div>
        <strong class="ops-mirror-wait-title">Aguardando o Preenchimento</strong>
      </div>
    `;
  }

  function renderLoanOutMirror(stepOverride) {
    const body = document.getElementById('loanOutMirrorBody');
    const badge = document.getElementById('loanOutMirrorBadge');
    if (!body) return;

    const currentStep = Number.isFinite(stepOverride)
      ? stepOverride
      : (typeof loanOutWizard?.getStep === 'function' ? loanOutWizard.getStep() : 1);
    const useCompleted = currentStep === 4 && lastCompletedLoanOut;
    const source = useCompleted ? lastCompletedLoanOut : {
      requester: document.getElementById('loanRequester')?.value.trim() || '',
      receiver: document.getElementById('loanReceiver')?.value.trim() || '',
      sector: document.getElementById('loanSector')?.value.trim() || '',
      storekeeper: document.getElementById('loanStorekeeper')?.value.trim() || '',
      expectedReturn: document.getElementById('loanExpectedReturn')?.value || '',
      reason: document.getElementById('loanReason')?.value || '',
      notes: document.getElementById('loanNotes')?.value.trim() || '',
      items: loanOutItems
    };

    const items = Array.isArray(source.items) ? source.items : [];
    const totalQty = items.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);
    if (badge) {
      badge.textContent = useCompleted
        ? formatShortProtocol(source.protocol || '')
        : `${items.length} ${items.length === 1 ? 'item' : 'itens'}`;
    }

    const hasAttendance = Boolean(source.sector || source.requester || source.receiver);
    if (!hasAttendance && !items.length) {
      body.innerHTML = renderLoanMirrorEmptyHtml();
      return;
    }

    body.innerHTML = `
      <div class="ops-mirror-meta">
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Empresa / Unidade</span>
          <strong class="ops-mirror-val">${escapeHtml(source.sector || 'Não definida')}</strong>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Solicitante → Recebedor</span>
          <span class="ops-mirror-val">${escapeHtml(source.requester || '—')} → ${escapeHtml(source.receiver || '—')}</span>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Almoxarife</span>
          <span class="ops-mirror-val">${escapeHtml(source.storekeeper || db.activeOperator || '—')}</span>
        </div>
        ${source.expectedReturn ? `
          <div class="ops-mirror-row">
            <span class="ops-mirror-key">Previsão retorno</span>
            <span class="ops-mirror-val">${escapeHtml(source.expectedReturn)}</span>
          </div>` : ''}
        ${source.reason ? `
          <div class="ops-mirror-row">
            <span class="ops-mirror-key">Finalidade</span>
            <span class="ops-mirror-val is-muted">${escapeHtml(source.reason)}</span>
          </div>` : ''}
      </div>
      <div class="ops-mirror-items-head">
        <span>Materiais (${items.length})</span>
        ${items.length ? `<span class="muted">Qtd. total: ${escapeHtml(AlmoxCore.fmt(totalQty))}</span>` : ''}
      </div>
      ${items.length ? `
        <ul class="ops-mirror-list">
          ${items.map((it, i) => `
            <li class="ops-mirror-item">
              <div class="ops-mirror-item-main">
                <div class="ops-mirror-item-name">${escapeHtml(it.product)}</div>
                ${(it.batch || it.expiry) ? `<span class="ops-mirror-item-meta">${[it.batch ? `Lote/Pat. ${escapeHtml(it.batch)}` : '', it.expiry ? `Val. ${escapeHtml(it.expiry)}` : ''].filter(Boolean).join(' · ')}</span>` : ''}
              </div>
              <div class="ops-mirror-item-ctrl">
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-loan-out-qty-delta="${i}:-1" aria-label="Reduzir quantidade">−</button>` : ''}
                <span class="ops-mirror-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-loan-out-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>` : ''}
                ${!useCompleted ? `<button type="button" class="ops-mini-btn is-del" data-action="remove-loan-out-item" data-value="${i}" aria-label="Remover item">×</button>` : ''}
              </div>
            </li>
          `).join('')}
        </ul>
      ` : '<p class="ops-mirror-waiting">Nenhum material adicionado ainda.</p>'}
      ${source.notes ? `<div class="ops-mirror-note"><b>Obs.:</b> ${escapeHtml(source.notes)}</div>` : ''}
    `;
  }

  function renderLoanInMirror(stepOverride) {
    const body = document.getElementById('loanInMirrorBody');
    const badge = document.getElementById('loanInMirrorBadge');
    if (!body) return;

    const currentStep = Number.isFinite(stepOverride)
      ? stepOverride
      : (typeof loanInWizard?.getStep === 'function' ? loanInWizard.getStep() : 1);
    const useCompleted = currentStep === 3 && lastCompletedLoanIn;
    const source = useCompleted ? lastCompletedLoanIn : {
      origin: document.getElementById('loanInOrigin')?.value.trim() || '',
      receiver: document.getElementById('loanInReceiver')?.value.trim() || '',
      sector: document.getElementById('loanInSector')?.value.trim() || '',
      refProtocol: document.getElementById('loanInRefProtocol')?.value.trim() || '',
      notes: document.getElementById('loanInNotes')?.value.trim() || '',
      items: loanInItems
    };

    const items = Array.isArray(source.items) ? source.items : [];
    const totalQty = items.reduce((acc, it) => acc + (Number(it.quantity) || 0), 0);
    if (badge) {
      badge.textContent = useCompleted
        ? formatShortProtocol(source.protocol || '')
        : `${items.length} ${items.length === 1 ? 'item' : 'itens'}`;
    }

    const hasHeader = Boolean(source.sector || source.origin || source.refProtocol);
    if (!hasHeader && !items.length) {
      body.innerHTML = renderLoanMirrorEmptyHtml();
      return;
    }

    body.innerHTML = `
      <div class="ops-mirror-meta">
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Empresa / Unidade</span>
          <strong class="ops-mirror-val">${escapeHtml(source.sector || 'Não definida')}</strong>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Origem</span>
          <span class="ops-mirror-val">${escapeHtml(source.origin || '—')}</span>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Recebido por</span>
          <span class="ops-mirror-val">${escapeHtml(source.receiver || db.activeOperator || '—')}</span>
        </div>
        ${source.refProtocol ? `
          <div class="ops-mirror-row">
            <span class="ops-mirror-key">Referência</span>
            <span class="ops-mirror-val"><span class="protocol-pill">${escapeHtml(formatShortProtocol(source.refProtocol))}</span></span>
          </div>` : ''}
      </div>
      <div class="ops-mirror-items-head">
        <span>Materiais (${items.length})</span>
        ${items.length ? `<span class="muted">Qtd. total: ${escapeHtml(AlmoxCore.fmt(totalQty))}</span>` : ''}
      </div>
      ${items.length ? `
        <ul class="ops-mirror-list">
          ${items.map((it, i) => `
            <li class="ops-mirror-item">
              <div class="ops-mirror-item-main">
                <div class="ops-mirror-item-name">${escapeHtml(it.product)}</div>
                <span class="ops-mirror-item-meta">${[it.condition || '', it.batch ? `Lote/Pat. ${escapeHtml(it.batch)}` : ''].filter(Boolean).join(' · ')}</span>
              </div>
              <div class="ops-mirror-item-ctrl">
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-loan-in-qty-delta="${i}:-1" aria-label="Reduzir quantidade">−</button>` : ''}
                <span class="ops-mirror-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-loan-in-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>` : ''}
                ${!useCompleted ? `<button type="button" class="ops-mini-btn is-del" data-action="remove-loan-in-item" data-value="${i}" aria-label="Remover item">×</button>` : ''}
              </div>
            </li>
          `).join('')}
        </ul>
      ` : '<p class="ops-mirror-waiting">Nenhum material adicionado ainda.</p>'}
      ${source.notes ? `<div class="ops-mirror-note"><b>Obs.:</b> ${escapeHtml(source.notes)}</div>` : ''}
    `;
  }

  function renderLoanOpenSideCards() {
    const openLoans = (db.loansOut || []).filter(l => l.status === 'open');
    const overdueCount = openLoans.filter(isLoanOverdue).length;

    const buildPanelHtml = (mode) => {
      const caption = openLoans.length === 1 ? 'empréstimo em aberto' : 'empréstimos em aberto';
      const sub = overdueCount
        ? `${overdueCount} com retorno em atraso`
        : (openLoans.length ? 'Todos dentro do prazo previsto' : 'Nenhum retorno pendente');
      const toneCls = overdueCount ? 'is-err' : (openLoans.length ? 'is-warn' : 'is-ok');
      const dropCls = overdueCount ? 'is-err' : 'is-warn';

      return `
        <div class="tv-idle-stage">
          <div class="tv-droplet-aura">
            <span class="tv-droplet-ring" aria-hidden="true"></span>
            <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
            <strong class="tv-hero-num ${toneCls}">${openLoans.length}</strong>
          </div>
          <div class="tv-hero-caption">${escapeHtml(caption)}</div>
          <div class="tv-hero-sub">${escapeHtml(sub)}</div>
          <div class="tv-droplets" aria-hidden="true">
            <span class="tv-drop ${dropCls}"></span>
            <span class="tv-drop ${dropCls}"></span>
            <span class="tv-drop ${dropCls}"></span>
          </div>
        </div>
        <div class="tv-reveal-stage">
          ${openLoans.length ? `
            <div class="ops-recent-list">
              ${openLoans.slice(0, 4).map(l => {
                const life = AlmoxCore.getLoanLifecycleState(l);
                const shortCode = formatShortProtocol(l.protocol || '');
                const actionAttr = mode === 'pull'
                  ? `data-action="select-loan-reference" data-value="${escapeHtml(l.id)}"`
                  : `data-open-loan-drawer="${escapeHtml(l.id)}"`;
                return `
                  <button type="button" class="ops-recent-row" ${actionAttr}>
                    <div class="ops-recent-main">
                      <strong>${escapeHtml(l.sector || 'Unidade')}</strong>
                      <span>${escapeHtml(life.pending[0]?.product || '-')} · ${life.progressPct}% devolvido</span>
                    </div>
                    <div class="ops-recent-side">
                      <span class="protocol-pill">${escapeHtml(shortCode)}</span>
                      <span class="muted">${escapeHtml(l.expectedReturn || life.label)}</span>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
          ` : '<p class="section-empty">Nenhuma saída pendente de retorno.</p>'}
        </div>
      `;
    };

    const outBody = document.getElementById('loanOutOpenSideBody');
    const outPill = document.getElementById('loanOutOpenSidePill');
    if (outPill) outPill.textContent = String(openLoans.length);
    if (outBody) outBody.innerHTML = buildPanelHtml('drawer');

    const inBody = document.getElementById('loanInPendingSideBody');
    const inPill = document.getElementById('loanInPendingSidePill');
    if (inPill) inPill.textContent = String(openLoans.length);
    if (inBody) inBody.innerHTML = buildPanelHtml('pull');
  }

  function renderLoanOutCompletion() {
    const box = document.getElementById('loanOutCompletionCard');
    if (!box) return;
    if (!lastCompletedLoanOut) {
      box.innerHTML = renderEmptyState('Nenhum empréstimo finalizado nesta sessão.');
      return;
    }
    const r = lastCompletedLoanOut;
    const shortCode = formatShortProtocol(r.protocol || '');
    const items = Array.isArray(r.items) ? r.items : [];
    const timeLabel = String(r.createdAt || '').split(',')[1]?.trim().slice(0, 5) || r.createdAt || '';
    box.innerHTML = `
      <div class="ops-done-showcase">
        <div class="ops-done-top ops-seq-1">
          <div class="ops-done-emblem" aria-hidden="true">
            <span class="ops-done-ring"></span>
            <span class="ops-done-ring is-outer"></span>
            <svg class="ops-done-parcel" viewBox="0 0 64 64" fill="none">
              <path d="M14 25L32 15L50 25V44L32 54L14 44V25Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
              <path d="M14 25L32 35L50 25M32 35V54" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M23 20L41 30" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
            </svg>
            <span class="ops-done-check-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                <polyline class="ops-done-check-path" points="20 6 9 17 4 12"/>
              </svg>
            </span>
          </div>

          <div class="ops-done-head">
            <div class="completion-kicker-row">
              <span class="completion-kicker">Empréstimo cadastrado</span>
              ${shortCode ? `<span class="protocol-pill">${escapeHtml(shortCode)}</span>` : ''}
              ${timeLabel ? `<span class="ops-done-time">${escapeHtml(timeLabel)}</span>` : ''}
            </div>
            <h3 class="ops-done-title ops-seq-2">Saída entregue para ${escapeHtml(r.sector)}</h3>
            <p class="ops-done-sub ops-seq-2">${items.length} ${items.length === 1 ? 'item cedido em empréstimo' : 'itens cedidos em empréstimo'}</p>
          </div>
        </div>

        <div class="ops-done-meta-grid ops-seq-3">
          <div class="ops-done-meta-cell">
            <span>Solicitante</span>
            <strong>${escapeHtml(r.requester || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Recebedor</span>
            <strong>${escapeHtml(r.receiver || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Almoxarife</span>
            <strong>${escapeHtml(r.storekeeper || db.activeOperator || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Previsão de retorno</span>
            <strong class="${r.expectedReturn ? '' : 'is-warn'}">${escapeHtml(r.expectedReturn || 'Não definida')}</strong>
          </div>
        </div>

        <div class="ops-done-items-strip ops-seq-4">
          <div class="ops-done-items-head">Listagem da saída (${items.length})</div>
          <div class="ops-done-items-list">
            ${items.map((it, idx) => `
              <div class="ops-done-item-row" style="animation-delay:${580 + idx * 70}ms">
                <span class="ops-done-item-idx">${idx + 1}</span>
                <strong class="ops-done-item-name">${escapeHtml(it.product)}</strong>
                <span class="ops-done-item-tags">
                  ${it.batch ? `<span class="tag">Lote/Pat. ${escapeHtml(it.batch)}</span>` : ''}
                  ${it.expiry ? `<span class="tag">Val. ${escapeHtml(it.expiry)}</span>` : ''}
                </span>
                <span class="ops-done-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="ops-done-actions ops-seq-5 no-print">
          <button type="button" class="primary ops-btn-wave ops-done-btn-main" data-action="print-loan-out" data-value="${escapeHtml(r.id)}">Imprimir comprovante</button>
          <button type="button" class="secondary ops-done-btn" id="newLoanOutAfterDoneBtn">Novo empréstimo</button>
          <button type="button" class="quiet ops-done-btn" id="goTrackLoansAfterDoneBtn">Acompanhar saídas</button>
        </div>
      </div>
    `;
  }

  function renderLoanInCompletion() {
    const box = document.getElementById('loanInCompletionCard');
    if (!box) return;
    if (!lastCompletedLoanIn) {
      box.innerHTML = renderEmptyState('Nenhuma entrada finalizada nesta sessão.');
      return;
    }
    const r = lastCompletedLoanIn;
    const shortCode = formatShortProtocol(r.protocol || '');
    const shortRef = r.refProtocol ? formatShortProtocol(r.refProtocol) : '';
    const items = Array.isArray(r.items) ? r.items : [];
    const timeLabel = String(r.createdAt || '').split(',')[1]?.trim().slice(0, 5) || r.createdAt || '';
    box.innerHTML = `
      <div class="ops-done-showcase">
        <div class="ops-done-top ops-seq-1">
          <div class="ops-done-emblem" aria-hidden="true">
            <span class="ops-done-ring"></span>
            <span class="ops-done-ring is-outer"></span>
            <svg class="ops-done-parcel" viewBox="0 0 64 64" fill="none">
              <path d="M14 25L32 15L50 25V44L32 54L14 44V25Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
              <path d="M14 25L32 35L50 25M32 35V54" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M23 20L41 30" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
            </svg>
            <span class="ops-done-check-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                <polyline class="ops-done-check-path" points="20 6 9 17 4 12"/>
              </svg>
            </span>
          </div>

          <div class="ops-done-head">
            <div class="completion-kicker-row">
              <span class="completion-kicker">Recebimento registrado</span>
              ${shortCode ? `<span class="protocol-pill">${escapeHtml(shortCode)}</span>` : ''}
              ${shortRef ? `<span class="tag done">Ref. ${escapeHtml(shortRef)}</span>` : ''}
              ${timeLabel ? `<span class="ops-done-time">${escapeHtml(timeLabel)}</span>` : ''}
            </div>
            <h3 class="ops-done-title ops-seq-2">Recebido de ${escapeHtml(r.sector)}</h3>
            <p class="ops-done-sub ops-seq-2">${items.length} ${items.length === 1 ? 'material conferido e devolvido' : 'materiais conferidos e devolvidos'}</p>
          </div>
        </div>

        <div class="ops-done-meta-grid ops-seq-3">
          <div class="ops-done-meta-cell">
            <span>Origem</span>
            <strong>${escapeHtml(r.origin || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Recebido por</span>
            <strong>${escapeHtml(r.receiver || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Empresa / Unidade</span>
            <strong>${escapeHtml(r.sector || '—')}</strong>
          </div>
          <div class="ops-done-meta-cell">
            <span>Vínculo</span>
            <strong>${shortRef ? escapeHtml(shortRef) : 'Entrada avulsa'}</strong>
          </div>
        </div>

        <div class="ops-done-items-strip ops-seq-4">
          <div class="ops-done-items-head">Listagem recebida (${items.length})</div>
          <div class="ops-done-items-list">
            ${items.map((it, idx) => `
              <div class="ops-done-item-row" style="animation-delay:${580 + idx * 70}ms">
                <span class="ops-done-item-idx">${idx + 1}</span>
                <strong class="ops-done-item-name">${escapeHtml(it.product)}</strong>
                <span class="ops-done-item-tags">
                  ${it.batch ? `<span class="tag">Lote/Pat. ${escapeHtml(it.batch)}</span>` : ''}
                  <span class="tag ${it.condition && it.condition !== 'Íntegro / Conforme' ? 'pending' : 'done'}">${escapeHtml(it.condition || 'Conforme')}</span>
                </span>
                <span class="ops-done-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="ops-done-actions ops-seq-5 no-print">
          <button type="button" class="primary ops-btn-wave ops-done-btn-main" data-action="print-loan-in" data-value="${escapeHtml(r.id)}">Imprimir comprovante</button>
          <button type="button" class="secondary ops-done-btn" id="newLoanInAfterDoneBtn">Novo recebimento</button>
          <button type="button" class="quiet ops-done-btn" id="goHistoryLoansAfterDoneBtn">Histórico de entradas</button>
        </div>
      </div>
    `;
  }

  let loanOutWizard;
  loanOutWizard = initWizard({
    rootId: 'loan_out',
    validateStep(step) {
      const msgEl = document.getElementById('loanMessage');
      if (step === 1) {
        const requester = document.getElementById('loanRequester').value.trim();
        const receiver = document.getElementById('loanReceiver').value.trim();
        const sector = document.getElementById('loanSector').value.trim();
        const storekeeper = document.getElementById('loanStorekeeper').value.trim();
        const ok = Boolean(requester && receiver && sector && storekeeper);
        markLoanInvalidFields([
          ['loanRequester', Boolean(requester)],
          ['loanReceiver', Boolean(receiver)],
          ['loanSector', Boolean(sector)],
          ['loanStorekeeper', Boolean(storekeeper)]
        ]);
        if (!ok) {
          showMsg(msgEl, 'Preencha todos os campos obrigatórios (*).', 'err');
          return false;
        }
        clearMsg(msgEl);
        return true;
      }
      if (step === 2) {
        if (!loanOutItems.length) {
          showMsg(msgEl, 'Adicione pelo menos um item antes de avançar.', 'err');
          document.getElementById('loanProduct')?.focus();
          return false;
        }
        clearMsg(msgEl);
        return true;
      }
      if (step === 3 && !lastCompletedLoanOut) {
        showMsg(msgEl, 'Finalize a saída de empréstimo na Etapa 3 antes de concluir.', 'err');
        return false;
      }
      return true;
    },
    onStepChange: step => {
      syncLoanOutStepChrome(step);
      renderLoanOutMirror(step);
      if (step === 2) document.getElementById('loanProduct')?.focus();
      if (step === 4) renderLoanOutCompletion();
    }
  });

  let loanInWizard;
  loanInWizard = initWizard({
    rootId: 'loan_in',
    validateStep(step) {
      const msgEl = document.getElementById('loanInMessage');
      if (step === 1) {
        const origin = document.getElementById('loanInOrigin').value.trim();
        const receiver = document.getElementById('loanInReceiver').value.trim();
        const sector = document.getElementById('loanInSector').value.trim();
        const ok = Boolean(origin && receiver && sector);
        markLoanInvalidFields([
          ['loanInOrigin', Boolean(origin)],
          ['loanInReceiver', Boolean(receiver)],
          ['loanInSector', Boolean(sector)]
        ]);
        if (!ok) {
          showMsg(msgEl, 'Preencha Origem, Recebido por e Empresa / Unidade (*).', 'err');
          return false;
        }
        clearMsg(msgEl);
        return true;
      }
      if (step === 2 && !lastCompletedLoanIn) {
        showMsg(msgEl, 'Finalize a entrada para gerar o comprovante de conclusão.', 'err');
        return false;
      }
      return true;
    },
    onStepChange: step => {
      syncLoanInStepChrome(step);
      renderLoanInMirror(step);
      if (step === 2) document.getElementById('loanInProduct')?.focus();
      if (step === 3) renderLoanInCompletion();
    }
  });

  const refreshLoanStockHint = stockIntegration.bindProductStockHint('loanProduct', 'loanUnit', 'loanStockHint', 'loanQuantity', 'exit');
  const refreshLoanInStockHint = stockIntegration.bindProductStockHint('loanInProduct', 'loanInUnit', 'loanInStockHint', 'loanInQuantity', 'entry');
  if (typeof attachStockPicker === 'function') {
    attachStockPicker({ inputId: 'loanProduct' });
    attachStockPicker({ inputId: 'loanInProduct' });
  }

  function updateLoanFefoHint() {
    const fefoEl = document.getElementById('loanFefoHint');
    const prod = document.getElementById('loanProduct')?.value.trim();
    if (!fefoEl) return;
    if (!prod || typeof AlmoxCore === 'undefined') {
      fefoEl.hidden = true;
      return;
    }
    const suggestion = AlmoxCore.getFefoSuggestion(prod);
    if (!suggestion) {
      fefoEl.hidden = true;
      return;
    }
    fefoEl.hidden = false;
    fefoEl.innerHTML = `
      <span>Sugestão FEFO (conferir físico): lote <b>${escapeHtml(suggestion.batch)}</b>${suggestion.expiry ? ` · val. <b>${escapeHtml(suggestion.expiry)}</b>` : ''}</span>
      <button type="button" class="link-btn" id="applyLoanFefoBtn">Usar lote</button>
    `;
    document.getElementById('applyLoanFefoBtn')?.addEventListener('click', () => {
      document.getElementById('loanBatch').value = suggestion.batch || '';
      if (suggestion.expiry) {
        document.getElementById('loanExpiry').value = suggestion.expiry;
        checkLoanExpiryHint();
      }
    });
  }

  function checkLoanExpiryHint() {
    const val = document.getElementById('loanExpiry')?.value || '';
    const hint = document.getElementById('loanExpiryHint');
    if (!hint) return;
    if (!val) {
      hint.className = 'expiry-hint';
      hint.textContent = '';
      return;
    }
    const [y, m] = val.split('-').map(Number);
    const expEnd = new Date(y, m, 0);
    const diffDays = Math.ceil((expEnd - new Date()) / 86400000);
    if (diffDays < 0) {
      hint.className = 'expiry-hint err';
      hint.textContent = 'Atenção: validade vencida!';
    } else if (diffDays <= 60) {
      hint.className = 'expiry-hint warn';
      hint.textContent = `Atenção: item vence em ~${diffDays} dias.`;
    } else {
      hint.className = 'expiry-hint';
      hint.textContent = '';
    }
  }

  document.getElementById('loanProduct')?.addEventListener('input', updateLoanFefoHint);
  document.getElementById('loanProduct')?.addEventListener('change', updateLoanFefoHint);
  document.getElementById('loanExpiry')?.addEventListener('change', checkLoanExpiryHint);

  function animateLoanDropToTray(fromBtn, trayEl, mirrorBadgeEl, productLabel, qtyLabel) {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const targetEl = mirrorBadgeEl || trayEl;
    if (!fromBtn || !targetEl || typeof document.createElement !== 'function') return;

    const r1 = fromBtn.getBoundingClientRect();
    const r2 = targetEl.getBoundingClientRect();
    if (!r1.width || !r2.width) return;

    const pill = document.createElement('div');
    pill.className = 'ops-flying-pill';
    pill.innerHTML = `<span class="ops-flying-dot"></span><strong>${escapeHtml(productLabel)}</strong><span>${escapeHtml(qtyLabel)}</span>`;
    document.body.appendChild(pill);

    const startX = r1.left + r1.width * 0.5;
    const startY = r1.top + r1.height * 0.5;
    const endX = r2.left + r2.width * 0.5;
    const endY = r2.top + r2.height * 0.5;
    const midX = (startX + endX) * 0.5;
    const peakY = Math.min(startY, endY) - 46;

    pill.style.left = `${startX}px`;
    pill.style.top = `${startY}px`;

    const triggerBounce = () => {
      pill.remove();
      [trayEl, mirrorBadgeEl].forEach(el => {
        if (!el) return;
        el.classList.remove('is-receiving');
        void el.offsetWidth;
        el.classList.add('is-receiving');
      });
    };

    if (typeof pill.animate === 'function') {
      const anim = pill.animate([
        { transform: 'translate(-50%, -50%) scale(0.95)', opacity: 0.96 },
        { transform: `translate(calc(${midX - startX}px - 50%), calc(${peakY - startY}px - 50%)) scale(1.06)`, opacity: 1, offset: 0.42 },
        { transform: `translate(calc(${endX - startX}px - 50%), calc(${endY - startY}px - 50%)) scale(0.42)`, opacity: 0.1 }
      ], {
        duration: 540,
        easing: 'cubic-bezier(0.22, 1, 0.36, 1)'
      });
      anim.onfinish = triggerBounce;
      anim.oncancel = () => pill.remove();
    } else {
      triggerBounce();
    }
  }

  document.getElementById('loanSameAsRequester').addEventListener('click', () => {
    const req = document.getElementById('loanRequester').value.trim();
    if (req) {
      const recEl = document.getElementById('loanReceiver');
      recEl.value = req;
      recEl.classList.remove('is-field-invalid');
      saveLoanDraft();
      renderLoanOutMirror();
    }
  });

  ['loanRequester', 'loanReceiver', 'loanSector', 'loanStorekeeper', 'loanExpectedReturn', 'loanReason', 'loanNotes'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const onSync = () => {
      if (el.value.trim()) el.classList.remove('is-field-invalid');
      saveLoanDraft();
      syncLoanReasonUi();
      renderLoanOutMirror();
    };
    el.addEventListener('input', onSync);
    el.addEventListener('change', onSync);
  });

  ['loanInOrigin', 'loanInReceiver', 'loanInSector', 'loanInRefProtocol', 'loanInNotes'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const onInSync = () => {
      if (el.value.trim()) el.classList.remove('is-field-invalid');
      renderLoanInMirror();
    };
    el.addEventListener('input', onInSync);
    el.addEventListener('change', onInSync);
  });

  function syncLoanOutItemFormMode() {
    const entryBox = document.getElementById('loanEntryBox');
    const addBtn = document.getElementById('loanAddItem');
    const cancelBtn = document.getElementById('cancelLoanItemEditBtn');
    const hintEl = document.getElementById('loanEntryModeHint');
    const isEditing = editingLoanOutItemIndex >= 0 && Boolean(loanOutItems[editingLoanOutItemIndex]);
    if (entryBox) entryBox.classList.toggle('is-editing-item', isEditing);
    if (addBtn) addBtn.textContent = isEditing ? 'Salvar alteração' : '+ Incluir na saída';
    if (cancelBtn) cancelBtn.hidden = !isEditing;
    if (hintEl) hintEl.textContent = isEditing ? `Editando item #${editingLoanOutItemIndex + 1}` : '';
  }

  function clearLoanOutItemInputs() {
    document.getElementById('loanProduct').value = '';
    document.getElementById('loanQuantity').value = '1';
    document.getElementById('loanUnit').value = 'Unidade';
    document.getElementById('loanBatch').value = '';
    document.getElementById('loanExpiry').value = '';
    checkLoanExpiryHint();
    refreshLoanStockHint();
    updateLoanFefoHint();
  }

  function cancelLoanOutItemEdit() {
    if (editingLoanOutItemIndex < 0) return;
    editingLoanOutItemIndex = -1;
    clearLoanOutItemInputs();
    syncLoanOutItemFormMode();
    renderLoanOutItems();
  }

  function editLoanOutDraftItem(idx) {
    const item = loanOutItems[idx];
    if (!item) return;
    editingLoanOutItemIndex = idx;
    document.getElementById('loanProduct').value = item.product || '';
    document.getElementById('loanQuantity').value = String(item.quantity || 1);
    document.getElementById('loanUnit').value = item.unit || 'Unidade';
    document.getElementById('loanBatch').value = item.batch || '';
    document.getElementById('loanExpiry').value = item.expiry || '';
    refreshLoanStockHint();
    syncLoanOutItemFormMode();
    renderLoanOutItems(idx);
    document.getElementById('loanProduct')?.focus();
  }

  document.getElementById('cancelLoanItemEditBtn')?.addEventListener('click', cancelLoanOutItemEdit);

  document.getElementById('loanQtyMinusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('loanQuantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 1;
    qEl.value = String(Math.max(1, Math.round((curr - 1) * 100) / 100));
  });

  document.getElementById('loanQtyPlusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('loanQuantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 0;
    qEl.value = String(Math.round((curr + 1) * 100) / 100);
  });

  function renderLoanOutItems(highlightIndex = -1) {
    const el = document.getElementById('loanItemList');
    const pill = document.getElementById('loanTrayCountPill');
    if (pill) pill.textContent = `${loanOutItems.length} ${loanOutItems.length === 1 ? 'item' : 'itens'}`;
    syncLoanOutItemFormMode();
    if (!el) return;
    if (!loanOutItems.length) {
      el.innerHTML = `
        <div class="ops-tray-empty">
          <div class="ops-tray-icon-wrap" aria-hidden="true">
            <span class="ops-tray-ring"></span>
            <svg class="ops-tray-svg" viewBox="0 0 64 64" fill="none">
              <path d="M12 24L32 13L52 24V45L32 56L12 45V24Z" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M12 24L32 35L52 24M32 35V56" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M7 19L12 24L32 13L27 8Z" fill="rgba(23,107,80,0.12)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M57 19L52 24L32 13L37 8Z" fill="rgba(23,107,80,0.12)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
          </div>
          <strong>Caixa de empréstimo pronta</strong>
          <span>Preencha os campos acima e clique em <b>+ Incluir na saída</b>.</span>
        </div>
      `;
      renderLoanOutMirror();
      return;
    }
    el.innerHTML = loanOutItems.map((it, i) => {
      const liveItem = stockIntegration.findStockItem(it.product, it.stockItemId);
      const codeBadge = it.code || liveItem?.code;
      return `
      <div class="ops-cart-item${i === highlightIndex ? ' is-dropping recent-change' : ''}${i === editingLoanOutItemIndex ? ' is-being-edited' : ''}">
        <div class="ops-cart-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
        </div>
        <div class="ops-cart-main">
          <strong>${codeBadge ? `<span class="stock-picker-code">#${escapeHtml(codeBadge)}</span> ` : ''}${escapeHtml(it.product)}</strong>
          <div class="item-meta">
            ${liveItem ? `<span class="tag done">Saldo atual: ${stockIntegration.fmt(liveItem.quantity)} ${escapeHtml(liveItem.unit)}</span>` : ''}
            ${it.batch ? `<span class="tag">Lote/Pat.: ${escapeHtml(it.batch)}</span>` : ''}
            ${it.expiry ? `<span class="tag">Validade: ${escapeHtml(it.expiry)}</span>` : ''}
          </div>
        </div>
        <div class="ops-cart-actions">
          <div class="ops-mini-stepper">
            <button type="button" class="ops-mini-btn" data-loan-out-qty-delta="${i}:-1" aria-label="Diminuir quantidade">−</button>
            <span class="ops-cart-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
            <button type="button" class="ops-mini-btn" data-loan-out-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>
          </div>
          <button type="button" class="secondary sm" data-edit-loan-out-item="${i}">Editar</button>
          <button type="button" class="danger sm" data-action="remove-loan-out-item" data-value="${i}">Remover</button>
        </div>
      </div>
    `;
    }).join('');
    renderLoanOutMirror();
  }

  function removeLoanOutItem(idx) {
    if (editingLoanOutItemIndex === idx) {
      editingLoanOutItemIndex = -1;
      clearLoanOutItemInputs();
    } else if (editingLoanOutItemIndex > idx) {
      editingLoanOutItemIndex -= 1;
    }
    loanOutItems.splice(idx, 1);
    saveLoanDraft();
    renderLoanOutItems();
  }

  function addLoanOutItem() {
    const prodEl = document.getElementById('loanProduct');
    const qtyEl = document.getElementById('loanQuantity');
    const unitEl = document.getElementById('loanUnit');
    const batchEl = document.getElementById('loanBatch');
    const expEl = document.getElementById('loanExpiry');
    const msgEl = document.getElementById('loanMessage');

    const product = prodEl.value.trim();
    const quantity = parseFloat(qtyEl.value);
    if (!product) {
      showMsg(msgEl, 'Informe a descrição do item de empréstimo.', 'err');
      prodEl.focus();
      return;
    }
    if (isNaN(quantity) || quantity <= 0) {
      showMsg(msgEl, 'Informe uma quantidade maior que zero.', 'err');
      qtyEl.focus();
      return;
    }

    const matched = stockIntegration.findStockItem(product);
    const finalName = matched ? matched.name : product;
    const finalUnit = unitEl.value;
    const payload = {
      product: finalName,
      code: matched?.code || '',
      quantity,
      unit: finalUnit,
      batch: batchEl.value.trim(),
      expiry: expEl.value,
      ...(matched ? { stockItemId: matched.id } : {})
    };

    let targetIdx;
    if (editingLoanOutItemIndex >= 0 && loanOutItems[editingLoanOutItemIndex]) {
      targetIdx = editingLoanOutItemIndex;
      loanOutItems[targetIdx] = payload;
      editingLoanOutItemIndex = -1;
      showToast('Item atualizado no empréstimo.');
    } else {
      const duplicateIdx = loanOutItems.findIndex(it =>
        AlmoxCore.norm(it.product) === AlmoxCore.norm(payload.product) &&
        AlmoxCore.norm(it.unit) === AlmoxCore.norm(payload.unit) &&
        AlmoxCore.norm(it.batch) === AlmoxCore.norm(payload.batch) &&
        String(it.expiry || '') === String(payload.expiry || '')
      );
      if (duplicateIdx >= 0) {
        loanOutItems[duplicateIdx].quantity = Math.round((Number(loanOutItems[duplicateIdx].quantity || 0) + quantity) * 1000) / 1000;
        targetIdx = duplicateIdx;
        showToast(`Quantidade somada em ${finalName}.`);
      } else {
        loanOutItems.push(payload);
        targetIdx = loanOutItems.length - 1;
      }
      animateLoanDropToTray(
        document.getElementById('loanAddItem'),
        document.getElementById('loanItemList'),
        document.getElementById('loanOutMirrorBadge'),
        finalName,
        `${quantity} ${finalUnit}`
      );
    }
    clearMsg(msgEl);
    clearLoanOutItemInputs();
    syncLoanOutItemFormMode();
    prodEl.focus();
    saveLoanDraft();
    renderLoanOutItems(targetIdx);
  }

  document.getElementById('loanAddItem').addEventListener('click', addLoanOutItem);
  document.getElementById('loanEntryBox')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') {
      e.preventDefault();
      addLoanOutItem();
    }
  });

  function resetLoanOutForm({ keepCompletion = false } = {}) {
    editingLoanOutItemIndex = -1;
    editingLoanId = null;
    loanOutIdempotencyKey = Repository.newIdempotencyKey('emp');
    if (!keepCompletion) lastCompletedLoanOut = null;
    document.getElementById('loanEditBanner').classList.add('hidden');
    document.getElementById('loanFormTitle').textContent = 'Empréstimos';
    document.getElementById('loanRequester').value = '';
    document.getElementById('loanReceiver').value = '';
    document.getElementById('loanSector').value = '';
    document.getElementById('loanStorekeeper').value = db.activeOperator;
    document.getElementById('loanExpectedReturn').value = '';
    document.getElementById('loanReason').value = 'Empréstimo temporário entre empresas / unidades';
    document.getElementById('loanNotes').value = '';
    clearLoanOutItemInputs();
    loanOutItems = [];
    renderLoanOutItems();
    if (!keepCompletion) loanOutWizard.reset();
    syncLoanReasonUi();
    renderLoanOutMirror();
    renderLoanOpenSideCards();
    syncLoanPendingBadges();
  }

  document.getElementById('clearLoan').addEventListener('click', () => {
    if (typeof DraftStore !== 'undefined' && DraftStore.load('loan_out') && !confirm('Limpar os dados e o rascunho de empréstimo?')) {
      return;
    }
    if (typeof DraftStore !== 'undefined') DraftStore.clear('loan_out');
    document.getElementById('loanDraftBanner')?.classList.add('hidden');
    resetLoanOutForm();
    clearMsg(document.getElementById('loanMessage'));
  });
  document.getElementById('cancelLoanEditBtn').addEventListener('click', () => {
    resetLoanOutForm();
    clearMsg(document.getElementById('loanMessage'));
  });

  function persistLoanOut(shouldPrint) {
    const msgEl = document.getElementById('loanMessage');
    const requester = document.getElementById('loanRequester').value.trim();
    const receiver = document.getElementById('loanReceiver').value.trim();
    const sector = document.getElementById('loanSector').value.trim();
    const storekeeper = document.getElementById('loanStorekeeper').value.trim();
    const expectedReturn = document.getElementById('loanExpectedReturn').value;
    const reason = document.getElementById('loanReason').value;
    const notes = document.getElementById('loanNotes').value.trim();

    const check = ValidationService.validateLoanOutInput(
      { requester, receiver, sector, storekeeper, expectedReturn, items: loanOutItems },
      db,
      editingLoanId
    );
    if (!check.ok) {
      showMsg(msgEl, check.errors[0], 'err');
      return;
    }

    const previousDeducted = editingLoanId
      ? stockIntegration.getSourceDeductedMap('loan_out', editingLoanId)
      : null;
    if (!stockIntegration.confirmStockExitProceed(loanOutItems, previousDeducted)) {
      return;
    }

    runWithPin('Confirme seu PIN para registrar esta saída de empréstimo.', async (confirmedOp) => {
      const opKey = loanOutIdempotencyKey;
      const itemsCopy = loanOutItems.map(i => ({ ...i }));

      const txRes = await Repository.transact('loan_out:save', (working) => {
        const recheck = ValidationService.validateLoanOutInput(
          { requester, receiver, sector, storekeeper, expectedReturn, items: itemsCopy },
          working,
          editingLoanId
        );
        if (!recheck.ok) return { abort: true, error: recheck.errors[0] };

        const nowStr = new Date().toLocaleString('pt-BR');
        let proto;
        let targetLoan = null;

        if (editingLoanId) {
          const idx = working.loansOut.findIndex(l => l.id === editingLoanId);
          if (idx === -1) return { abort: true, error: 'Empréstimo original não encontrado.' };
          proto = working.loansOut[idx].protocol;
          stockIntegration.reverseStockSourceMovements({
            sourceType: 'loan_out',
            sourceId: editingLoanId,
            sourceProtocol: proto,
            reason: `Estorno por edição de ${proto}`,
            operator: confirmedOp
          });
          working.loansOut[idx] = {
            ...working.loansOut[idx],
            requester,
            receiver,
            sector,
            storekeeper,
            expectedReturn,
            reason,
            notes,
            items: itemsCopy,
            updatedAt: nowStr,
            updatedBy: confirmedOp
          };
          recomputeLoanStatus(working.loansOut[idx], nowStr);
          targetLoan = working.loansOut[idx];
          addAudit('Edição de empréstimo', `Protocolo ${proto} atualizado por ${confirmedOp}`, confirmedOp);
        } else {
          proto = nextProtocol('EMP', working.loansOut);
          targetLoan = {
            id: CryptoService.randomId('l'),
            protocol: proto,
            createdAt: nowStr,
            createdBy: confirmedOp,
            requester,
            receiver,
            sector,
            storekeeper,
            expectedReturn,
            reason,
            notes,
            items: itemsCopy,
            status: 'open',
            returnedAt: null
          };
          working.loansOut.unshift(targetLoan);
          addAudit('Saída de empréstimo', `Protocolo ${proto} aberto — Empresa solicitante: ${sector}`, confirmedOp);
        }

        stockIntegration.applyStockSourceMovements({
          items: targetLoan.items,
          type: 'exit',
          sourceType: 'loan_out',
          sourceId: targetLoan.id,
          sourceProtocol: proto,
          reason: `Saída de empréstimo ${proto} — ${sector}`,
          operator: confirmedOp,
          skipInsufficient: true
        });

        return { proto, targetLoan: { ...targetLoan } };
      }, { idempotencyKey: opKey, requiredPermission: 'loan:write', actorOverride: confirmedOp });

      if (!txRes.ok) {
        showMsg(msgEl, txRes.error, 'err');
        return;
      }

      const { proto, targetLoan } = txRes.result;
      if (typeof DraftStore !== 'undefined') DraftStore.clear('loan_out');
      document.getElementById('loanDraftBanner')?.classList.add('hidden');
      refreshCatalogs();
      lastCompletedLoanOut = targetLoan ? { ...targetLoan } : null;
      resetLoanOutForm({ keepCompletion: true });
      clearMsg(msgEl);
      loanOutWizard.goTo(4, { skipValidation: true });
      renderLoanOutMirror();
      showToast(`Empréstimo ${formatShortProtocol(proto)} registrado.`);
      renderLoansOut(targetLoan?.id);
      renderLoansInTab();
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      saveVoucherPdf(targetLoan || null, 'loan_out', 'loan_out');
      if (shouldPrint) {
        triggerVoucherPrint(targetLoan || null, 'loan_out', 'loan_out');
      }
    }, null, { requiredPermission: 'loan:write' });
  }

  document.getElementById('saveLoan').addEventListener('click', () => persistLoanOut(false));
  document.getElementById('saveLoanAndPrint').addEventListener('click', () => persistLoanOut(true));

  async function editLoanOut(id) {
    await syncBeforeAction();
    const loan = db.loansOut.find(l => l.id === id);
    if (!loan) return;
    closeDrawer();
    editingLoanId = loan.id;
    loanOutIdempotencyKey = Repository.newIdempotencyKey('emp_edit');
    lastCompletedLoanOut = null;
    document.getElementById('loanDraftBanner')?.classList.add('hidden');
    document.getElementById('loanEditBanner').classList.remove('hidden');
    document.getElementById('loanEditBannerText').textContent = `Editando saída ${formatShortProtocol(loan.protocol)}`;
    document.getElementById('loanFormTitle').textContent = `Editar empréstimo · ${formatShortProtocol(loan.protocol)}`;
    document.getElementById('loanRequester').value = loan.requester || '';
    document.getElementById('loanReceiver').value = loan.receiver || '';
    document.getElementById('loanSector').value = loan.sector || '';
    document.getElementById('loanStorekeeper').value = loan.storekeeper || db.activeOperator;
    document.getElementById('loanExpectedReturn').value = loan.expectedReturn || '';
    document.getElementById('loanReason').value = loan.reason || 'Empréstimo temporário entre empresas / unidades';
    document.getElementById('loanNotes').value = loan.notes || '';
    loanOutItems = (loan.items || []).map(i => ({ ...i }));
    editingLoanOutItemIndex = -1;
    refreshLoanStockHint();
    syncLoanReasonUi();
    renderLoanOutItems();
    loanOutHub.activate('new_loan_out');
    loanOutWizard.goTo(2, { skipValidation: true });
    activateTab('loan_out');
  }

  function deleteLoanOut(id) {
    const loan = db.loansOut.find(l => l.id === id);
    if (!loan) return;
    const linkedEntries = (db.loansIn || []).filter(e =>
      String(e.refProtocol || '').trim().toUpperCase() === String(loan.protocol || '').trim().toUpperCase()
    );
    if (linkedEntries.length) {
      alert(`O empréstimo ${loan.protocol} possui entradas vinculadas (${linkedEntries.map(e => e.protocol).join(', ')}). Exclua essas entradas primeiro para manter o estoque consistente.`);
      return;
    }

    runWithPin(`Autorização de Supervisor para excluir o empréstimo ${loan.protocol}.`, async (confirmedOp) => {
      const res = await Repository.transact('loan_out:delete', (working) => {
        const idx = working.loansOut.findIndex(l => l.id === id);
        if (idx === -1) return { abort: true, error: 'Empréstimo não encontrado.' };
        const proto = working.loansOut[idx].protocol;
        stockIntegration.reverseStockSourceMovements({
          sourceType: 'loan_out',
          sourceId: id,
          sourceProtocol: proto,
          reason: `Estorno por exclusão de ${proto}`,
          operator: confirmedOp
        });
        working.loansOut.splice(idx, 1);
        working.deletedRecords.push({ collection: 'loansOut', id, protocol: proto, deletedAt: Date.now() });
        addAudit('Exclusão de empréstimo', `Protocolo ${proto} removido por ${confirmedOp}`, confirmedOp);
        return { proto };
      }, { requiredPermission: 'record:delete', actorOverride: confirmedOp });

      if (!res.ok) {
        showToast(res.error, 'warn');
        return;
      }

      closeDrawer();
      refreshCatalogs();
      renderLoansOut();
      renderLoansInTab();
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      showToast(`Empréstimo ${res.result.proto} excluído.`, 'warn');
    }, null, { requiredPermission: 'record:delete' });
  }

  function syncLoanInItemFormMode() {
    const entryBox = document.getElementById('loanInEntryBox');
    const addBtn = document.getElementById('loanInAddItem');
    const cancelBtn = document.getElementById('cancelLoanInItemEditBtn');
    const hintEl = document.getElementById('loanInEntryModeHint');
    const isEditing = editingLoanInItemIndex >= 0 && Boolean(loanInItems[editingLoanInItemIndex]);
    if (entryBox) entryBox.classList.toggle('is-editing-item', isEditing);
    if (addBtn) addBtn.textContent = isEditing ? 'Salvar alteração' : '+ Incluir na entrada';
    if (cancelBtn) cancelBtn.hidden = !isEditing;
    if (hintEl) hintEl.textContent = isEditing ? `Editando item #${editingLoanInItemIndex + 1}` : '';
  }

  function clearLoanInItemInputs() {
    document.getElementById('loanInProduct').value = '';
    document.getElementById('loanInQuantity').value = '1';
    document.getElementById('loanInUnit').value = 'Unidade';
    document.getElementById('loanInBatch').value = '';
    document.getElementById('loanInCondition').value = 'Íntegro / Conforme';
    refreshLoanInStockHint();
  }

  function cancelLoanInItemEdit() {
    if (editingLoanInItemIndex < 0) return;
    editingLoanInItemIndex = -1;
    clearLoanInItemInputs();
    syncLoanInItemFormMode();
    renderLoanInItems();
  }

  function editLoanInDraftItem(idx) {
    const item = loanInItems[idx];
    if (!item) return;
    editingLoanInItemIndex = idx;
    document.getElementById('loanInProduct').value = item.product || '';
    document.getElementById('loanInQuantity').value = String(item.quantity || 1);
    document.getElementById('loanInUnit').value = item.unit || 'Unidade';
    document.getElementById('loanInBatch').value = item.batch || '';
    document.getElementById('loanInCondition').value = item.condition || 'Íntegro / Conforme';
    refreshLoanInStockHint();
    syncLoanInItemFormMode();
    renderLoanInItems(idx);
    document.getElementById('loanInProduct')?.focus();
  }

  document.getElementById('cancelLoanInItemEditBtn')?.addEventListener('click', cancelLoanInItemEdit);

  document.getElementById('loanInQtyMinusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('loanInQuantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 1;
    qEl.value = String(Math.max(1, Math.round((curr - 1) * 100) / 100));
  });

  document.getElementById('loanInQtyPlusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('loanInQuantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 0;
    qEl.value = String(Math.round((curr + 1) * 100) / 100);
  });

  function renderLoanInItems(highlightIndex = -1) {
    const el = document.getElementById('loanInItemList');
    const pill = document.getElementById('loanInTrayCountPill');
    if (pill) pill.textContent = `${loanInItems.length} ${loanInItems.length === 1 ? 'item' : 'itens'}`;
    syncLoanInItemFormMode();
    if (!el) return;
    if (!loanInItems.length) {
      el.innerHTML = `
        <div class="ops-tray-empty">
          <div class="ops-tray-icon-wrap" aria-hidden="true">
            <span class="ops-tray-ring"></span>
            <svg class="ops-tray-svg" viewBox="0 0 64 64" fill="none">
              <path d="M12 24L32 13L52 24V45L32 56L12 45V24Z" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"/>
              <path d="M12 24L32 35L52 24M32 35V56" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M7 19L12 24L32 13L27 8Z" fill="rgba(23,107,80,0.12)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
              <path d="M57 19L52 24L32 13L37 8Z" fill="rgba(23,107,80,0.12)" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
            </svg>
          </div>
          <strong>Caixa de entrada pronta</strong>
          <span>Preencha os campos acima e clique em <b>+ Incluir na entrada</b>.</span>
        </div>
      `;
      renderLoanInMirror();
      return;
    }
    el.innerHTML = loanInItems.map((it, i) => {
      const liveItem = stockIntegration.findStockItem(it.product, it.stockItemId);
      const codeBadge = it.code || liveItem?.code;
      return `
      <div class="ops-cart-item${i === highlightIndex ? ' is-dropping recent-change' : ''}${i === editingLoanInItemIndex ? ' is-being-edited' : ''}">
        <div class="ops-cart-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
        </div>
        <div class="ops-cart-main">
          <strong>${codeBadge ? `<span class="stock-picker-code">#${escapeHtml(codeBadge)}</span> ` : ''}${escapeHtml(it.product)}</strong>
          <div class="item-meta">
            ${liveItem ? `<span class="tag done">Saldo atual: ${stockIntegration.fmt(liveItem.quantity)} ${escapeHtml(liveItem.unit)}</span>` : ''}
            ${it.batch ? `<span class="tag">Lote/Pat.: ${escapeHtml(it.batch)}</span>` : ''}
            <span class="tag ${it.condition && it.condition !== 'Íntegro / Conforme' ? 'pending' : 'done'}">${escapeHtml(it.condition)}</span>
          </div>
        </div>
        <div class="ops-cart-actions">
          <div class="ops-mini-stepper">
            <button type="button" class="ops-mini-btn" data-loan-in-qty-delta="${i}:-1" aria-label="Diminuir quantidade">−</button>
            <span class="ops-cart-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
            <button type="button" class="ops-mini-btn" data-loan-in-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>
          </div>
          <button type="button" class="secondary sm" data-edit-loan-in-item="${i}">Editar</button>
          <button type="button" class="danger sm" data-action="remove-loan-in-item" data-value="${i}">Remover</button>
        </div>
      </div>
    `;
    }).join('');
    renderLoanInMirror();
  }

  function removeLoanInItem(idx) {
    if (editingLoanInItemIndex === idx) {
      editingLoanInItemIndex = -1;
      clearLoanInItemInputs();
    } else if (editingLoanInItemIndex > idx) {
      editingLoanInItemIndex -= 1;
    }
    loanInItems.splice(idx, 1);
    renderLoanInItems();
  }

  function addLoanInItem() {
    const prodEl = document.getElementById('loanInProduct');
    const qtyEl = document.getElementById('loanInQuantity');
    const unitEl = document.getElementById('loanInUnit');
    const batchEl = document.getElementById('loanInBatch');
    const condEl = document.getElementById('loanInCondition');
    const msgEl = document.getElementById('loanInMessage');

    const product = prodEl.value.trim();
    const quantity = parseFloat(qtyEl.value);
    if (!product) {
      showMsg(msgEl, 'Informe a descrição do item recebido/devolvido.', 'err');
      prodEl.focus();
      return;
    }
    if (isNaN(quantity) || quantity <= 0) {
      showMsg(msgEl, 'Informe uma quantidade maior que zero.', 'err');
      qtyEl.focus();
      return;
    }

    const matched = stockIntegration.findStockItem(product);
    const finalName = matched ? matched.name : product;
    const finalUnit = unitEl.value;
    const payload = {
      product: finalName,
      code: matched?.code || '',
      quantity,
      unit: finalUnit,
      batch: batchEl.value.trim(),
      condition: condEl.value,
      ...(matched ? { stockItemId: matched.id } : {})
    };

    let targetIdx;
    if (editingLoanInItemIndex >= 0 && loanInItems[editingLoanInItemIndex]) {
      targetIdx = editingLoanInItemIndex;
      loanInItems[targetIdx] = payload;
      editingLoanInItemIndex = -1;
      showToast('Item atualizado no recebimento.');
    } else {
      const duplicateIdx = loanInItems.findIndex(it =>
        AlmoxCore.norm(it.product) === AlmoxCore.norm(payload.product) &&
        AlmoxCore.norm(it.unit) === AlmoxCore.norm(payload.unit) &&
        AlmoxCore.norm(it.batch) === AlmoxCore.norm(payload.batch) &&
        String(it.condition || '') === String(payload.condition || '')
      );
      if (duplicateIdx >= 0) {
        loanInItems[duplicateIdx].quantity = Math.round((Number(loanInItems[duplicateIdx].quantity || 0) + quantity) * 1000) / 1000;
        targetIdx = duplicateIdx;
        showToast(`Quantidade somada em ${finalName}.`);
      } else {
        loanInItems.push(payload);
        targetIdx = loanInItems.length - 1;
      }
      animateLoanDropToTray(
        document.getElementById('loanInAddItem'),
        document.getElementById('loanInItemList'),
        document.getElementById('loanInMirrorBadge'),
        finalName,
        `${quantity} ${finalUnit}`
      );
    }
    clearMsg(msgEl);
    clearLoanInItemInputs();
    syncLoanInItemFormMode();
    prodEl.focus();
    renderLoanInItems(targetIdx);
  }

  document.getElementById('loanInAddItem').addEventListener('click', addLoanInItem);
  document.getElementById('loanInEntryBox')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') {
      e.preventDefault();
      addLoanInItem();
    }
  });

  function resetLoanInForm({ keepCompletion = false } = {}) {
    editingLoanInItemIndex = -1;
    loanInIdempotencyKey = Repository.newIdempotencyKey('ent');
    if (!keepCompletion) lastCompletedLoanIn = null;
    document.getElementById('loanInOrigin').value = '';
    document.getElementById('loanInReceiver').value = db.activeOperator;
    document.getElementById('loanInSector').value = '';
    document.getElementById('loanInRefProtocol').value = '';
    document.getElementById('loanInNotes').value = '';
    clearLoanInItemInputs();
    renderLoanReference();
    loanInItems = [];
    renderLoanInItems();
    if (!keepCompletion) loanInWizard.reset();
    renderLoanInMirror();
    renderLoanOpenSideCards();
    syncLoanPendingBadges();
  }

  document.getElementById('clearLoanInBtn').addEventListener('click', () => {
    resetLoanInForm();
    clearMsg(document.getElementById('loanInMessage'));
  });

  function commitLoanInRecord({ origin, receiver, sector, refProtocol, notes, items, msgEl = null, onSuccess = null, idempotencyKey = null }) {
    const check = ValidationService.validateLoanInInput({ origin, receiver, sector, refProtocol, items }, db);
    if (!check.ok) {
      if (msgEl) showMsg(msgEl, check.errors[0], 'err');
      else showToast(check.errors[0], 'warn');
      return false;
    }

    const opKey = idempotencyKey || Repository.newIdempotencyKey('ent');
    runWithPin('Confirme seu PIN para registrar esta entrada de empréstimo.', async (confirmedOp) => {
      const itemsCopy = items.map(i => ({ ...i }));
      const txRes = await Repository.transact('loan_in:save', (working) => {
        const recheck = ValidationService.validateLoanInInput(
          { origin, receiver, sector, refProtocol, items: itemsCopy },
          working
        );
        if (!recheck.ok) return { abort: true, error: recheck.errors[0] };

        const nowStr = new Date().toLocaleString('pt-BR');
        const proto = nextProtocol('ENT', working.loansIn);
        const savedEntry = {
          id: CryptoService.randomId('li'),
          protocol: proto,
          createdAt: nowStr,
          createdBy: confirmedOp,
          origin,
          receiver,
          sector,
          refProtocol,
          notes,
          items: itemsCopy
        };
        working.loansIn.unshift(savedEntry);

        stockIntegration.applyStockSourceMovements({
          items: savedEntry.items,
          type: 'entry',
          sourceType: 'loan_in',
          sourceId: savedEntry.id,
          sourceProtocol: proto,
          reason: `Entrada de empréstimo ${proto}${refProtocol ? ` (Ref. ${refProtocol})` : ''} — ${sector}`,
          operator: confirmedOp,
          onlyConforme: true
        });

        let matchedLoan = null;
        if (refProtocol) {
          matchedLoan = working.loansOut.find(l => String(l.protocol || '').toUpperCase() === refProtocol.toUpperCase());
          if (matchedLoan) {
            recomputeLoanStatus(matchedLoan, nowStr);
          }
        }

        addAudit(
          'Entrada de empréstimo',
          `Protocolo ${proto} registrado (${sector})${matchedLoan ? ` — Ref. ${matchedLoan.protocol} (${matchedLoan.status === 'returned' ? 'quitado' : 'parcial'})` : ''}`,
          confirmedOp
        );
        return { proto, savedEntry: { ...savedEntry }, partial: Boolean(matchedLoan && matchedLoan.status === 'open') };
      }, { idempotencyKey: opKey, requiredPermission: 'loan:write', actorOverride: confirmedOp });

      if (!txRes.ok) {
        if (msgEl) showMsg(msgEl, txRes.error, 'err');
        else showToast(txRes.error, 'warn');
        return;
      }

      const { proto, savedEntry, partial } = txRes.result;
      refreshCatalogs();
      const partialNote = partial ? ' (devolução parcial registrada)' : '';
      showToast(`Entrada ${formatShortProtocol(proto)} registrada.${partialNote}`);
      if (typeof onSuccess === 'function') onSuccess(savedEntry);
      renderLoansOut();
      renderLoansInTab(savedEntry.id);
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      saveVoucherPdf(savedEntry, 'loan_in', 'history');
    }, null, { requiredPermission: 'loan:write' });
    return true;
  }

  document.getElementById('saveLoanInBtn').addEventListener('click', () => {
    const msgEl = document.getElementById('loanInMessage');
    const origin = document.getElementById('loanInOrigin').value.trim();
    const receiver = document.getElementById('loanInReceiver').value.trim();
    const sector = document.getElementById('loanInSector').value.trim();
    const refProtocol = document.getElementById('loanInRefProtocol').value.trim();

    commitLoanInRecord({
      origin,
      receiver,
      sector,
      refProtocol,
      notes: document.getElementById('loanInNotes').value.trim(),
      items: loanInItems,
      msgEl,
      idempotencyKey: loanInIdempotencyKey,
      onSuccess: (savedEntry) => {
        lastCompletedLoanIn = savedEntry ? { ...savedEntry } : null;
        resetLoanInForm({ keepCompletion: true });
        clearMsg(msgEl);
        loanInWizard.goTo(3, { skipValidation: true });
        renderLoanInMirror();
      }
    });
  });

  function openLoanReturnModal(loanId) {
    const loan = (db.loansOut || []).find(l => l.id === loanId && l.status === 'open');
    if (!loan) return;
    closeDrawer();
    activeReturnLoanId = loan.id;
    const life = AlmoxCore.getLoanLifecycleState(loan);
    const pending = life.pending.filter(it => it.pendingQty > 0);
    const modal = document.getElementById('loanReturnModalBackdrop');
    if (!modal) return;
    document.getElementById('loanReturnModalMeta').innerHTML = `
      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
        <div><strong>${escapeHtml(loan.protocol)}</strong> · ${escapeHtml(loan.sector)}</div>
        <span class="tag ${life.tagCls}">${escapeHtml(life.label)} (${life.progressPct}%)</span>
      </div>
      <div class="muted">Solicitado por ${escapeHtml(loan.requester)} · Emprestado: ${AlmoxCore.fmt(life.lentTotal)} · Já devolvido: ${AlmoxCore.fmt(life.returnedTotal)}</div>
    `;
    document.getElementById('loanReturnOriginInput').value = loan.sector || loan.requester || '';
    document.getElementById('loanReturnReceiverInput').value = db.activeOperator || '';
    document.getElementById('loanReturnNotesInput').value = '';
    clearMsg(document.getElementById('loanReturnModalError'));

    document.getElementById('loanReturnItemsBox').innerHTML = pending.map((it, idx) => `
      <div class="review-card" style="padding:10px 12px;gap:6px">
        <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <strong>${escapeHtml(it.product)}</strong>
          <span class="tag loan-open">Pendente: ${AlmoxCore.fmt(it.pendingQty)} de ${AlmoxCore.fmt(it.lentQty)} ${escapeHtml(it.unit)}</span>
        </div>
        <div class="grid" style="gap:8px">
          <div>
            <label>Qtd. devolvida agora (${escapeHtml(it.unit)})</label>
            <input type="number" min="0" max="${escapeHtml(it.pendingQty)}" step="any" value="${escapeHtml(it.pendingQty)}" data-return-qty="${idx}">
          </div>
          <div>
            <label>Condição</label>
            <select data-return-cond="${idx}">
              <option>Íntegro / Conforme</option>
              <option>Com avaria / Ressalva</option>
              <option>Uso parcial / Consumido</option>
            </select>
          </div>
        </div>
      </div>
    `).join('');

    modal.classList.remove('hidden');
  }

  document.getElementById('loanReturnModalCancel')?.addEventListener('click', () => {
    document.getElementById('loanReturnModalBackdrop')?.classList.add('hidden');
    activeReturnLoanId = null;
  });

  document.getElementById('loanReturnModalConfirm')?.addEventListener('click', () => {
    const loan = (db.loansOut || []).find(l => l.id === activeReturnLoanId);
    const errEl = document.getElementById('loanReturnModalError');
    if (!loan) return;
    const origin = document.getElementById('loanReturnOriginInput').value.trim();
    const receiver = document.getElementById('loanReturnReceiverInput').value.trim();
    if (!origin || !receiver) {
      showMsg(errEl, 'Informe quem entregou e quem recebeu no almoxarifado.', 'err');
      return;
    }

    const pending = getLoanPendingItems(loan).filter(it => it.pendingQty > 0);
    const returnedItems = [];
    for (let i = 0; i < pending.length; i += 1) {
      const qtyInput = document.querySelector(`[data-return-qty="${i}"]`);
      const condSelect = document.querySelector(`[data-return-cond="${i}"]`);
      const qty = parseFloat(qtyInput?.value || '0');
      if (Number.isNaN(qty) || qty < 0) {
        showMsg(errEl, 'Informe quantidades válidas (zero ou maior).', 'err');
        return;
      }
      if (qty > pending[i].pendingQty) {
        showMsg(errEl, `A quantidade de "${pending[i].product}" excede o saldo pendente (${pending[i].pendingQty}).`, 'err');
        return;
      }
      if (qty > 0) {
        returnedItems.push({
          product: pending[i].product,
          quantity: qty,
          unit: pending[i].unit,
          batch: pending[i].batch || '',
          condition: condSelect?.value || 'Íntegro / Conforme',
          ...(pending[i].stockItemId ? { stockItemId: pending[i].stockItemId } : {})
        });
      }
    }

    if (!returnedItems.length) {
      showMsg(errEl, 'Informe quantidade maior que zero para pelo menos um item.', 'err');
      return;
    }

    const notes = document.getElementById('loanReturnNotesInput').value.trim();
    document.getElementById('loanReturnModalBackdrop').classList.add('hidden');
    activeReturnLoanId = null;

    commitLoanInRecord({
      origin,
      receiver,
      sector: loan.sector,
      refProtocol: loan.protocol,
      notes: notes || `Devolução referente à saída ${loan.protocol}`,
      items: returnedItems
    });
  });

  function settleLoanOut(loanId) {
    closeDrawer();
    const opKey = Repository.newIdempotencyKey('emp_settle_' + loanId);
    runWithPin('Confirme seu PIN para dar baixa na devolução deste empréstimo.', async (confirmedOp) => {
      const txRes = await Repository.transact('loan_out:settle', (working) => {
        const loan = working.loansOut.find(l => l.id === loanId);
        if (!loan || loan.status !== 'open') return { abort: true, error: 'Empréstimo já encerrado ou não encontrado.' };
        const nowStr = new Date().toLocaleString('pt-BR');
        const pendingItems = getLoanPendingItems(loan).filter(it => it.pendingQty > 0);
        const itemsToReturn = (pendingItems.length ? pendingItems : loan.items).map(i => ({
          product: i.product,
          quantity: pendingItems.length ? i.pendingQty : i.quantity,
          unit: i.unit,
          batch: i.batch || '',
          expiry: i.expiry || '',
          condition: 'Íntegro / Conforme',
          ...(i.stockItemId ? { stockItemId: i.stockItemId } : {})
        }));

        const entProto = nextProtocol('ENT', working.loansIn);
        const returnedEntry = {
          id: CryptoService.randomId('li'),
          protocol: entProto,
          createdAt: nowStr,
          createdBy: confirmedOp,
          origin: loan.sector,
          receiver: confirmedOp,
          sector: loan.sector,
          refProtocol: loan.protocol,
          notes: `Devolução referente à saída ${loan.protocol}`,
          items: itemsToReturn
        };
        working.loansIn.unshift(returnedEntry);

        stockIntegration.applyStockSourceMovements({
          items: returnedEntry.items,
          type: 'entry',
          sourceType: 'loan_in',
          sourceId: returnedEntry.id,
          sourceProtocol: entProto,
          reason: `Devolução ${entProto} (Ref. ${loan.protocol}) — ${loan.sector}`,
          operator: confirmedOp,
          onlyConforme: true
        });

        loan.status = 'returned';
        loan.returnedAt = nowStr;

        addAudit('Baixa de empréstimo', `${loan.protocol} marcado como devolvido (${entProto})`, confirmedOp);
        return { entProto, loanProto: loan.protocol, returnedEntry: { ...returnedEntry } };
      }, { idempotencyKey: opKey, requiredPermission: 'loan:write', actorOverride: confirmedOp });

      if (!txRes.ok) {
        showToast(txRes.error, 'warn');
        return;
      }

      const { entProto, loanProto, returnedEntry } = txRes.result;
      refreshCatalogs();
      renderLoansOut();
      renderLoansInTab(returnedEntry.id);
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      showToast(`Devolução ${entProto} registrada para ${loanProto}.`);
      saveVoucherPdf(returnedEntry, 'loan_in', 'history');
    }, null, { requiredPermission: 'loan:write' });
  }

  function deleteLoanIn(id) {
    const entry = (db.loansIn || []).find(e => e.id === id);
    if (!entry) return;
    runWithPin(`Autorização de Supervisor para excluir a entrada ${entry.protocol}.`, async (confirmedOp) => {
      const txRes = await Repository.transact('loan_in:delete', (working) => {
        const idx = working.loansIn.findIndex(e => e.id === id);
        if (idx === -1) return { abort: true, error: 'Entrada não encontrada.' };
        const removed = working.loansIn[idx];
        stockIntegration.reverseStockSourceMovements({
          sourceType: 'loan_in',
          sourceId: removed.id,
          sourceProtocol: removed.protocol,
          reason: `Estorno por exclusão de ${removed.protocol}`,
          operator: confirmedOp
        });
        working.loansIn.splice(idx, 1);
        working.deletedRecords.push({ collection: 'loansIn', id: removed.id, protocol: removed.protocol, deletedAt: Date.now() });

        if (removed.refProtocol) {
          const matched = working.loansOut.find(l =>
            String(l.protocol || '').toUpperCase() === String(removed.refProtocol || '').toUpperCase()
          );
          if (matched) recomputeLoanStatus(matched);
        }

        addAudit('Exclusão de entrada de empréstimo', `Protocolo ${removed.protocol} removido por ${confirmedOp}`, confirmedOp);
        return { protocol: removed.protocol };
      }, { requiredPermission: 'record:delete', actorOverride: confirmedOp });

      if (!txRes.ok) {
        showToast(txRes.error, 'warn');
        return;
      }

      closeDrawer();
      refreshCatalogs();
      renderLoansOut();
      renderLoansInTab();
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      showToast(`Entrada ${txRes.result.protocol} excluída.`, 'warn');
    }, null, { requiredPermission: 'record:delete' });
  }

  function pullLoanItemsToEntry(loanId) {
    const loan = loanId
      ? db.loansOut.find(l => l.id === loanId)
      : db.loansOut.find(l => String(l.protocol || '').toUpperCase() === document.getElementById('loanInRefProtocol').value.trim().toUpperCase());
    if (!loan) return;

    const pending = getLoanPendingItems(loan).filter(it => it.pendingQty > 0);
    if (!pending.length) return;

    if (loanInItems.length && !confirm('Substituir os itens atualmente no rascunho pelos itens pendentes deste empréstimo?')) {
      return;
    }

    document.getElementById('loanInRefProtocol').value = loan.protocol;
    document.getElementById('loanInOrigin').value = loan.sector || loan.requester || '';
    document.getElementById('loanInSector').value = loan.sector || '';
    loanInItems = pending.map(it => ({
      product: it.product,
      quantity: it.pendingQty,
      unit: it.unit,
      batch: it.batch || '',
      condition: 'Íntegro / Conforme',
      ...(it.stockItemId ? { stockItemId: it.stockItemId } : {})
    }));
    renderLoanReference();
    renderLoanInItems();
    loanInHub.activate('new_loan_in');
    loanInWizard.goTo(2, { skipValidation: true });
  }

  function renderLoanReference() {
    const input = document.getElementById('loanInRefProtocol');
    const summary = document.getElementById('loanReferenceSummary');
    if (!input || !summary) return;
    const protocol = input.value.trim().toUpperCase();
    const match = protocol && db.loansOut.find(loan => loan.status === 'open' && (String(loan.protocol || '').toUpperCase() === protocol || formatShortProtocol(loan.protocol || '').toUpperCase() === protocol));
    summary.hidden = !match;
    if (!match) {
      summary.innerHTML = '';
      return;
    }
    const pending = getLoanPendingItems(match);
    summary.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <div><strong>${escapeHtml(formatShortProtocol(match.protocol))}</strong> · ${escapeHtml(match.sector)}</div>
        <button type="button" class="secondary sm" data-action="pull-loan-items" data-value="${escapeHtml(match.id)}">Puxar itens pendentes</button>
      </div>
      <ul>${pending.map(item => `<li>${escapeHtml(item.product)} — ${AlmoxCore.fmt(item.pendingQty)} ${escapeHtml(item.unit)} pendente(s) <span class="muted">(de ${AlmoxCore.fmt(item.lentQty)})</span></li>`).join('')}</ul>
    `;
  }

  document.getElementById('loanInRefProtocol').addEventListener('input', renderLoanReference);

  function selectLoanReference(id) {
    const loan = db.loansOut.find(record => record.id === id && record.status === 'open');
    if (!loan) return;
    pullLoanItemsToEntry(loan.id);
    document.getElementById('loanInProduct')?.focus();
  }

  function renderLoanKpiTile(label, value, tone = '', filterAttr = '', active = false) {
    const tag = filterAttr ? 'button' : 'div';
    const typeAttr = filterAttr ? ' type="button"' : '';
    return `
      <${tag}${typeAttr} class="ops-kpi-card${filterAttr ? ' is-clickable' : ''}${active ? ' is-active' : ''}${tone ? ` is-${tone}` : ''}" ${filterAttr}>
        <span class="ops-kpi-label">${escapeHtml(label)}</span>
        <strong class="ops-kpi-val">${escapeHtml(value)}</strong>
      </${tag}>
    `;
  }

  function renderLoanCenteredEmpty(title, subtitle, btnHtml = '') {
    return `
      <div class="ops-table-empty-center">
        <div class="ops-table-empty-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>
        </div>
        <strong>${escapeHtml(title)}</strong>
        ${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}
        ${btnHtml ? `<div class="ops-table-empty-actions">${btnHtml}</div>` : ''}
      </div>
    `;
  }

  function syncLoanOutSectorFilter(allLoansList) {
    const select = document.getElementById('loanFilterSector');
    if (!select) return;
    const current = select.value;
    const sectors = [...new Set(allLoansList.map(l => l.sector).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'pt-BR'));
    select.innerHTML = '<option value="">Todas as empresas / unidades</option>' +
      sectors.map(s => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
    if (sectors.includes(current)) select.value = current;
  }

  function renderLoansOut(highlightId) {
    renderLoanOpenSideCards();
    syncLoanPendingBadges();

    const allLoans = db.loansOut || [];
    syncLoanOutSectorFilter(allLoans);
    const openCount = allLoans.filter(l => l.status === 'open').length;
    const lateCount = allLoans.filter(l => isLoanOverdue(l)).length;
    const returnedCount = allLoans.filter(l => l.status === 'returned').length;
    const st = document.getElementById('loanFilterStatus')?.value || '';
    const sec = document.getElementById('loanFilterSector')?.value || '';

    const kpiStrip = document.getElementById('loanOutKpiStrip');
    if (kpiStrip) {
      kpiStrip.innerHTML = [
        renderLoanKpiTile('Em aberto', openCount, openCount ? 'warn' : 'ok', 'data-loan-kpi-filter="open"', st === 'open'),
        renderLoanKpiTile('Em atraso', lateCount, lateCount ? 'err' : 'ok', 'data-loan-kpi-filter="late"', st === 'late'),
        renderLoanKpiTile('Devolvidos', returnedCount, 'ok', 'data-loan-kpi-filter="returned"', st === 'returned'),
        renderLoanKpiTile('Total de saídas', allLoans.length, '', 'data-loan-kpi-filter=""', st === '')
      ].join('');
    }

    const container = document.getElementById('loanRecords');
    if (!container) return;
    const q = (document.getElementById('loanSearch')?.value || '').toLowerCase().trim();

    const list = allLoans.filter(l => {
      if (st === 'late') {
        if (!isLoanOverdue(l)) return false;
      } else if (st && l.status !== st) {
        return false;
      }
      if (sec && l.sector !== sec) return false;
      if (!q) return true;
      const hay = [
        l.protocol, formatShortProtocol(l.protocol), l.requester, l.receiver, l.sector, l.storekeeper, l.notes,
        ...(l.items || []).map(i => {
          const linked = stockIntegration.findStockItem(i.product, i.stockItemId);
          return `${i.code || linked?.code || ''} ${i.product} ${i.batch || ''}`;
        })
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });

    const countPill = document.getElementById('loanOutTableCountPill');
    if (countPill) countPill.textContent = `${list.length} ${list.length === 1 ? 'registro' : 'registros'}`;

    if (!list.length) {
      container.innerHTML = renderLoanCenteredEmpty(
        allLoans.length ? 'Nenhum empréstimo corresponde aos filtros.' : 'Nenhuma saída de empréstimo registrada.',
        allLoans.length ? 'Limpe a busca ou altere os filtros para visualizar todos.' : 'Registre uma saída para controlar devoluções e prazos.',
        allLoans.length
          ? '<button type="button" class="secondary sm" id="loanClearFiltersBtn">Limpar filtros</button>'
          : '<button type="button" class="primary sm ops-btn-wave" data-jump-subtab="loan_out:new_loan_out">Registrar primeira saída</button>'
      );
      return;
    }

    const page = loansOutPager.slicePage(list);
    container.innerHTML = `
      <div class="data-grid-scroll">
        <table class="data-grid" aria-label="Saídas de empréstimo">
          <thead>
            <tr>
              <th>Código</th>
              <th>Empresa / Solicitante</th>
              <th>Itens / Pendência</th>
              <th>Ciclo de retorno</th>
              <th>Previsão</th>
              <th>Situação</th>
              <th class="grid-actions-cell no-print">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${page.visible.map(l => {
              const life = AlmoxCore.getLoanLifecycleState(l);
              const pendingOpen = l.status === 'open' ? life.pending.filter(i => i.pendingQty > 0) : [];
              const itemSummary = pendingOpen.length
                ? `${pendingOpen[0].product} (${AlmoxCore.fmt(pendingOpen[0].pendingQty)} ${pendingOpen[0].unit})${pendingOpen.length > 1 ? ` <span class="muted">(+${pendingOpen.length - 1})</span>` : ''}`
                : `${escapeHtml(life.pending[0]?.product || '-')}${life.pending.length > 1 ? ` <span class="muted">(+${life.pending.length - 1})</span>` : ''}`;
              return `
                <tr class="${l.id === highlightId ? 'recent-change' : ''}" data-open-loan-out="${escapeHtml(l.id)}">
                  <td><span class="protocol-pill">${escapeHtml(formatShortProtocol(l.protocol))}</span></td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(l.sector)}</div>
                    <div class="grid-cell-sub">${escapeHtml(l.requester)}</div>
                  </td>
                  <td>${pendingOpen.length ? `${escapeHtml(pendingOpen[0].product)} <span class="muted">(${AlmoxCore.fmt(pendingOpen[0].pendingQty)} ${escapeHtml(pendingOpen[0].unit)} pend.${pendingOpen.length > 1 ? ` · +${pendingOpen.length - 1}` : ''})</span>` : itemSummary}</td>
                  <td>
                    <div class="loan-lifecycle">
                      <div class="lifecycle-bar" aria-hidden="true"><div class="lifecycle-fill" style="width:${life.progressPct}%"></div></div>
                      <span class="muted">${life.progressPct}%</span>
                    </div>
                  </td>
                  <td class="muted">${escapeHtml(l.expectedReturn || 'Sem prev.')}</td>
                  <td><span class="tag ${life.tagCls}">${escapeHtml(life.label)}</span></td>
                  <td class="grid-actions-cell no-print">
                    <div class="row-menu-wrap">
                      ${l.status === 'open' ? `<button type="button" class="primary sm" data-action="open-loan-return" data-value="${escapeHtml(l.id)}">Devolver</button>` : ''}
                      <button type="button" class="quiet sm" data-loan-out-menu="${escapeHtml(l.id)}" aria-label="Mais ações">⋮</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${loansOutPager.pageFooterHtml(page, 'saídas de empréstimo')}
    `;
  }

  document.getElementById('loanRecords')?.addEventListener('click', event => {
    const clearBtn = event.target.closest?.('#loanClearFiltersBtn');
    if (clearBtn) {
      document.getElementById('loanSearch').value = '';
      if (document.getElementById('loanFilterSector')) document.getElementById('loanFilterSector').value = '';
      document.getElementById('loanFilterStatus').value = '';
      loansOutPager.reset();
      renderLoansOut();
      return;
    }
    const menuBtn = event.target.closest?.('[data-loan-out-menu]');
    if (menuBtn) {
      event.stopPropagation();
      const l = (db.loansOut || []).find(x => x.id === menuBtn.dataset.loanOutMenu);
      if (!l) return;
      const items = [];
      if (l.status === 'open') {
        items.push({ label: 'Registrar devolução', action: 'open-loan-return', value: l.id });
        items.push({ label: 'Dar baixa total', action: 'settle-loan-out', value: l.id });
        items.push({ label: 'Editar saída', action: 'edit-loan-out', value: l.id });
      }
      items.push({ label: 'Imprimir comprovante', action: 'print-loan-out', value: l.id });
      items.push({ label: 'Excluir', action: 'delete-loan-out', value: l.id, danger: true });
      openRowMenu(menuBtn, items);
      return;
    }
    const row = event.target.closest?.('tr[data-open-loan-out]');
    if (row && !event.target.closest?.('button')) {
      if (typeof openHistoryDetail === 'function') openHistoryDetail('loan_out', row.dataset.openLoanOut);
    }
  });

  function renderLoansInTab(highlightId) {
    renderLoanOpenSideCards();
    syncLoanPendingBadges();
    renderLoanReference();

    const allIn = db.loansIn || [];
    const linkedIn = allIn.filter(e => Boolean(e.refProtocol)).length;
    const standaloneIn = allIn.length - linkedIn;
    const totalReturnedItems = allIn.reduce((sum, e) => sum + ((e.items || []).length), 0);
    const typeFilter = document.getElementById('loanInFilterType')?.value || '';
    const q = (document.getElementById('loanInSearch')?.value || '').toLowerCase().trim();

    const inKpi = document.getElementById('loanInKpiStrip');
    if (inKpi) {
      inKpi.innerHTML = [
        renderLoanKpiTile('Entradas registradas', allIn.length, 'ok', 'data-loan-in-kpi-filter=""', typeFilter === ''),
        renderLoanKpiTile('Devoluções vinculadas', linkedIn, '', 'data-loan-in-kpi-filter="linked"', typeFilter === 'linked'),
        renderLoanKpiTile('Entradas de terceiros', standaloneIn, standaloneIn ? 'warn' : '', 'data-loan-in-kpi-filter="standalone"', typeFilter === 'standalone'),
        renderLoanKpiTile('Itens conferidos', totalReturnedItems)
      ].join('');
    }

    const filteredIn = allIn.filter(e => {
      if (typeFilter === 'linked' && !e.refProtocol) return false;
      if (typeFilter === 'standalone' && e.refProtocol) return false;
      if (!q) return true;
      const hay = [
        e.protocol, formatShortProtocol(e.protocol),
        e.refProtocol, e.refProtocol ? formatShortProtocol(e.refProtocol) : '',
        e.origin, e.sector, e.receiver, e.notes,
        ...(e.items || []).map(i => {
          const linked = stockIntegration.findStockItem(i.product, i.stockItemId);
          return `${i.code || linked?.code || ''} ${i.product} ${i.batch || ''}`;
        })
      ].join(' ').toLowerCase();
      return hay.includes(q);
    });

    const inCountPill = document.getElementById('loanInTableCountPill');
    if (inCountPill) inCountPill.textContent = `${filteredIn.length} ${filteredIn.length === 1 ? 'registro' : 'registros'}`;

    const listEl = document.getElementById('loanInRecordsList');
    if (!listEl) return;
    if (!filteredIn.length) {
      listEl.innerHTML = renderLoanCenteredEmpty(
        allIn.length ? 'Nenhum registro corresponde aos filtros.' : 'Nenhuma devolução ou entrada registrada.',
        allIn.length
          ? 'Limpe os filtros para visualizar todo o histórico de devoluções e entradas.'
          : 'Para devolver uma saída nossa, acesse "Acompanhar saídas" e clique em Devolver. Para receber material de outro hospital, registre uma entrada de terceiros.',
        allIn.length
          ? '<button type="button" class="secondary sm" id="loanInClearFiltersBtn">Limpar filtros</button>'
          : '<button type="button" class="primary sm ops-btn-wave" data-loan-jump="loan_out:track_loan_out">Ir para Acompanhar saídas</button><button type="button" class="secondary sm" data-jump-subtab="loan_in:new_loan_in">+ Entrada de terceiros</button>'
      );
      return;
    }
    const inPage = loansInPager.slicePage(filteredIn);
    listEl.innerHTML = `
      <div class="data-grid-scroll">
        <table class="data-grid" aria-label="Devoluções e entradas de empréstimo">
          <thead>
            <tr>
              <th>Código</th>
              <th>Empresa / Origem</th>
              <th>Referência</th>
              <th>Itens</th>
              <th>Data/Hora</th>
              <th class="grid-actions-cell no-print">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${inPage.visible.map(e => {
              const sameOrigin = String(e.origin || '').trim().toLowerCase() === String(e.sector || '').trim().toLowerCase();
              return `
                <tr class="${e.id === highlightId ? 'recent-change' : ''}" data-open-loan-in="${escapeHtml(e.id)}">
                  <td><span class="protocol-pill">${escapeHtml(formatShortProtocol(e.protocol))}</span></td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(e.sector)}</div>
                    ${(!sameOrigin && e.origin) ? `<div class="grid-cell-sub">${escapeHtml(e.origin)}</div>` : ''}
                  </td>
                  <td>${e.refProtocol ? `<span class="tag">${escapeHtml(formatShortProtocol(e.refProtocol))}</span>` : '<span class="muted">Terceiros / Avulso</span>'}</td>
                  <td>${escapeHtml((e.items || [])[0]?.product || '-')}${(e.items || []).length > 1 ? ` (+${e.items.length - 1})` : ''}</td>
                  <td class="muted">${escapeHtml(e.createdAt)}</td>
                  <td class="grid-actions-cell no-print">
                    <div class="row-menu-wrap">
                      <button type="button" class="secondary sm" data-action="print-loan-in" data-value="${escapeHtml(e.id)}">Imprimir</button>
                      <button type="button" class="danger sm" data-action="delete-loan-in" data-value="${escapeHtml(e.id)}">Excluir</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${loansInPager.pageFooterHtml(inPage, 'devoluções e entradas')}
    `;
  }

  function handleLoanPanelDelegatedClick(event) {
    const kpiFilter = event.target.closest?.('[data-loan-kpi-filter]');
    if (kpiFilter) {
      const sel = document.getElementById('loanFilterStatus');
      if (sel) {
        sel.value = kpiFilter.dataset.loanKpiFilter || '';
        loansOutPager.reset();
        renderLoansOut();
      }
      return;
    }

    const inKpiFilter = event.target.closest?.('[data-loan-in-kpi-filter]');
    if (inKpiFilter) {
      const sel = document.getElementById('loanInFilterType');
      if (sel) {
        sel.value = inKpiFilter.dataset.loanInKpiFilter || '';
        loansInPager.reset();
        renderLoansInTab();
      }
      return;
    }

    const reasonBtn = event.target.closest?.('[data-loan-reason-val]');
    if (reasonBtn) {
      const sel = document.getElementById('loanReason');
      if (sel) {
        sel.value = reasonBtn.dataset.loanReasonVal || '';
        saveLoanDraft();
        syncLoanReasonUi();
        renderLoanOutMirror();
      }
      return;
    }

    const daysBtn = event.target.closest?.('[data-loan-days]');
    if (daysBtn) {
      const days = Number(daysBtn.dataset.loanDays);
      const inp = document.getElementById('loanExpectedReturn');
      if (inp && Number.isFinite(days)) {
        const dt = new Date();
        dt.setDate(dt.getDate() + days);
        inp.value = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        saveLoanDraft();
        renderLoanOutMirror();
      }
      return;
    }

    const editOutBtn = event.target.closest?.('[data-edit-loan-out-item]');
    if (editOutBtn) {
      editLoanOutDraftItem(Number(editOutBtn.dataset.editLoanOutItem));
      return;
    }

    const editInBtn = event.target.closest?.('[data-edit-loan-in-item]');
    if (editInBtn) {
      editLoanInDraftItem(Number(editInBtn.dataset.editLoanInItem));
      return;
    }

    const outDeltaBtn = event.target.closest?.('[data-loan-out-qty-delta]');
    if (outDeltaBtn) {
      const [idxStr, deltaStr] = String(outDeltaBtn.dataset.loanOutQtyDelta || '').split(':');
      const idx = Number(idxStr);
      const delta = Number(deltaStr);
      const item = loanOutItems[idx];
      if (item && Number.isFinite(delta)) {
        const nextQty = Math.round(((Number(item.quantity) || 1) + delta) * 100) / 100;
        if (nextQty <= 0) removeLoanOutItem(idx);
        else {
          item.quantity = nextQty;
          saveLoanDraft();
          renderLoanOutItems(idx);
        }
      }
      return;
    }

    const inDeltaBtn = event.target.closest?.('[data-loan-in-qty-delta]');
    if (inDeltaBtn) {
      const [idxStr, deltaStr] = String(inDeltaBtn.dataset.loanInQtyDelta || '').split(':');
      const idx = Number(idxStr);
      const delta = Number(deltaStr);
      const item = loanInItems[idx];
      if (item && Number.isFinite(delta)) {
        const nextQty = Math.round(((Number(item.quantity) || 1) + delta) * 100) / 100;
        if (nextQty <= 0) removeLoanInItem(idx);
        else {
          item.quantity = nextQty;
          renderLoanInItems(idx);
        }
      }
      return;
    }

    const drawerBtn = event.target.closest?.('[data-open-loan-drawer]');
    if (drawerBtn && typeof openHistoryDetail === 'function') {
      openHistoryDetail('loan_out', drawerBtn.dataset.openLoanDrawer);
      return;
    }

    const jumpSubtabBtn = event.target.closest?.('[data-jump-subtab]');
    if (jumpSubtabBtn) {
      const [panel, subtab] = String(jumpSubtabBtn.dataset.jumpSubtab || '').split(':');
      if (panel === 'loan_out') loanOutHub.activate(subtab);
      if (panel === 'loan_in') loanInHub.activate(subtab);
      return;
    }

    if (event.target.closest?.('#newLoanOutAfterDoneBtn')) {
      resetLoanOutForm();
      clearMsg(document.getElementById('loanMessage'));
      return;
    }
    if (event.target.closest?.('#goTrackLoansAfterDoneBtn')) {
      loanOutHub.activate('track_loan_out');
      return;
    }
    if (event.target.closest?.('#newLoanInAfterDoneBtn')) {
      resetLoanInForm();
      clearMsg(document.getElementById('loanInMessage'));
      return;
    }
    if (event.target.closest?.('#goHistoryLoansAfterDoneBtn')) {
      loanInHub.activate('history_loan_in');
      return;
    }
    if (event.target.closest?.('#loanInClearFiltersBtn')) {
      const qEl = document.getElementById('loanInSearch');
      const tEl = document.getElementById('loanInFilterType');
      if (qEl) qEl.value = '';
      if (tEl) tEl.value = '';
      loansInPager.reset();
      renderLoansInTab();
    }
  }

  document.getElementById('loan_out')?.addEventListener('click', handleLoanPanelDelegatedClick);
  document.getElementById('loan_in')?.addEventListener('click', handleLoanPanelDelegatedClick);

  document.getElementById('loanInRecordsList')?.addEventListener('click', event => {
    const row = event.target.closest?.('tr[data-open-loan-in]');
    if (row && !event.target.closest?.('button') && typeof openHistoryDetail === 'function') {
      openHistoryDetail('loan_in', row.dataset.openLoanIn);
    }
  });

  const debouncedLoansOutSearch = debounce(() => {
    loansOutPager.reset();
    renderLoansOut();
  }, 220);

  document.getElementById('loanSearch')?.addEventListener('input', debouncedLoansOutSearch);
  document.getElementById('loanFilterSector')?.addEventListener('change', () => {
    loansOutPager.reset();
    renderLoansOut();
  });
  document.getElementById('loanFilterStatus')?.addEventListener('change', () => {
    loansOutPager.reset();
    renderLoansOut();
  });

  const debouncedLoansInSearch = debounce(() => {
    loansInPager.reset();
    renderLoansInTab();
  }, 220);

  document.getElementById('loanInSearch')?.addEventListener('input', debouncedLoansInSearch);
  document.getElementById('loanInFilterType')?.addEventListener('change', () => {
    loansInPager.reset();
    renderLoansInTab();
  });

  checkLoanDraftBanner();
  syncLoanOutStepChrome(loanOutWizard?.getStep?.() || 1);
  syncLoanInStepChrome(loanInWizard?.getStep?.() || 1);
  syncLoanReasonUi();
  renderLoanOutMirror();
  renderLoanInMirror();
  renderLoanOpenSideCards();
  syncLoanPendingBadges();

  function getLoanOutDraftItems() {
    return loanOutItems;
  }

  return {
    renderLoanOutItems,
    renderLoanInItems,
    renderLoansOut,
    renderLoansInTab,
    getLoanOutDraftItems,
    removeLoanOutItem,
    removeLoanInItem,
    editLoanOut,
    deleteLoanOut,
    deleteLoanIn,
    settleLoanOut,
    openLoanReturnModal,
    selectLoanReference,
    pullLoanItemsToEntry,
    getLoanStatusTag,
    isLoanOverdue,
    restoreLoanDraft,
    discardLoanDraft,
  };
})();
