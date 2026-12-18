const {
  renderWithdrawalItems,
  renderHistory,
  getWithdrawalDraftItems,
  removeWithdrawalItem,
  toggleWithdrawalStatus,
  setErpReq,
  editWithdrawal,
  deleteWithdrawal,
  openHistoryDetail,
  restoreWithdrawalDraft,
  discardWithdrawalDraft,
} = (() => {
  let withdrawalItems = [];
  let editingItemIndex = -1;
  let editingWithdrawalId = null;
  let lastCompletedWithdrawal = null;
  let historySort = { key: 'ts', dir: 'desc' };
  let historyDensity = 'comfortable';
  try {
    if (localStorage.getItem('almox_history_density') === 'compact') historyDensity = 'compact';
  } catch {}
  let withdrawalIdempotencyKey = Repository.newIdempotencyKey('sai');

  const historyPager = createListPager(
    'historyRecords',
    () => renderHistory(),
    () => computeAdaptivePageSize(historyDensity === 'compact' ? 'compact' : 'grid')
  );

  function saveWithdrawalDraft() {
    if (editingWithdrawalId || typeof DraftStore === 'undefined') return;
    DraftStore.save('withdrawal', {
      requester: document.getElementById('requester')?.value || '',
      receiver: document.getElementById('receiver')?.value || '',
      sector: document.getElementById('sector')?.value || '',
      storekeeper: document.getElementById('storekeeper')?.value || '',
      reason: document.getElementById('reason')?.value || '',
      notes: document.getElementById('notes')?.value || '',
      items: withdrawalItems
    });
  }

  function checkWithdrawalDraftBanner() {
    const banner = document.getElementById('withdrawalDraftBanner');
    if (!banner || typeof DraftStore === 'undefined') return;
    const draft = !editingWithdrawalId ? DraftStore.load('withdrawal') : null;
    if (!draft) {
      banner.classList.add('hidden');
      return;
    }
    const textEl = document.getElementById('withdrawalDraftText');
    const itemCount = Array.isArray(draft.items) ? draft.items.length : 0;
    if (textEl) {
      textEl.textContent = `Rascunho não finalizado encontrado (${draft.sector || 'sem setor'} · ${itemCount} item/ns${draft.savedAt ? ` · salvo às ${draft.savedAt}` : ''}).`;
    }
    banner.classList.remove('hidden');
  }

  function restoreWithdrawalDraft() {
    if (typeof DraftStore === 'undefined') return;
    const draft = DraftStore.load('withdrawal');
    if (!draft) return;
    document.getElementById('requester').value = draft.requester || '';
    document.getElementById('receiver').value = draft.receiver || '';
    document.getElementById('sector').value = draft.sector || '';
    document.getElementById('storekeeper').value = draft.storekeeper || db.activeOperator;
    if (draft.reason) document.getElementById('reason').value = draft.reason;
    document.getElementById('notes').value = draft.notes || '';
    withdrawalItems = Array.isArray(draft.items) ? draft.items.map(i => ({ ...i })) : [];
    syncAttendanceInteractiveUi();
    renderWithdrawalItems();
    document.getElementById('withdrawalDraftBanner')?.classList.add('hidden');
    if (withdrawalItems.length && draft.requester && draft.receiver && draft.sector) {
      withdrawalWizard.goTo(2, { skipValidation: true });
    }
    showToast('Rascunho restaurado.');
  }

  function discardWithdrawalDraft() {
    if (typeof DraftStore === 'undefined') return;
    if (!confirm('Descartar o rascunho salvo de retirada?')) return;
    DraftStore.clear('withdrawal');
    document.getElementById('withdrawalDraftBanner')?.classList.add('hidden');
    showToast('Rascunho descartado.', 'warn');
  }

  function markInvalidFields(entries) {
    entries.forEach(([id, ok]) => {
      document.getElementById(id)?.classList.toggle('is-field-invalid', !ok);
    });
  }

  function validateStep1() {
    const msgEl = document.getElementById('formMessage');
    const requester = document.getElementById('requester').value.trim();
    const receiver = document.getElementById('receiver').value.trim();
    const sector = document.getElementById('sector').value;
    const storekeeper = document.getElementById('storekeeper').value.trim();
    const ok = Boolean(requester && receiver && sector && storekeeper);
    markInvalidFields([
      ['requester', Boolean(requester)],
      ['receiver', Boolean(receiver)],
      ['sector', Boolean(sector)],
      ['storekeeper', Boolean(storekeeper)]
    ]);
    if (!ok) {
      showMsg(msgEl, 'Preencha todos os campos obrigatórios (*).', 'err');
      return false;
    }
    clearMsg(msgEl);
    return true;
  }

  const WITHDRAWAL_STAGE_META = Object.freeze({
    1: ['Dados do atendimento', 'Etapa 1 de 4 · Atendimento'],
    2: ['Seleção de materiais', 'Etapa 2 de 4 · Materiais'],
    3: ['Observações e envio', 'Etapa 3 de 4 · Conferência'],
    4: ['Retirada concluída', 'Etapa 4 de 4 · Conclusão']
  });

  function syncWithdrawalStepChrome(step) {
    const numStep = Math.min(4, Math.max(1, Number(step) || 1));
    const meta = WITHDRAWAL_STAGE_META[numStep] || WITHDRAWAL_STAGE_META[1];
    const panel = document.getElementById('new');
    const stageTitle = document.getElementById('withdrawalStageTitle');
    const heroPill = document.getElementById('withdrawalHeroStepPill');
    const progressFill = document.getElementById('withdrawalProgressFill');
    if (panel) panel.dataset.activeStep = String(numStep);
    if (stageTitle) stageTitle.textContent = meta[0];
    if (heroPill) heroPill.textContent = meta[1];
    if (progressFill) progressFill.style.width = `${numStep * 25}%`;
  }

  function syncAttendanceInteractiveUi() {
    const reasonVal = document.getElementById('reason')?.value || '';
    document.querySelectorAll('#withdrawalReasonGrid [data-reason-val]').forEach(card => {
      const selected = card.dataset.reasonVal === reasonVal;
      card.classList.toggle('is-selected', selected);
      card.setAttribute('aria-pressed', String(selected));
    });
  }

  function renderWithdrawalMirror(stepOverride) {
    const body = document.getElementById('withdrawalMirrorBody');
    const badge = document.getElementById('withdrawalMirrorBadge');
    if (!body) return;

    const currentStep = Number.isFinite(stepOverride)
      ? stepOverride
      : (typeof withdrawalWizard?.getStep === 'function' ? withdrawalWizard.getStep() : 1);
    const useCompleted = currentStep === 4 && lastCompletedWithdrawal;
    const source = useCompleted ? lastCompletedWithdrawal : {
      requester: document.getElementById('requester')?.value.trim() || '',
      receiver: document.getElementById('receiver')?.value.trim() || '',
      sector: document.getElementById('sector')?.value || '',
      storekeeper: document.getElementById('storekeeper')?.value.trim() || '',
      reason: document.getElementById('reason')?.value || '',
      notes: document.getElementById('notes')?.value.trim() || '',
      items: withdrawalItems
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
      body.innerHTML = `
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
      return;
    }

    body.innerHTML = `
      <div class="ops-mirror-meta">
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Setor</span>
          <strong class="ops-mirror-val">${escapeHtml(source.sector || 'Não definido')}</strong>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Solicitante → Recebedor</span>
          <span class="ops-mirror-val">${escapeHtml(source.requester || '—')} → ${escapeHtml(source.receiver || '—')}</span>
        </div>
        <div class="ops-mirror-row">
          <span class="ops-mirror-key">Almoxarife</span>
          <span class="ops-mirror-val">${escapeHtml(source.storekeeper || db.activeOperator || '—')}</span>
        </div>
        ${source.reason ? `
          <div class="ops-mirror-row">
            <span class="ops-mirror-key">Motivo</span>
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
                ${(it.batch || it.expiry) ? `<span class="ops-mirror-item-meta">${[it.batch ? `Lote ${escapeHtml(it.batch)}` : '', it.expiry ? `Val. ${escapeHtml(it.expiry)}` : ''].filter(Boolean).join(' · ')}</span>` : ''}
              </div>
              <div class="ops-mirror-item-ctrl">
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-item-qty-delta="${i}:-1" aria-label="Reduzir quantidade">−</button>` : ''}
                <span class="ops-mirror-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
                ${!useCompleted ? `<button type="button" class="ops-mini-btn" data-item-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>` : ''}
                ${!useCompleted ? `<button type="button" class="ops-mini-btn is-del" data-action="remove-withdrawal-item" data-value="${i}" aria-label="Remover item">×</button>` : ''}
              </div>
            </li>
          `).join('')}
        </ul>
      ` : '<p class="ops-mirror-waiting">Nenhum material adicionado ainda.</p>'}
      ${source.notes ? `<div class="ops-mirror-note"><b>Obs.:</b> ${escapeHtml(source.notes)}</div>` : ''}
    `;
  }

  function renderWithdrawalRecentCard() {
    const body = document.getElementById('withdrawalRecentBody');
    const pill = document.getElementById('withdrawalRecentCountPill');
    if (!body) return;

    const all = [...(db.withdrawals || [])].sort((a, b) => parseBrOrIsoDate(b.createdAt) - parseBrOrIsoDate(a.createdAt));
    const today = all.filter(w => matchesDatePeriod(parseBrOrIsoDate(w.createdAt), 'today'));
    if (pill) pill.textContent = `${today.length} hoje`;

    const latest = all[0];
    const latestTime = latest?.createdAt ? String(latest.createdAt).split(',')[1]?.trim().slice(0, 5) || latest.createdAt : '';
    const idleCaption = today.length === 1 ? 'retirada hoje' : 'retiradas hoje';
    const idleSub = today.length && latestTime
      ? `Última às ${latestTime} · ${all.length} no total`
      : (all.length ? `${all.length} registrada(s) no histórico` : 'Nenhuma retirada registrada ainda');

    body.innerHTML = `
      <div class="tv-idle-stage">
        <div class="tv-droplet-aura">
          <span class="tv-droplet-ring" aria-hidden="true"></span>
          <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
          <strong class="tv-hero-num is-warn">${today.length}</strong>
        </div>
        <div class="tv-hero-caption">${escapeHtml(idleCaption)}</div>
        <div class="tv-hero-sub">${escapeHtml(idleSub)}</div>
        <div class="tv-droplets" aria-hidden="true">
          <span class="tv-drop is-warn"></span>
          <span class="tv-drop is-warn"></span>
          <span class="tv-drop is-warn"></span>
        </div>
      </div>
      <div class="tv-reveal-stage">
        ${all.length ? `
          <div class="ops-recent-list">
            ${all.slice(0, 4).map(w => {
              const items = w.items || [];
              const firstItem = items[0] ? `${items[0].product}${items.length > 1 ? ` (+${items.length - 1})` : ''}` : 'Sem itens';
              const shortCode = formatShortProtocol(w.protocol || '');
              const timeStr = String(w.createdAt || '').split(',')[1]?.trim().slice(0, 5) || String(w.createdAt || '').slice(0, 10);
              return `
                <button type="button" class="ops-recent-row" data-open-withdrawal-history="${escapeHtml(w.id)}">
                  <div class="ops-recent-main">
                    <strong>${escapeHtml(w.sector || 'Setor')}</strong>
                    <span>${escapeHtml(firstItem)}</span>
                  </div>
                  <div class="ops-recent-side">
                    <span class="protocol-pill">${escapeHtml(shortCode)}</span>
                    <span class="muted">${escapeHtml(timeStr)}</span>
                  </div>
                </button>
              `;
            }).join('')}
          </div>
        ` : '<p class="section-empty">Nenhuma retirada registrada.</p>'}
      </div>
    `;
  }

  function renderWithdrawalReview() {
    const card = document.getElementById('withdrawalReviewCard');
    if (!card) return;
    const requester = document.getElementById('requester').value.trim() || '—';
    const receiver = document.getElementById('receiver').value.trim() || '—';
    const sector = document.getElementById('sector').value || '—';
    const storekeeper = document.getElementById('storekeeper').value.trim() || db.activeOperator;
    const reason = document.getElementById('reason').value || '—';
    const notes = document.getElementById('notes').value.trim();

    card.innerHTML = `
      <div class="section-subhead" style="margin-bottom:4px">
        <span>Conferência da retirada avulsa</span>
        <span class="tag done">${withdrawalItems.length} item(ns)</span>
      </div>
      <dl class="review-dl">
        <div><dt>Setor destino</dt><dd>${escapeHtml(sector)}</dd></div>
        <div><dt>Solicitante</dt><dd>${escapeHtml(requester)}</dd></div>
        <div><dt>Recebedor</dt><dd>${escapeHtml(receiver)}</dd></div>
        <div><dt>Almoxarife</dt><dd>${escapeHtml(storekeeper)}</dd></div>
        <div><dt>Motivo</dt><dd>${escapeHtml(reason)}</dd></div>
      </dl>
      <div>
        <div class="muted" style="font-weight:700;text-transform:uppercase;font-size:0.7rem;margin-bottom:4px">Materiais selecionados</div>
        <ul style="margin:0;padding-left:18px;font-size:0.83rem">
          ${withdrawalItems.map(it => `<li><b>${escapeHtml(it.product)}</b> — ${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}${it.batch ? ` · Lote ${escapeHtml(it.batch)}` : ''}${it.expiry ? ` · Val. ${escapeHtml(it.expiry)}` : ''}</li>`).join('')}
        </ul>
      </div>
      ${notes ? `<div class="muted"><b>Observações:</b> ${escapeHtml(notes)}</div>` : ''}
    `;
  }

  function renderWithdrawalCompletion() {
    const box = document.getElementById('withdrawalCompletionCard');
    if (!box) return;
    if (!lastCompletedWithdrawal) {
      box.innerHTML = renderEmptyState('Nenhuma retirada finalizada nesta sessão.', 'Conclua as etapas anteriores para gerar o registro.');
      return;
    }
    const r = lastCompletedWithdrawal;
    const shortCode = formatShortProtocol(r.protocol || '');
    const items = Array.isArray(r.items) ? r.items : [];
    const itemsCount = items.length;
    const timeLabel = String(r.createdAt || '').split(',')[1]?.trim().slice(0, 5) || r.createdAt || '';
    box.innerHTML = `
      <div class="ops-done-showcase">
        <div class="ops-done-top ops-seq-1">
          <div class="ops-done-emblem" aria-hidden="true">
            <span class="ops-done-ring"></span>
            <span class="ops-done-ring is-outer"></span>
            <svg class="ops-done-parcel" viewBox="0 0 64 64" fill="none">
              <path class="parcel-box" d="M14 25L32 15L50 25V44L32 54L14 44V25Z" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"/>
              <path class="parcel-seam" d="M14 25L32 35L50 25M32 35V54" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
              <path class="parcel-flap" d="M23 20L41 30" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>
            </svg>
            <span class="ops-done-check-badge">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round">
                <polyline class="ops-done-check-path" points="20 6 9 17 4 12"/>
              </svg>
            </span>
          </div>

          <div class="ops-done-head">
            <div class="completion-kicker-row">
              <span class="completion-kicker">Retirada cadastrada</span>
              ${shortCode ? `<span class="protocol-pill">${escapeHtml(shortCode)}</span>` : ''}
              ${timeLabel ? `<span class="ops-done-time">${escapeHtml(timeLabel)}</span>` : ''}
            </div>
            <h3 class="ops-done-title ops-seq-2">Saída entregue para ${escapeHtml(r.sector)}</h3>
            <p class="ops-done-sub ops-seq-2">${itemsCount} ${itemsCount === 1 ? 'material separado e baixado' : 'materiais separados e baixados'}</p>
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
            <span>Situação ERP</span>
            <strong class="is-warn">Aguardando lançamento</strong>
          </div>
        </div>

        <div class="ops-done-items-strip ops-seq-4">
          <div class="ops-done-items-head">Listagem da saída (${itemsCount})</div>
          <div class="ops-done-items-list">
            ${items.map((it, idx) => `
              <div class="ops-done-item-row" style="animation-delay:${580 + idx * 70}ms">
                <span class="ops-done-item-idx">${idx + 1}</span>
                <strong class="ops-done-item-name">${escapeHtml(it.product)}</strong>
                <span class="ops-done-item-tags">
                  ${it.batch ? `<span class="tag">Lote ${escapeHtml(it.batch)}</span>` : ''}
                  ${it.expiry ? `<span class="tag">Val. ${escapeHtml(it.expiry)}</span>` : ''}
                </span>
                <span class="ops-done-item-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
              </div>
            `).join('')}
          </div>
        </div>

        <div class="ops-done-actions ops-seq-5 no-print">
          <button type="button" class="primary ops-btn-wave ops-done-btn-main" data-action="print-withdrawal" data-value="${escapeHtml(r.id)}">Imprimir comprovante</button>
          <button type="button" class="secondary ops-done-btn" id="newWithdrawalAfterDoneBtn">Nova retirada</button>
          <button type="button" class="quiet ops-done-btn" data-quick-tab="history">Abrir histórico</button>
        </div>
      </div>
    `;
  }

  let withdrawalWizard;
  withdrawalWizard = initWizard({
    rootId: 'new',
    validateStep(step) {
      const msgEl = document.getElementById('formMessage');
      if (step === 1) return validateStep1();
      if (step === 2) {
        if (!withdrawalItems.length) {
          showMsg(msgEl, 'Adicione pelo menos um item antes de prosseguir para a conferência.', 'err');
          document.getElementById('product')?.focus();
          return false;
        }
        clearMsg(msgEl);
        return true;
      }
      if (step === 3 && !lastCompletedWithdrawal) {
        showMsg(msgEl, 'Finalize a retirada na Etapa 3 para gerar o protocolo e comprovante.', 'err');
        return false;
      }
      return true;
    },
    getSummaryHtml: () => {
      const requester = document.getElementById('requester').value.trim();
      const receiver = document.getElementById('receiver').value.trim();
      const sector = document.getElementById('sector').value;
      const reason = document.getElementById('reason').value;
      return `<span><strong>${escapeHtml(sector || '-')}</strong></span><span>${escapeHtml(requester)} → ${escapeHtml(receiver)}</span><span class="muted">${escapeHtml(reason)}</span>`;
    },
    onStepChange: step => {
      syncWithdrawalStepChrome(step);
      renderWithdrawalMirror(step);
      if (step === 2) document.getElementById('product')?.focus();
      if (step === 3) renderWithdrawalReview();
      if (step === 4) renderWithdrawalCompletion();
    }
  });

  const refreshWithdrawalStockHint = stockIntegration.bindProductStockHint('product', 'unit', 'withdrawalStockHint', 'quantity', 'exit');
  if (typeof attachStockPicker === 'function') attachStockPicker({ inputId: 'product' });

  function updateFefoHint() {
    const fefoEl = document.getElementById('withdrawalFefoHint');
    const prod = document.getElementById('product')?.value.trim();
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
      <button type="button" class="link-btn" id="applyWithdrawalFefoBtn">Usar lote</button>
    `;
    document.getElementById('applyWithdrawalFefoBtn')?.addEventListener('click', () => {
      document.getElementById('batch').value = suggestion.batch || '';
      if (suggestion.expiry) {
        document.getElementById('expiry').value = suggestion.expiry;
        checkExpiryHint();
      }
    });
  }

  document.getElementById('product')?.addEventListener('input', updateFefoHint);
  document.getElementById('product')?.addEventListener('change', updateFefoHint);

  function checkExpiryHint() {
    const val = document.getElementById('expiry').value;
    const hint = document.getElementById('expiryHint');
    if (!val) {
      hint.className = 'expiry-hint';
      hint.textContent = '';
      return;
    }
    const [y, m] = val.split('-').map(Number);
    const expEnd = new Date(y, m, 0);
    const now = new Date();
    const diffDays = Math.ceil((expEnd - now) / (1000 * 60 * 60 * 24));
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
  document.getElementById('expiry').addEventListener('change', checkExpiryHint);

  document.getElementById('sameAsRequester').addEventListener('click', () => {
    const req = document.getElementById('requester').value.trim();
    if (req) {
      const recEl = document.getElementById('receiver');
      recEl.value = req;
      recEl.classList.remove('is-field-invalid');
      saveWithdrawalDraft();
      renderWithdrawalMirror();
    }
  });

  ['requester', 'receiver', 'sector', 'storekeeper', 'reason', 'notes'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    const onFieldSync = () => {
      if (el.value.trim()) el.classList.remove('is-field-invalid');
      saveWithdrawalDraft();
      syncAttendanceInteractiveUi();
      renderWithdrawalMirror();
    };
    el.addEventListener('input', onFieldSync);
    el.addEventListener('change', onFieldSync);
  });

  document.getElementById('new')?.addEventListener('click', event => {
    const reasonBtn = event.target.closest?.('[data-reason-val]');
    if (reasonBtn) {
      const sel = document.getElementById('reason');
      if (sel) {
        sel.value = reasonBtn.dataset.reasonVal || '';
        saveWithdrawalDraft();
        syncAttendanceInteractiveUi();
        renderWithdrawalMirror();
      }
      return;
    }

    const editItemBtn = event.target.closest?.('[data-edit-withdrawal-item]');
    if (editItemBtn) {
      editWithdrawalItem(Number(editItemBtn.dataset.editWithdrawalItem));
      return;
    }

    const qtyDeltaBtn = event.target.closest?.('[data-item-qty-delta]');
    if (qtyDeltaBtn) {
      const [idxStr, deltaStr] = String(qtyDeltaBtn.dataset.itemQtyDelta || '').split(':');
      const idx = Number(idxStr);
      const delta = Number(deltaStr);
      const item = withdrawalItems[idx];
      if (item && Number.isFinite(delta)) {
        const nextQty = Math.round(((Number(item.quantity) || 1) + delta) * 100) / 100;
        if (nextQty <= 0) {
          removeWithdrawalItem(idx);
        } else {
          item.quantity = nextQty;
          saveWithdrawalDraft();
          renderWithdrawalItems(idx);
        }
      }
    }
  });

  document.getElementById('qtyMinusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('quantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 1;
    qEl.value = String(Math.max(1, Math.round((curr - 1) * 100) / 100));
  });

  document.getElementById('qtyPlusBtn')?.addEventListener('click', () => {
    const qEl = document.getElementById('quantity');
    if (!qEl) return;
    const curr = parseFloat(qEl.value) || 0;
    qEl.value = String(Math.round((curr + 1) * 100) / 100);
  });

  document.querySelector('#new [data-step="1"]')?.addEventListener('keydown', event => {
    if (event.ctrlKey && event.key === 'Enter') {
      event.preventDefault();
      withdrawalWizard.goTo(2);
    }
  });

  document.getElementById('withdrawalRecentBody')?.addEventListener('click', event => {
    const btn = event.target.closest?.('[data-open-withdrawal-history]');
    if (!btn) return;
    openHistoryDetail('withdrawal', btn.dataset.openWithdrawalHistory);
  });

  function animateProductDropToTray(productLabel, qtyLabel) {
    if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const fromEl = document.getElementById('addItem') || document.getElementById('product');
    const trayEl = document.getElementById('itemList');
    const mirrorBadge = document.getElementById('withdrawalMirrorBadge');
    const targetEl = mirrorBadge || trayEl;
    if (!fromEl || !targetEl || typeof document.createElement !== 'function') return;

    const r1 = fromEl.getBoundingClientRect();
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
      [trayEl, mirrorBadge].forEach(el => {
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

  function syncItemFormMode() {
    const entryBox = document.getElementById('entryBox');
    const addBtn = document.getElementById('addItem');
    const cancelBtn = document.getElementById('cancelItemEditBtn');
    const hintEl = document.getElementById('withdrawalEntryModeHint');
    const isEditing = editingItemIndex >= 0 && Boolean(withdrawalItems[editingItemIndex]);
    if (entryBox) entryBox.classList.toggle('is-editing-item', isEditing);
    if (addBtn) addBtn.textContent = isEditing ? 'Salvar alteração' : '+ Incluir na saída';
    if (cancelBtn) cancelBtn.hidden = !isEditing;
    if (hintEl) {
      hintEl.textContent = isEditing ? `Editando item #${editingItemIndex + 1}` : '';
    }
  }

  function clearItemInputs() {
    const prodEl = document.getElementById('product');
    const qtyEl = document.getElementById('quantity');
    const unitEl = document.getElementById('unit');
    const batchEl = document.getElementById('batch');
    const expEl = document.getElementById('expiry');
    if (prodEl) prodEl.value = '';
    if (qtyEl) qtyEl.value = '1';
    if (unitEl) unitEl.value = 'Unidade';
    if (batchEl) batchEl.value = '';
    if (expEl) expEl.value = '';
    checkExpiryHint();
    refreshWithdrawalStockHint();
    updateFefoHint();
  }

  function cancelWithdrawalItemEdit() {
    if (editingItemIndex < 0) return;
    editingItemIndex = -1;
    clearItemInputs();
    syncItemFormMode();
    renderWithdrawalItems();
  }

  function editWithdrawalItem(idx) {
    const item = withdrawalItems[idx];
    if (!item) return;
    editingItemIndex = idx;
    const prodEl = document.getElementById('product');
    const qtyEl = document.getElementById('quantity');
    const unitEl = document.getElementById('unit');
    const batchEl = document.getElementById('batch');
    const expEl = document.getElementById('expiry');
    if (prodEl) prodEl.value = item.product || '';
    if (qtyEl) qtyEl.value = String(item.quantity || 1);
    if (unitEl) unitEl.value = item.unit || 'Unidade';
    if (batchEl) batchEl.value = item.batch || '';
    if (expEl) expEl.value = item.expiry || '';
    checkExpiryHint();
    refreshWithdrawalStockHint();
    updateFefoHint();
    syncItemFormMode();
    renderWithdrawalItems(idx);
    prodEl?.focus();
  }

  document.getElementById('cancelItemEditBtn')?.addEventListener('click', cancelWithdrawalItemEdit);

  function renderWithdrawalItems(highlightIndex = -1) {
    const el = document.getElementById('itemList');
    const trayPill = document.getElementById('withdrawalTrayCountPill');
    if (trayPill) {
      trayPill.textContent = `${withdrawalItems.length} ${withdrawalItems.length === 1 ? 'item' : 'itens'}`;
    }
    syncItemFormMode();
    if (!el) return;
    if (!withdrawalItems.length) {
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
          <strong>Caixa de saída pronta</strong>
          <span>Preencha os campos acima e clique em <b>+ Incluir na saída</b>.</span>
        </div>
      `;
      renderWithdrawalReview();
      renderWithdrawalMirror();
      return;
    }
    el.innerHTML = withdrawalItems.map((it, i) => {
      const liveItem = stockIntegration.findStockItem(it.product, it.stockItemId);
      const codeBadge = it.code || liveItem?.code;
      return `
      <div class="ops-cart-item${i === highlightIndex ? ' is-dropping recent-change' : ''}${i === editingItemIndex ? ' is-being-edited' : ''}">
        <div class="ops-cart-ico" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg>
        </div>
        <div class="ops-cart-main">
          <strong>${codeBadge ? `<span class="stock-picker-code">#${escapeHtml(codeBadge)}</span> ` : ''}${escapeHtml(it.product)}</strong>
          <div class="item-meta">
            ${liveItem ? `<span class="tag done">Saldo atual: ${stockIntegration.fmt(liveItem.quantity)} ${escapeHtml(liveItem.unit)}</span>` : ''}
            ${it.batch ? `<span class="tag">Lote ${escapeHtml(it.batch)}</span>` : ''}
            ${it.expiry ? `<span class="tag">Val. ${escapeHtml(it.expiry)}</span>` : ''}
          </div>
        </div>
        <div class="ops-cart-actions">
          <div class="ops-mini-stepper">
            <button type="button" class="ops-mini-btn" data-item-qty-delta="${i}:-1" aria-label="Diminuir quantidade">−</button>
            <span class="ops-cart-qty">${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}</span>
            <button type="button" class="ops-mini-btn" data-item-qty-delta="${i}:1" aria-label="Aumentar quantidade">+</button>
          </div>
          <button type="button" class="secondary sm" data-edit-withdrawal-item="${i}">Editar</button>
          <button type="button" class="danger sm" data-action="remove-withdrawal-item" data-value="${i}">Remover</button>
        </div>
      </div>
    `;
    }).join('');
    renderWithdrawalReview();
    renderWithdrawalMirror();
  }

  function removeWithdrawalItem(idx) {
    if (editingItemIndex === idx) {
      editingItemIndex = -1;
      clearItemInputs();
    } else if (editingItemIndex > idx) {
      editingItemIndex -= 1;
    }
    withdrawalItems.splice(idx, 1);
    saveWithdrawalDraft();
    renderWithdrawalItems();
  }

  function addWithdrawalItem() {
    const prodEl = document.getElementById('product');
    const qtyEl = document.getElementById('quantity');
    const unitEl = document.getElementById('unit');
    const batchEl = document.getElementById('batch');
    const expEl = document.getElementById('expiry');
    const msgEl = document.getElementById('formMessage');

    const product = prodEl.value.trim();
    const quantity = parseFloat(qtyEl.value);

    if (!product) {
      showMsg(msgEl, 'Informe a descrição do produto.', 'err');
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
    const itemPayload = {
      product: finalName,
      code: matched?.code || '',
      quantity,
      unit: finalUnit,
      batch: batchEl.value.trim(),
      expiry: expEl.value,
      ...(matched ? { stockItemId: matched.id } : {})
    };

    let targetIdx;
    if (editingItemIndex >= 0 && withdrawalItems[editingItemIndex]) {
      targetIdx = editingItemIndex;
      withdrawalItems[targetIdx] = itemPayload;
      editingItemIndex = -1;
      showToast('Item atualizado na saída.');
    } else {
      const duplicateIdx = withdrawalItems.findIndex(it =>
        AlmoxCore.norm(it.product) === AlmoxCore.norm(itemPayload.product) &&
        AlmoxCore.norm(it.unit) === AlmoxCore.norm(itemPayload.unit) &&
        AlmoxCore.norm(it.batch) === AlmoxCore.norm(itemPayload.batch) &&
        String(it.expiry || '') === String(itemPayload.expiry || '')
      );
      if (duplicateIdx >= 0) {
        withdrawalItems[duplicateIdx].quantity = Math.round((Number(withdrawalItems[duplicateIdx].quantity || 0) + quantity) * 1000) / 1000;
        targetIdx = duplicateIdx;
        showToast(`Quantidade somada em ${finalName}.`);
      } else {
        withdrawalItems.push(itemPayload);
        targetIdx = withdrawalItems.length - 1;
      }
      animateProductDropToTray(finalName, `${quantity} ${finalUnit}`);
    }

    clearMsg(msgEl);
    clearItemInputs();
    syncItemFormMode();
    prodEl.focus();
    saveWithdrawalDraft();
    renderWithdrawalItems(targetIdx);
  }

  document.getElementById('addItem').addEventListener('click', addWithdrawalItem);
  document.getElementById('entryBox')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target?.tagName !== 'BUTTON') {
      e.preventDefault();
      addWithdrawalItem();
    }
  });

  function resetWithdrawalForm({ keepCompletion = false } = {}) {
    editingItemIndex = -1;
    editingWithdrawalId = null;
    withdrawalIdempotencyKey = Repository.newIdempotencyKey('sai');
    if (!keepCompletion) lastCompletedWithdrawal = null;
    document.getElementById('editBanner').classList.add('hidden');
    document.getElementById('formTitle').textContent = 'Registrar retirada avulsa';
    document.getElementById('requester').value = '';
    document.getElementById('receiver').value = '';
    document.getElementById('sector').value = '';
    document.getElementById('storekeeper').value = db.activeOperator;
    document.getElementById('reason').value = 'Urgência / Emergência assistencial';
    document.getElementById('notes').value = '';
    document.getElementById('product').value = '';
    document.getElementById('quantity').value = '1';
    document.getElementById('batch').value = '';
    document.getElementById('expiry').value = '';
    checkExpiryHint();
    refreshWithdrawalStockHint();
    updateFefoHint();
    withdrawalItems = [];
    renderWithdrawalItems();
    if (!keepCompletion) withdrawalWizard.reset();
    syncAttendanceInteractiveUi();
    renderWithdrawalMirror();
    renderWithdrawalRecentCard();
  }

  document.getElementById('clearFormBtn').addEventListener('click', () => {
    if (typeof DraftStore !== 'undefined' && DraftStore.load('withdrawal') && !confirm('Limpar os dados preenchidos e o rascunho atual?')) {
      return;
    }
    if (typeof DraftStore !== 'undefined') DraftStore.clear('withdrawal');
    document.getElementById('withdrawalDraftBanner')?.classList.add('hidden');
    resetWithdrawalForm();
    clearMsg(document.getElementById('formMessage'));
  });

  document.getElementById('cancelEditBtn').addEventListener('click', () => {
    resetWithdrawalForm();
    clearMsg(document.getElementById('formMessage'));
  });

  document.getElementById('new')?.addEventListener('click', event => {
    if (event.target.closest?.('#newWithdrawalAfterDoneBtn')) {
      resetWithdrawalForm();
      clearMsg(document.getElementById('formMessage'));
    }
  });

  function persistWithdrawal(shouldPrint) {
    const msgEl = document.getElementById('formMessage');
    const requester = document.getElementById('requester').value.trim();
    const receiver = document.getElementById('receiver').value.trim();
    const sector = document.getElementById('sector').value;
    const storekeeper = document.getElementById('storekeeper').value.trim();
    const reason = document.getElementById('reason').value;
    const notes = document.getElementById('notes').value.trim();

    const check = ValidationService.validateWithdrawalInput(
      { requester, receiver, sector, storekeeper, items: withdrawalItems },
      db,
      editingWithdrawalId
    );
    if (!check.ok) {
      showMsg(msgEl, check.errors[0], 'err');
      return;
    }

    const previousDeducted = editingWithdrawalId
      ? stockIntegration.getSourceDeductedMap('withdrawal', editingWithdrawalId)
      : null;
    if (!stockIntegration.confirmStockExitProceed(withdrawalItems, previousDeducted)) {
      return;
    }

    runWithPin('Confirme seu PIN para registrar ou atualizar esta retirada.', async (confirmedOp) => {
      const opKey = withdrawalIdempotencyKey;
      const itemsCopy = withdrawalItems.map(i => ({ ...i }));

      const txRes = await Repository.transact('withdrawal:save', (working) => {
        const recheck = ValidationService.validateWithdrawalInput(
          { requester, receiver, sector, storekeeper, items: itemsCopy },
          working,
          editingWithdrawalId
        );
        if (!recheck.ok) return { abort: true, error: recheck.errors[0] };

        const nowStr = new Date().toLocaleString('pt-BR');
        let proto;
        let targetRecord = null;

        if (editingWithdrawalId) {
          const idx = working.withdrawals.findIndex(w => w.id === editingWithdrawalId);
          if (idx === -1) return { abort: true, error: 'Registro original não encontrado para edição.' };
          proto = working.withdrawals[idx].protocol;
          stockIntegration.reverseStockSourceMovements({
            sourceType: 'withdrawal',
            sourceId: editingWithdrawalId,
            sourceProtocol: proto,
            reason: `Estorno por edição de ${proto}`,
            operator: confirmedOp
          });
          working.withdrawals[idx] = {
            ...working.withdrawals[idx],
            requester,
            receiver,
            sector,
            storekeeper,
            reason,
            notes,
            items: itemsCopy,
            updatedAt: nowStr,
            updatedBy: confirmedOp
          };
          targetRecord = working.withdrawals[idx];
          addAudit('Edição de retirada', `Protocolo ${proto} atualizado por ${confirmedOp}`, confirmedOp);
        } else {
          proto = nextProtocol('SAI', working.withdrawals);
          targetRecord = {
            id: CryptoService.randomId('w'),
            protocol: proto,
            createdAt: nowStr,
            createdBy: confirmedOp,
            requester,
            receiver,
            sector,
            storekeeper,
            reason,
            notes,
            items: itemsCopy,
            status: 'pending',
            erpReq: ''
          };
          working.withdrawals.unshift(targetRecord);
          addAudit('Nova retirada', `Protocolo ${proto} criado para ${sector} (${itemsCopy.length} item/itens)`, confirmedOp);
        }

        stockIntegration.applyStockSourceMovements({
          items: targetRecord.items,
          type: 'exit',
          sourceType: 'withdrawal',
          sourceId: targetRecord.id,
          sourceProtocol: proto,
          reason: `Retirada avulsa ${proto} — ${sector}`,
          operator: confirmedOp,
          skipInsufficient: true
        });

        return { proto, targetRecord: { ...targetRecord } };
      }, { idempotencyKey: opKey, requiredPermission: 'withdrawal:write', actorOverride: confirmedOp });

      if (!txRes.ok) {
        showMsg(msgEl, txRes.error, 'err');
        return;
      }

      const { proto, targetRecord } = txRes.result;
      if (typeof DraftStore !== 'undefined') DraftStore.clear('withdrawal');
      document.getElementById('withdrawalDraftBanner')?.classList.add('hidden');
      refreshCatalogs();
      lastCompletedWithdrawal = targetRecord ? { ...targetRecord } : null;
      resetWithdrawalForm({ keepCompletion: true });
      clearMsg(msgEl);
      withdrawalWizard.goTo(4, { skipValidation: true });
      renderWithdrawalMirror();
      renderWithdrawalRecentCard();
      showToast(`Retirada para ${sector} registrada (${formatShortProtocol(proto)}).`);
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      saveVoucherPdf(targetRecord, 'withdrawal', 'withdrawal');
      if (shouldPrint) {
        triggerVoucherPrint(targetRecord, 'withdrawal', 'withdrawal');
      }
    }, null, { requiredPermission: 'withdrawal:write' });
  }

  document.getElementById('save').addEventListener('click', () => persistWithdrawal(false));
  document.getElementById('saveAndPrint').addEventListener('click', () => persistWithdrawal(true));

  function syncHistorySectorOptions() {
    const select = document.getElementById('filterSector');
    if (!select) return;
    const current = select.value;
    const baseOptions = [...select.options]
      .filter(opt => opt.dataset.dynamic !== '1')
      .map(opt => ({ value: opt.value, label: opt.textContent }));
    const existingValues = new Set(baseOptions.map(o => o.value));
    const extras = new Set();
    [...(db.loansOut || []), ...(db.loansIn || []), ...(db.withdrawals || [])].forEach(r => {
      if (r.sector && !existingValues.has(r.sector)) extras.add(r.sector);
    });
    select.innerHTML = baseOptions.map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.label)}</option>`).join('') +
      [...extras].sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map(v => `<option value="${escapeHtml(v)}" data-dynamic="1">${escapeHtml(v)}</option>`).join('');
    if ([...select.options].some(o => o.value === current)) select.value = current;
  }

  function buildHistoryEntryMeta(kind, rec) {
    if (kind === 'withdrawal') {
      const items = rec.items || [];
      return {
        typeLabel: 'Retirada avulsa',
        typeCls: '',
        sector: rec.sector || '-',
        responsible: rec.requester || rec.storekeeper || '-',
        summary: items[0] ? `${items[0].product}${items.length > 1 ? ` (+${items.length - 1})` : ''}` : 'Sem itens',
        statusHtml: `<span class="tag ${rec.status === 'done' ? 'done' : 'pending'}">${rec.status === 'done' ? 'Lançado no sistema' : 'Pendente lançamento'}</span>`,
        actions: [
          { label: rec.status === 'done' ? 'Marcar pendente' : 'Marcar lançado', action: 'toggle-withdrawal-status', value: rec.id },
          { label: 'Informar Req. ERP', action: 'set-erp-req', value: rec.id },
          { label: 'Editar retirada', action: 'edit-withdrawal', value: rec.id },
          { label: 'Imprimir comprovante', action: 'print-withdrawal', value: rec.id },
          { label: 'Excluir', action: 'delete-withdrawal', value: rec.id, danger: true }
        ]
      };
    }
    if (kind === 'loan_out') {
      const items = rec.items || [];
      const statusHtml = typeof getLoanStatusTag === 'function'
        ? getLoanStatusTag(rec)
        : `<span class="tag ${rec.status === 'returned' ? 'loan-returned' : 'loan-open'}">${rec.status === 'returned' ? 'Concluído' : 'Aguardando devolução'}</span>`;
      const actions = [];
      if (rec.status === 'open') {
        actions.push({ label: 'Registrar devolução', action: 'open-loan-return', value: rec.id });
        actions.push({ label: 'Dar baixa total', action: 'settle-loan-out', value: rec.id });
        actions.push({ label: 'Editar saída', action: 'edit-loan-out', value: rec.id });
      }
      actions.push({ label: 'Imprimir comprovante', action: 'print-loan-out', value: rec.id });
      actions.push({ label: 'Excluir', action: 'delete-loan-out', value: rec.id, danger: true });
      return {
        typeLabel: 'Empréstimo saída',
        typeCls: 'loan-out-tag',
        sector: rec.sector || '-',
        responsible: rec.requester || rec.storekeeper || '-',
        summary: items[0] ? `${items[0].product}${items.length > 1 ? ` (+${items.length - 1})` : ''}` : 'Sem itens',
        statusHtml,
        actions
      };
    }
    if (kind === 'loan_in') {
      const items = rec.items || [];
      return {
        typeLabel: 'Entrada empréstimo',
        typeCls: 'loan-in-tag',
        sector: rec.sector || '-',
        responsible: rec.receiver || rec.origin || '-',
        summary: items[0] ? `${items[0].product}${items.length > 1 ? ` (+${items.length - 1})` : ''}` : 'Sem itens',
        statusHtml: `<span class="tag done">Recebido</span>`,
        actions: [
          { label: 'Imprimir comprovante', action: 'print-loan-in', value: rec.id },
          { label: 'Excluir', action: 'delete-loan-in', value: rec.id, danger: true }
        ]
      };
    }
    return {
      typeLabel: 'Estoque',
      typeCls: '',
      sector: rec.sourceProtocol || 'Manual',
      responsible: rec.operator || '-',
      summary: `${rec.itemName} (${rec.type === 'entry' ? '+' : '−'}${stockIntegration.fmt(rec.quantity)} ${rec.unit})`,
      statusHtml: `<span class="tag ${rec.type === 'entry' ? 'done' : 'pending'}">${rec.type === 'entry' ? 'Entrada' : 'Saída'}</span>`,
      actions: []
    };
  }

  function buildTimelineForRecord(kind, rec) {
    if (kind === 'loan_out' && typeof AlmoxCore !== 'undefined') {
      return AlmoxCore.getLoanTimelineEvents(rec);
    }
    const protoDisplay = rec.protocol ? formatShortProtocol(rec.protocol) : 'EST';
    const events = [{
      ts: parseBrOrIsoDate(rec.createdAt || rec.date),
      time: rec.createdAt || rec.date || '-',
      title: `Registro criado (${protoDisplay})`,
      detail: `Operador: ${rec.createdBy || rec.operator || rec.storekeeper || rec.receiver || '-'}`,
      tone: 'info'
    }];
    if (rec.updatedAt) {
      events.push({
        ts: parseBrOrIsoDate(rec.updatedAt),
        time: rec.updatedAt,
        title: 'Registro editado',
        detail: `Alterado por ${rec.updatedBy || '-'}`,
        tone: ''
      });
    }
    if (kind === 'withdrawal' && rec.status === 'done') {
      events.push({
        ts: Date.now(),
        time: 'ERP',
        title: 'Lançado no sistema ERP',
        detail: rec.erpReq ? `Requisição vinculada: ${rec.erpReq}` : 'Confirmado pelo operador',
        tone: ''
      });
    }
    return events;
  }

  function openHistoryDetail(kind, id) {
    const colMap = {
      withdrawal: db.withdrawals,
      loan_out: db.loansOut,
      loan_in: db.loansIn,
      stock: db.stockMovements
    };
    const rec = (colMap[kind] || []).find(x => x.id === id);
    if (!rec) return;
    const meta = buildHistoryEntryMeta(kind, rec);
    const timelineEvents = buildTimelineForRecord(kind, rec);
    const relatedAudits = typeof AlmoxCore !== 'undefined' && rec.protocol
      ? AlmoxCore.getRelatedAuditEntries(rec.protocol, 6)
      : [];

    let bodyHtml = '';
    if (kind === 'stock') {
      bodyHtml = `
        <dl class="drawer-dl">
          <div><dt>Material</dt><dd>${escapeHtml(rec.itemName)}</dd></div>
          <div><dt>Operação</dt><dd>${rec.type === 'entry' ? 'Entrada (+)' : 'Saída (−)'} ${stockIntegration.fmt(rec.quantity)} ${escapeHtml(rec.unit)}</dd></div>
          <div><dt>Saldo anterior</dt><dd>${rec.balanceBefore !== undefined ? `${stockIntegration.fmt(rec.balanceBefore)} ${escapeHtml(rec.unit)}` : '-'}</dd></div>
          <div><dt>Saldo resultante</dt><dd>${rec.balanceAfter !== undefined ? `${stockIntegration.fmt(rec.balanceAfter)} ${escapeHtml(rec.unit)}` : '-'}</dd></div>
          <div><dt>Operador</dt><dd>${escapeHtml(rec.operator || '-')}</dd></div>
          <div><dt>Vínculo</dt><dd>${escapeHtml(rec.sourceProtocol ? formatShortProtocol(rec.sourceProtocol) : 'Movimento manual')}</dd></div>
        </dl>
        ${rec.reason ? `<div class="review-card"><div class="muted" style="font-weight:700">Motivo / Documento</div><div>${escapeHtml(rec.reason)}</div></div>` : ''}
      `;
    } else {
      const life = kind === 'loan_out' && typeof AlmoxCore !== 'undefined' ? AlmoxCore.getLoanLifecycleState(rec) : null;
      const dlRows = kind === 'loan_in'
        ? `
          <div><dt>Empresa / Unidade</dt><dd>${escapeHtml(rec.sector || '-')}</dd></div>
          <div><dt>Origem</dt><dd>${escapeHtml(rec.origin || '-')}</dd></div>
          <div><dt>Recebido por</dt><dd>${escapeHtml(rec.receiver || '-')}</dd></div>
          <div><dt>Protocolo ref.</dt><dd>${escapeHtml(rec.refProtocol ? formatShortProtocol(rec.refProtocol) : 'Avulso')}</dd></div>
        `
        : `
          <div><dt>${kind === 'loan_out' ? 'Empresa / Unidade' : 'Setor'}</dt><dd>${escapeHtml(rec.sector || '-')}</dd></div>
          <div><dt>Solicitante</dt><dd>${escapeHtml(rec.requester || '-')}</dd></div>
          <div><dt>Recebedor</dt><dd>${escapeHtml(rec.receiver || '-')}</dd></div>
          <div><dt>Almoxarife</dt><dd>${escapeHtml(rec.storekeeper || '-')}</dd></div>
          <div><dt>Motivo / Finalidade</dt><dd>${escapeHtml(rec.reason || '-')}</dd></div>
          ${kind === 'withdrawal' ? `<div><dt>Req. ERP</dt><dd>${escapeHtml(rec.erpReq || 'Pendente')}</dd></div>` : `<div><dt>Devolução</dt><dd>${escapeHtml(rec.returnedAt || (rec.expectedReturn ? `Prev. ${rec.expectedReturn}` : 'Em aberto'))}</dd></div>`}
        `;

      const itemsListHtml = life
        ? life.pending.map(it => {
          const live = stockIntegration.findStockItem(it.product, it.stockItemId);
          const codeTxt = it.code || live?.code ? `#${escapeHtml(it.code || live.code)} · ` : '';
          return `<li>${codeTxt}<b>${escapeHtml(it.product)}</b> — Emprestado: ${stockIntegration.fmt(it.lentQty)} ${escapeHtml(it.unit)} · Devolvido: ${stockIntegration.fmt(it.returnedQty)} · <b>Pendente: ${stockIntegration.fmt(it.pendingQty)}</b>${live ? ` <span class="tag">Estoque atual: ${stockIntegration.fmt(live.quantity)} ${escapeHtml(live.unit)}</span>` : ''}${it.stockDeducted === false ? ' <span class="tag pending">Sem baixa de saldo</span>' : ''}</li>`;
        }).join('')
        : (rec.items || []).map(it => {
          const live = stockIntegration.findStockItem(it.product, it.stockItemId);
          const codeTxt = it.code || live?.code ? `#${escapeHtml(it.code || live.code)} · ` : '';
          return `<li>${codeTxt}<b>${escapeHtml(it.product)}</b> — ${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}${it.batch ? ` · Lote/Pat. ${escapeHtml(it.batch)}` : ''}${it.expiry ? ` · Val. ${escapeHtml(it.expiry)}` : ''}${it.condition ? ` · ${escapeHtml(it.condition)}` : ''}${live ? ` <span class="tag">Estoque atual: ${stockIntegration.fmt(live.quantity)} ${escapeHtml(live.unit)}</span>` : ''}${it.stockDeducted === false ? ' <span class="tag pending">Sem baixa de saldo</span>' : ''}</li>`;
        }).join('');

      bodyHtml = `
        ${life ? `
          <div class="review-card" style="padding:10px 12px">
            <div style="display:flex;justify-content:space-between;align-items:center;font-size:0.8rem">
              <b>Ciclo do empréstimo: ${escapeHtml(life.label)}</b>
              <span>${life.progressPct}% devolvido</span>
            </div>
            <div class="lifecycle-bar"><div class="lifecycle-fill" style="width:${life.progressPct}%"></div></div>
          </div>
        ` : ''}
        <dl class="drawer-dl">${dlRows}</dl>
        <div class="review-card">
          <div class="section-subhead" style="margin-bottom:4px">Materiais (${(rec.items || []).length})</div>
          <ul style="margin:0;padding-left:18px;font-size:0.84rem">${itemsListHtml}</ul>
        </div>
        ${rec.notes ? `<div class="review-card"><div class="muted" style="font-weight:700">Observações</div><div>${escapeHtml(rec.notes)}</div></div>` : ''}
      `;
    }

    bodyHtml += `
      <div class="review-card">
        <div class="section-subhead" style="margin-bottom:4px">Linha do tempo real</div>
        ${renderActivityTimeline(timelineEvents, 'Sem eventos detalhados.')}
      </div>
      ${relatedAudits.length ? `
        <div class="audit-box">
          <div style="font-weight:700;margin-bottom:4px">Auditoria vinculada</div>
          ${relatedAudits.map(a => `<div>• ${escapeHtml(a.ts)} · <b>${escapeHtml(a.operator)}</b> — ${escapeHtml(a.action)}</div>`).join('')}
        </div>
      ` : ''}
    `;

    const actionsHtml = meta.actions.map(act => `
      <button type="button" class="${act.danger ? 'danger' : 'secondary'} sm" data-drawer-action="${escapeHtml(act.action)}" data-value="${escapeHtml(act.value)}">${escapeHtml(act.label)}</button>
    `).join('');

    openDrawer({
      title: formatShortProtocol(rec.protocol || '') || meta.typeLabel,
      subtitleHtml: `<span class="tag ${meta.typeCls}">${escapeHtml(meta.typeLabel)}</span> ${meta.statusHtml} <span>${escapeHtml(rec.createdAt || rec.date || '')}</span>`,
      bodyHtml,
      actionsHtml
    });
  }

  function getHistoryActiveChipKey() {
    const t = document.getElementById('filterType')?.value || '';
    const p = document.getElementById('filterPeriod')?.value || '';
    const st = document.getElementById('filterStatus')?.value || '';
    const sec = document.getElementById('filterSector')?.value || '';
    if (!t && !p && !st && !sec) return 'all';
    if (!t && p === 'today' && !st && !sec) return 'today';
    if (t === 'withdrawal' && st === 'pending' && !p && !sec) return 'pending_erp';
    if (t === 'loan_out' && st === 'open' && !p && !sec) return 'open_loans';
    if (t === 'stock' && !p && !st && !sec) return 'stock';
    return '';
  }

  function renderHistoryKpiStrip(activeChip) {
    const opStockMoves = (db.stockMovements || []).filter(m => AlmoxCore.isOperationalStockMovement(m));
    const allCount = (db.withdrawals?.length || 0) + (db.loansOut?.length || 0) + (db.loansIn?.length || 0) + opStockMoves.length;
    const todayCount =
      (db.withdrawals || []).filter(r => matchesDatePeriod(parseBrOrIsoDate(r.createdAt), 'today')).length +
      (db.loansOut || []).filter(r => matchesDatePeriod(parseBrOrIsoDate(r.createdAt), 'today')).length +
      (db.loansIn || []).filter(r => matchesDatePeriod(parseBrOrIsoDate(r.createdAt), 'today')).length +
      opStockMoves.filter(r => matchesDatePeriod(parseBrOrIsoDate(r.createdAt || r.date), 'today')).length;
    const pendingErp = (db.withdrawals || []).filter(r => r.status === 'pending').length;
    const openLoans = (db.loansOut || []).filter(r => r.status === 'open').length;

    const pillEl = document.getElementById('historyHeroStatusPill');
    if (pillEl) {
      pillEl.textContent = allCount
        ? `${allCount} ${allCount === 1 ? 'movimentação' : 'movimentações'}${pendingErp ? ` · ${pendingErp} pendente(s) ERP` : ' · ERP em dia'}`
        : 'Retiradas, empréstimos e estoque unificados';
    }

    const kpiEl = document.getElementById('historyKpiStrip');
    if (!kpiEl) return;
    const tile = (label, value, chip, tone = '') => `
      <button type="button" class="ops-kpi-card is-clickable${activeChip === chip ? ' is-active' : ''}${tone ? ` is-${tone}` : ''}" data-history-chip="${escapeHtml(chip)}">
        <span class="ops-kpi-label">${escapeHtml(label)}</span>
        <strong class="ops-kpi-val">${escapeHtml(value)}</strong>
      </button>
    `;
    kpiEl.innerHTML = [
      tile('Total de registros', allCount, 'all'),
      tile('Movimentações hoje', todayCount, 'today', todayCount ? 'ok' : ''),
      tile('Pendentes ERP', pendingErp, 'pending_erp', pendingErp ? 'warn' : 'ok'),
      tile('Empréstimos em aberto', openLoans, 'open_loans', openLoans ? 'warn' : 'ok')
    ].join('');
  }

  function syncHistoryControlsUi() {
    const container = document.getElementById('historyRecords');
    if (container) container.dataset.density = historyDensity;
    document.querySelectorAll('#historyDensitySwitch [data-density-mode]').forEach(btn => {
      const active = btn.dataset.densityMode === historyDensity;
      btn.classList.toggle('is-active', active);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });

    const activeChip = getHistoryActiveChipKey();
    renderHistoryKpiStrip(activeChip);
    document.querySelectorAll('#history [data-history-chip]').forEach(el => {
      el.classList.toggle('is-active', el.dataset.historyChip === activeChip);
    });

    const hasFilters = Boolean(
      (document.getElementById('search')?.value || '').trim() ||
      (document.getElementById('filterType')?.value || '') ||
      (document.getElementById('filterSector')?.value || '') ||
      (document.getElementById('filterPeriod')?.value || '') ||
      (document.getElementById('filterStatus')?.value || '')
    );
    const clearBtn = document.getElementById('historyClearFiltersBtn');
    if (clearBtn) clearBtn.hidden = !hasFilters;
  }

  function renderHistoryCenteredEmpty(title, subtitle, hasAny) {
    const actionHtml = hasAny
      ? '<button type="button" class="secondary sm" id="historyEmptyClearBtn">Limpar filtros</button>'
      : '<button type="button" class="primary sm ops-btn-wave" data-history-go-new="new">Registrar primeira retirada</button>';
    return `
      <div class="ops-table-empty-center">
        <div class="ops-table-empty-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
        </div>
        <strong>${escapeHtml(title)}</strong>
        ${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}
        <div class="ops-table-empty-actions">${actionHtml}</div>
      </div>
    `;
  }

  function renderHistory(highlightId) {
    syncAttendanceInteractiveUi();
    renderWithdrawalRecentCard();
    syncHistorySectorOptions();
    syncHistoryControlsUi();
    const container = document.getElementById('historyRecords');
    if (!container) return;
    const q = (document.getElementById('search')?.value || '').toLowerCase().trim();
    const typeFilter = document.getElementById('filterType')?.value || '';
    const secFilter = document.getElementById('filterSector')?.value || '';
    const periodFilter = document.getElementById('filterPeriod')?.value || '';
    const stFilter = document.getElementById('filterStatus')?.value || '';

    const entries = [];
    if (!typeFilter || typeFilter === 'withdrawal') {
      (db.withdrawals || []).forEach(r => entries.push({ kind: 'withdrawal', ts: parseBrOrIsoDate(r.createdAt), rec: r }));
    }
    if (!typeFilter || typeFilter === 'loan_out') {
      (db.loansOut || []).forEach(r => entries.push({ kind: 'loan_out', ts: parseBrOrIsoDate(r.createdAt), rec: r }));
    }
    if (!typeFilter || typeFilter === 'loan_in') {
      (db.loansIn || []).forEach(r => entries.push({ kind: 'loan_in', ts: parseBrOrIsoDate(r.createdAt), rec: r }));
    }
    if (!typeFilter || typeFilter === 'stock') {
      (db.stockMovements || []).forEach(r => {
        if (!typeFilter && !AlmoxCore.isOperationalStockMovement(r)) return;
        entries.push({ kind: 'stock', ts: parseBrOrIsoDate(r.createdAt || r.date), rec: r });
      });
    }

    const filtered = entries.filter(({ kind, ts, rec }) => {
      if (periodFilter && !matchesDatePeriod(ts, periodFilter)) return false;
      if (secFilter) {
        if (kind === 'stock') return false;
        if (rec.sector !== secFilter && rec.origin !== secFilter) return false;
      }
      if (stFilter) {
        if (kind === 'withdrawal' && rec.status !== stFilter) return false;
        if (kind === 'loan_out' && rec.status !== stFilter) return false;
        if (kind === 'loan_in' || kind === 'stock') return false;
      }
      if (!q) return true;
      const shortProto = rec.protocol ? formatShortProtocol(rec.protocol) : '';
      const shortRef = rec.refProtocol ? formatShortProtocol(rec.refProtocol) : '';
      const shortSrc = rec.sourceProtocol ? formatShortProtocol(rec.sourceProtocol) : '';
      const stockLinked = kind === 'stock' ? stockIntegration.findStockItem(rec.itemName, rec.itemId) : null;
      const hay = kind === 'stock'
        ? [rec.protocol, shortProto, rec.sourceProtocol, shortSrc, rec.itemName, stockLinked?.code, rec.reason, rec.operator, rec.type === 'entry' ? 'entrada' : 'saída'].join(' ')
        : [
            rec.protocol, shortProto, rec.refProtocol, shortRef, rec.requester, rec.receiver, rec.origin,
            rec.sector, rec.storekeeper, rec.reason, rec.notes, rec.erpReq,
            ...(rec.items || []).map(i => {
              const linked = stockIntegration.findStockItem(i.product, i.stockItemId);
              return `${i.code || linked?.code || ''} ${i.product} ${i.batch || ''}`;
            })
          ].join(' ');
      return hay.toLowerCase().includes(q);
    });

    filtered.sort((a, b) => {
      const mul = historySort.dir === 'asc' ? 1 : -1;
      if (historySort.key === 'protocol') {
        return mul * String(a.rec.protocol || '').localeCompare(String(b.rec.protocol || ''), 'pt-BR');
      }
      if (historySort.key === 'kind') {
        return mul * String(a.kind).localeCompare(String(b.kind), 'pt-BR');
      }
      if (historySort.key === 'sector') {
        return mul * String(a.rec.sector || a.rec.sourceProtocol || '').localeCompare(String(b.rec.sector || b.rec.sourceProtocol || ''), 'pt-BR');
      }
      return mul * (a.ts - b.ts);
    });

    const countPill = document.getElementById('historyTableCountPill');
    if (countPill) countPill.textContent = `${filtered.length} ${filtered.length === 1 ? 'registro' : 'registros'}`;

    if (!filtered.length) {
      const hasAny = (db.withdrawals?.length || 0) + (db.loansOut?.length || 0) + (db.loansIn?.length || 0) + (db.stockMovements?.length || 0) > 0;
      container.innerHTML = renderHistoryCenteredEmpty(
        hasAny ? 'Nenhum resultado para estes filtros.' : 'Nenhuma movimentação registrada.',
        hasAny ? 'Ajuste a pesquisa ou limpe os filtros selecionados.' : 'As retiradas, empréstimos e ajustes de estoque aparecerão aqui.',
        hasAny
      );
      return;
    }

    const page = historyPager.slicePage(filtered);
    const arrow = key => historySort.key === key ? (historySort.dir === 'asc' ? ' ▲' : ' ▼') : '';

    container.innerHTML = `
      <div class="data-grid-scroll">
        <table class="data-grid" aria-label="Tabela de histórico de movimentações">
          <thead>
            <tr>
              <th><button type="button" class="grid-sort-btn" data-history-sort="protocol">Protocolo${arrow('protocol')}</button></th>
              <th><button type="button" class="grid-sort-btn" data-history-sort="kind">Tipo${arrow('kind')}</button></th>
              <th><button type="button" class="grid-sort-btn" data-history-sort="sector">Setor / Responsável${arrow('sector')}</button></th>
              <th>Materiais / Resumo</th>
              <th><button type="button" class="grid-sort-btn" data-history-sort="ts">Data/Hora${arrow('ts')}</button></th>
              <th>Situação</th>
              <th class="grid-actions-cell no-print">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${page.visible.map(({ kind, rec }) => {
              const meta = buildHistoryEntryMeta(kind, rec);
              const dateLabel = rec.createdAt || rec.date || '-';
              return `
                <tr class="${rec.id === highlightId ? 'recent-change' : ''}" data-history-open="${escapeHtml(kind)}:${escapeHtml(rec.id)}">
                  <td><span class="protocol-pill">${escapeHtml(formatShortProtocol(rec.protocol || 'EST'))}</span></td>
                  <td><span class="tag ${meta.typeCls}">${escapeHtml(meta.typeLabel)}</span></td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(meta.sector)}</div>
                    <div class="grid-cell-sub">${escapeHtml(meta.responsible)}</div>
                  </td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(meta.summary)}</div>
                    ${rec.erpReq ? `<div class="grid-cell-sub">Req. ${escapeHtml(rec.erpReq)}</div>` : ''}
                  </td>
                  <td class="muted grid-date-cell">${escapeHtml(dateLabel)}</td>
                  <td>${meta.statusHtml}</td>
                  <td class="grid-actions-cell no-print">
                    <div class="row-menu-wrap">
                      <button type="button" class="secondary sm" data-history-open-btn="${escapeHtml(kind)}:${escapeHtml(rec.id)}">Detalhes</button>
                      ${meta.actions.length ? `<button type="button" class="quiet sm" data-row-menu-btn="${escapeHtml(kind)}:${escapeHtml(rec.id)}" aria-label="Mais ações para ${escapeHtml(rec.protocol || '')}">⋮</button>` : ''}
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${historyPager.pageFooterHtml(page, 'movimentações')}
    `;
  }

  document.getElementById('historyRecords')?.addEventListener('click', event => {
    const sortBtn = event.target.closest?.('[data-history-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.historySort;
      historySort = { key, dir: historySort.key === key && historySort.dir === 'desc' ? 'asc' : 'desc' };
      historyPager.reset();
      renderHistory();
      return;
    }

    const menuBtn = event.target.closest?.('[data-row-menu-btn]');
    if (menuBtn) {
      event.stopPropagation();
      const [kind, id] = menuBtn.dataset.rowMenuBtn.split(':');
      const colMap = { withdrawal: db.withdrawals, loan_out: db.loansOut, loan_in: db.loansIn, stock: db.stockMovements };
      const rec = (colMap[kind] || []).find(x => x.id === id);
      if (rec) openRowMenu(menuBtn, buildHistoryEntryMeta(kind, rec).actions);
      return;
    }

    const detailBtn = event.target.closest?.('[data-history-open-btn], tr[data-history-open]');
    if (detailBtn) {
      const ref = detailBtn.dataset.historyOpenBtn || detailBtn.dataset.historyOpen;
      const [kind, id] = String(ref || '').split(':');
      if (kind && id) openHistoryDetail(kind, id);
    }
  });

  async function toggleWithdrawalStatus(id) {
    await syncBeforeAction();
    const res = await Repository.transact('withdrawal:status', (working) => {
      const r = working.withdrawals.find(x => x.id === id);
      if (!r) return { abort: true, error: 'Retirada não encontrada.' };
      r.status = r.status === 'done' ? 'pending' : 'done';
      addAudit('Status de retirada', `${r.protocol} marcado como ${r.status === 'done' ? 'lançado' : 'pendente'}`);
      return { protocol: r.protocol, status: r.status };
    }, { requiredPermission: 'withdrawal:status' });

    if (!res.ok) {
      showToast(res.error, 'warn');
      return;
    }
    renderHistory(id);
    renderReports();
    if (typeof renderOverview === 'function') renderOverview();
    if (typeof renderHandover === 'function') renderHandover();
    showToast(`${res.result.protocol} marcado como ${res.result.status === 'done' ? 'lançado' : 'pendente'}.`);
  }

  let activeErpReqRecordId = null;

  function closeErpReqModal() {
    document.getElementById('erpReqModalBackdrop')?.classList.add('hidden');
    activeErpReqRecordId = null;
  }

  async function saveErpReqValue(id, reqValue) {
    const res = await Repository.transact('withdrawal:erp', (working) => {
      const r = working.withdrawals.find(x => x.id === id);
      if (!r) return { abort: true, error: 'Retirada não encontrada.' };
      r.erpReq = String(reqValue || '').trim();
      if (r.erpReq) r.status = 'done';
      addAudit('Requisição ERP', `${r.protocol} vinculado à req. ${r.erpReq || '(vazio)'}`);
      return { protocol: r.protocol };
    }, { requiredPermission: 'withdrawal:status' });

    if (!res.ok) {
      showToast(res.error, 'warn');
      return false;
    }
    renderHistory(id);
    renderReports();
    if (typeof renderOverview === 'function') renderOverview();
    if (typeof renderHandover === 'function') renderHandover();
    showToast(`${res.result.protocol} atualizado.`);
    return true;
  }

  async function setErpReq(id) {
    await syncBeforeAction();
    const current = db.withdrawals.find(x => x.id === id);
    if (!current) return;
    try {
      AuthService.assertAuthorized('withdrawal:status');
    } catch (err) {
      showToast(err.message, 'warn');
      return;
    }
    const modal = document.getElementById('erpReqModalBackdrop');
    const input = document.getElementById('erpReqModalInput');
    const meta = document.getElementById('erpReqModalMeta');
    if (!modal || !input) {
      const req = prompt('Informe o número da requisição / lançamento no sistema:', current.erpReq || '');
      if (req === null) return;
      await saveErpReqValue(id, req);
      return;
    }
    activeErpReqRecordId = id;
    if (meta) {
      meta.innerHTML = `<strong>${escapeHtml(formatShortProtocol(current.protocol))}</strong> · ${escapeHtml(current.sector || '-')} · ${escapeHtml((current.items || []).length)} item(ns)`;
    }
    input.value = current.erpReq || '';
    modal.classList.remove('hidden');
    setTimeout(() => { input.focus(); input.select?.(); }, 40);
  }

  document.getElementById('erpReqModalCancelBtn')?.addEventListener('click', closeErpReqModal);
  document.getElementById('erpReqModalBackdrop')?.addEventListener('click', event => {
    if (event.target.id === 'erpReqModalBackdrop') closeErpReqModal();
  });
  document.getElementById('erpReqModalConfirmBtn')?.addEventListener('click', async () => {
    if (!activeErpReqRecordId) return;
    const val = document.getElementById('erpReqModalInput')?.value || '';
    const targetId = activeErpReqRecordId;
    const ok = await saveErpReqValue(targetId, val);
    if (ok) closeErpReqModal();
  });
  document.getElementById('erpReqModalInput')?.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      document.getElementById('erpReqModalConfirmBtn')?.click();
    } else if (event.key === 'Escape') {
      closeErpReqModal();
    }
  });

  async function editWithdrawal(id) {
    await syncBeforeAction();
    const r = db.withdrawals.find(x => x.id === id);
    if (!r) return;
    closeDrawer();
    editingWithdrawalId = r.id;
    withdrawalIdempotencyKey = Repository.newIdempotencyKey('sai_edit');
    lastCompletedWithdrawal = null;
    document.getElementById('withdrawalDraftBanner')?.classList.add('hidden');
    document.getElementById('editBanner').classList.remove('hidden');
    document.getElementById('editBannerText').textContent = `Editando retirada ${formatShortProtocol(r.protocol)}`;
    document.getElementById('formTitle').textContent = `Editar retirada · ${formatShortProtocol(r.protocol)}`;
    document.getElementById('requester').value = r.requester;
    document.getElementById('receiver').value = r.receiver;
    document.getElementById('sector').value = r.sector;
    document.getElementById('storekeeper').value = r.storekeeper;
    document.getElementById('reason').value = r.reason;
    document.getElementById('notes').value = r.notes || '';
    withdrawalItems = (r.items || []).map(i => ({ ...i }));
    checkExpiryHint();
    refreshWithdrawalStockHint();
    syncAttendanceInteractiveUi();
    renderWithdrawalItems();
    withdrawalWizard.goTo(2, { skipValidation: true });
    activateTab('new');
  }

  function deleteWithdrawal(id) {
    runWithPin('Autorização de Supervisor para excluir esta retirada.', async (confirmedOp) => {
      const res = await Repository.transact('withdrawal:delete', (working) => {
        const idx = working.withdrawals.findIndex(x => x.id === id);
        if (idx === -1) return { abort: true, error: 'Retirada não encontrada.' };
        const proto = working.withdrawals[idx].protocol;
        stockIntegration.reverseStockSourceMovements({
          sourceType: 'withdrawal',
          sourceId: id,
          sourceProtocol: proto,
          reason: `Estorno por exclusão de ${proto}`,
          operator: confirmedOp
        });
        working.withdrawals.splice(idx, 1);
        working.deletedRecords.push({ collection: 'withdrawals', id, protocol: proto, deletedAt: Date.now() });
        addAudit('Exclusão de retirada', `Protocolo ${proto} removido por ${confirmedOp}`, confirmedOp);
        return { proto };
      }, { requiredPermission: 'record:delete', actorOverride: confirmedOp });

      if (!res.ok) {
        showToast(res.error, 'warn');
        return;
      }

      closeDrawer();
      renderHistory();
      renderStock();
      renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      if (typeof renderHandover === 'function') renderHandover();
      showToast(`Retirada ${res.result.proto} excluída.`, 'warn');
    }, null, { requiredPermission: 'record:delete' });
  }

  const debouncedHistorySearch = debounce(() => {
    historyPager.reset();
    renderHistory();
  }, 220);

  ['search', 'filterType', 'filterSector', 'filterPeriod', 'filterStatus'].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    if (el.tagName === 'INPUT') {
      el.addEventListener('input', debouncedHistorySearch);
    } else {
      el.addEventListener('change', () => {
        historyPager.reset();
        renderHistory();
      });
    }
  });

  document.getElementById('historyDensitySwitch')?.addEventListener('click', event => {
    const btn = event.target.closest?.('[data-density-mode]');
    if (!btn) return;
    historyDensity = btn.dataset.densityMode === 'compact' ? 'compact' : 'comfortable';
    try { localStorage.setItem('almox_history_density', historyDensity); } catch {}
    historyPager.reset();
    renderHistory();
  });

  function resetAllHistoryFilters() {
    const qEl = document.getElementById('search');
    const tEl = document.getElementById('filterType');
    const sEl = document.getElementById('filterSector');
    const pEl = document.getElementById('filterPeriod');
    const stEl = document.getElementById('filterStatus');
    if (qEl) qEl.value = '';
    if (tEl) tEl.value = '';
    if (sEl) sEl.value = '';
    if (pEl) pEl.value = '';
    if (stEl) stEl.value = '';
  }

  document.getElementById('history')?.addEventListener('click', event => {
    const clearBtn = event.target.closest?.('#historyClearFiltersBtn, #historyEmptyClearBtn');
    if (clearBtn) {
      resetAllHistoryFilters();
      historyPager.reset();
      renderHistory();
      return;
    }
    const goNewBtn = event.target.closest?.('[data-history-go-new]');
    if (goNewBtn && typeof activateTab === 'function') {
      activateTab(goNewBtn.dataset.historyGoNew || 'new');
      return;
    }
    const chip = event.target.closest?.('[data-history-chip]');
    if (!chip) return;
    const requested = chip.dataset.historyChip;
    const current = getHistoryActiveChipKey();
    const mode = requested === 'stock' && current === 'stock' ? 'all' : requested;
    const tEl = document.getElementById('filterType');
    const sEl = document.getElementById('filterSector');
    const pEl = document.getElementById('filterPeriod');
    const stEl = document.getElementById('filterStatus');
    if (tEl) tEl.value = '';
    if (sEl) sEl.value = '';
    if (pEl) pEl.value = '';
    if (stEl) stEl.value = '';
    if (mode === 'today' && pEl) pEl.value = 'today';
    if (mode === 'pending_erp') {
      if (tEl) tEl.value = 'withdrawal';
      if (stEl) stEl.value = 'pending';
    }
    if (mode === 'open_loans') {
      if (tEl) tEl.value = 'loan_out';
      if (stEl) stEl.value = 'open';
    }
    if (mode === 'stock' && tEl) tEl.value = 'stock';
    historyPager.reset();
    renderHistory();
  });

  checkWithdrawalDraftBanner();
  syncWithdrawalStepChrome(withdrawalWizard?.getStep?.() || 1);
  syncAttendanceInteractiveUi();
  renderWithdrawalMirror();
  renderWithdrawalRecentCard();

  function getWithdrawalDraftItems() {
    return withdrawalItems;
  }

  return {
    renderWithdrawalItems,
    renderHistory,
    getWithdrawalDraftItems,
    removeWithdrawalItem,
    toggleWithdrawalStatus,
    setErpReq,
    editWithdrawal,
    deleteWithdrawal,
    openHistoryDetail,
    restoreWithdrawalDraft,
    discardWithdrawalDraft,
    checkWithdrawalDraftBanner,
  };
})();
