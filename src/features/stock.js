const { renderStock, stockIntegration } = (() => {
  const $ = id => document.getElementById(id);
  const num = AlmoxCore.num;
  const fmt = AlmoxCore.fmt;
  const nowLabel = () => new Date().toLocaleString('pt-BR');
  let editingId = null;
  const stockItemsPager = createListPager('stockItemsList', renderItems, () => computeAdaptivePageSize('compact'));
  const stockMovesPager = createListPager('stockMovementsList', renderMovements, () => computeAdaptivePageSize('compact'));
  const stockSubTabs = initSubTabs('stock');

  function isLowStock(item) {
    return AlmoxCore.isLowStock(item);
  }

  function isOutOfStock(item) {
    return AlmoxCore.isOutOfStock(item);
  }

  function lowItems() {
    return (db.stockItems || []).filter(isLowStock);
  }

  function outOfStockItems() {
    return (db.stockItems || []).filter(isOutOfStock);
  }

  function findStockItem(productNameOrCode, stockItemId = null) {
    const active = (db.stockItems || []).filter(item => item && item.active !== false);
    if (stockItemId) {
      const byId = active.find(item => item.id === stockItemId);
      if (byId) return byId;
    }
    const query = AlmoxCore.norm(productNameOrCode);
    if (!query) return null;
    return active.find(item =>
      AlmoxCore.norm(item.name) === query ||
      (item.code && AlmoxCore.norm(item.code) === query)
    ) || null;
  }

  function unitsMatch(unitA, unitB) {
    const a = AlmoxCore.norm(unitA);
    const b = AlmoxCore.norm(unitB);
    return !a || !b || a === b;
  }

  function ensureUnitOption(unitEl, unitName) {
    if (!unitEl || !unitName) return;
    const clean = String(unitName).trim();
    if (!clean) return;
    const normTarget = AlmoxCore.norm(clean);
    const existing = [...unitEl.options].find(opt =>
      opt.value === clean || AlmoxCore.norm(opt.value) === normTarget
    );
    if (existing) {
      unitEl.value = existing.value;
      return;
    }
    if (typeof document.createElement === 'function') {
      const opt = document.createElement('option');
      opt.value = clean;
      opt.textContent = clean;
      unitEl.appendChild?.(opt);
    }
    unitEl.value = clean;
  }

  function formatStockHint(productName, requestedUnit = null, requestedQty = 0, mode = 'exit') {
    const item = findStockItem(productName);
    if (!item) return { item: null, text: '', tone: '' };
    const unitMismatch = requestedUnit && !unitsMatch(requestedUnit, item.unit);
    const qty = num(requestedQty);
    const cur = num(item.quantity);
    let projectedText = '';
    let insufficient = false;
    if (!unitMismatch && qty > 0) {
      const next = mode === 'entry'
        ? Math.round((cur + qty) * 1000) / 1000
        : Math.round((cur - qty) * 1000) / 1000;
      insufficient = mode === 'exit' && next < 0;
      projectedText = `${mode === 'entry' ? 'Após entrada' : 'Após saída'}: ${fmt(next)} ${item.unit}`;
    }
    const parts = [
      item.code ? `#${item.code}` : null,
      `Disponível: ${fmt(cur)} ${item.unit}`,
      projectedText || null,
      item.location ? item.location : null,
      unitMismatch ? `Atenção: unidade do cadastro é ${item.unit}` : null
    ].filter(Boolean);
    const tone = unitMismatch || insufficient || cur <= 0 ? 'warn' : 'ok';
    return { item, text: parts.join(' · '), tone };
  }

  function bindProductStockHint(productInputId, unitSelectId, hintId, qtyInputId = null, mode = 'exit') {
    const prodEl = document.getElementById(productInputId);
    const unitEl = document.getElementById(unitSelectId);
    const hintEl = document.getElementById(hintId);
    const qtyEl = qtyInputId ? document.getElementById(qtyInputId) : null;
    if (!prodEl || !hintEl) return () => {};

    const update = (syncUnit = false) => {
      const curItem = findStockItem(prodEl.value);
      if (syncUnit && curItem && unitEl) {
        ensureUnitOption(unitEl, curItem.unit);
      }
      const reqQty = qtyEl ? num(qtyEl.value) : 0;
      const finalHint = formatStockHint(prodEl.value, unitEl ? unitEl.value : null, reqQty, mode);
      hintEl.textContent = finalHint.text;
      hintEl.style.color = finalHint.tone === 'warn' ? 'var(--warn-ink)' : finalHint.tone === 'ok' ? 'var(--institutional)' : '';
    };

    prodEl.addEventListener('input', () => update(true));
    prodEl.addEventListener('change', () => update(true));
    if (unitEl) unitEl.addEventListener('change', () => update(false));
    if (qtyEl) {
      qtyEl.addEventListener('input', () => update(false));
      qtyEl.addEventListener('change', () => update(false));
    }
    return () => update(false);
  }

  function confirmStockExitProceed(items, previousDeductedMap = null) {
    const { insufficient, unitMismatches } = validateStockExit(items, previousDeductedMap);
    if (!insufficient.length && !unitMismatches.length) return true;
    const lines = [];
    if (insufficient.length) {
      lines.push('Saldo insuficiente no estoque para:');
      insufficient.forEach(x => lines.push(`• ${x.item.name}: disponível ${fmt(x.available)} ${x.item.unit}, solicitado ${fmt(x.requested)} ${x.item.unit}`));
    }
    if (unitMismatches.length) {
      lines.push('Unidade diferente do cadastro do estoque para:');
      unitMismatches.forEach(x => lines.push(`• ${x.item.name}: informado ${x.requestedUnit}, cadastrado ${x.stockUnit}`));
    }
    lines.push('\nDeseja registrar mesmo assim sem abater o estoque desses itens?');
    return confirm(lines.join('\n'));
  }

  function getSourceDeductedMap(sourceType, sourceId) {
    const map = new Map();
    if (!sourceType || !sourceId) return map;
    for (const move of (db.stockMovements || [])) {
      if (move.sourceType !== sourceType || move.sourceId !== sourceId || !move.itemId) continue;
      const qty = num(move.quantity);
      const signed = move.type === 'exit' ? qty : -qty;
      map.set(move.itemId, (map.get(move.itemId) || 0) + signed);
    }
    return map;
  }

  function validateStockExit(items, previousDeductedMap = null) {
    const requestedByItem = new Map();
    const unitMismatches = [];

    for (const entry of (items || [])) {
      const item = findStockItem(entry.product, entry.stockItemId);
      if (!item) continue;
      if (!unitsMatch(entry.unit, item.unit)) {
        unitMismatches.push({ item, requestedUnit: entry.unit, stockUnit: item.unit });
        continue;
      }
      const prev = requestedByItem.get(item.id) || { item, requested: 0 };
      prev.requested += num(entry.quantity);
      requestedByItem.set(item.id, prev);
    }

    const insufficient = [];
    for (const { item, requested } of requestedByItem.values()) {
      const recoverable = previousDeductedMap ? Math.max(0, num(previousDeductedMap.get(item.id) || 0)) : 0;
      const available = num(item.quantity) + recoverable;
      if (requested > available) {
        insufficient.push({ item, requested, available });
      }
    }

    return { insufficient, unitMismatches };
  }

  function recordStockMovement({ item, type, quantity, reason, operator, batch = '', expiry = '', sourceType = '', sourceId = '', sourceProtocol = '', skipReceipt = false }) {
    const qty = num(quantity);
    if (!item || qty <= 0) return null;
    const balanceBefore = num(item.quantity);
    const nextBalance = balanceBefore + (type === 'entry' ? qty : -qty);
    item.quantity = Math.round(nextBalance * 1000) / 1000;
    item.updatedAt = nowLabel();
    const cleanBatch = String(batch || '').trim();
    const cleanExpiry = String(expiry || '').trim();

    const movement = {
      id: 'sm_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      protocol: nextProtocol('EST', db.stockMovements),
      itemId: item.id,
      itemName: item.name,
      type,
      quantity: qty,
      unit: item.unit,
      reason: String(reason || '').trim(),
      operator: operator || db.activeOperator,
      date: nowLabel(),
      createdAt: new Date().toISOString(),
      balanceBefore,
      balanceAfter: num(item.quantity),
      ...(cleanBatch ? { batch: cleanBatch } : {}),
      ...(cleanExpiry ? { expiry: cleanExpiry } : {}),
      ...(sourceType ? { sourceType } : {}),
      ...(sourceId ? { sourceId } : {}),
      ...(sourceProtocol ? { sourceProtocol } : {})
    };
    db.stockMovements.unshift(movement);
    if (!skipReceipt) {
      archiveStockMovement(movement, item, balanceBefore, num(item.quantity));
    }
    return movement;
  }

  function applyStockSourceMovements({ items, type, sourceType, sourceId, sourceProtocol, reason, operator, skipInsufficient = false, onlyConforme = false }) {
    const applied = [];
    const skipped = [];
    for (const entry of (items || [])) {
      if (onlyConforme && entry.condition && entry.condition !== 'Íntegro / Conforme') {
        entry.stockDeducted = false;
        entry.stockSkipReason = 'condition';
        skipped.push({ product: entry.product, reason: 'condition' });
        continue;
      }
      const item = findStockItem(entry.product, entry.stockItemId);
      if (!item) {
        entry.stockDeducted = false;
        entry.stockSkipReason = 'not-in-catalog';
        continue;
      }
      entry.stockItemId = item.id;

      if (!unitsMatch(entry.unit, item.unit)) {
        entry.stockDeducted = false;
        entry.stockSkipReason = 'unit-mismatch';
        skipped.push({ product: item.name, reason: 'unit-mismatch' });
        continue;
      }
      const qty = num(entry.quantity);
      if (qty <= 0) continue;

      if (type === 'exit' && qty > num(item.quantity)) {
        if (skipInsufficient) {
          entry.stockDeducted = false;
          entry.stockSkipReason = 'insufficient';
          skipped.push({ product: item.name, reason: 'insufficient' });
          continue;
        }
        return { applied, skipped, error: `Saldo insuficiente para ${item.name}` };
      }

      const move = recordStockMovement({
        item,
        type,
        quantity: qty,
        reason,
        operator,
        batch: entry.batch || '',
        expiry: entry.expiry || '',
        sourceType,
        sourceId,
        sourceProtocol,
        skipReceipt: true
      });
      if (move) {
        entry.stockDeducted = true;
        delete entry.stockSkipReason;
        applied.push(move);
      }
    }
    return { applied, skipped };
  }

  function reverseStockSourceMovements({ sourceType, sourceId, sourceProtocol, reason, operator }) {
    if (!sourceType || !sourceId) return [];
    const netByItem = new Map();
    for (const move of (db.stockMovements || [])) {
      if (move.sourceType !== sourceType || move.sourceId !== sourceId || !move.itemId) continue;
      const qty = num(move.quantity);
      const signed = move.type === 'entry' ? qty : -qty;
      netByItem.set(move.itemId, (netByItem.get(move.itemId) || 0) + signed);
    }

    const reversals = [];
    for (const [itemId, netDelta] of netByItem.entries()) {
      const rounded = Math.round(netDelta * 1000) / 1000;
      if (rounded === 0) continue;
      const item = (db.stockItems || []).find(x => x.id === itemId);
      if (!item) continue;
      const reverseType = rounded < 0 ? 'entry' : 'exit';
      let reverseQty = Math.abs(rounded);
      if (reverseType === 'exit' && reverseQty > num(item.quantity)) {
        reverseQty = Math.max(0, num(item.quantity));
      }
      if (reverseQty <= 0) continue;
      const move = recordStockMovement({
        item,
        type: reverseType,
        quantity: reverseQty,
        reason: reason || `Estorno ${sourceProtocol || ''}`.trim(),
        operator,
        sourceType,
        sourceId,
        sourceProtocol,
        skipReceipt: true
      });
      if (move) reversals.push(move);
    }
    return reversals;
  }

  let stockSaveIdempotencyKey = Repository.newIdempotencyKey('st_item');
  let stockMoveIdempotencyKey = Repository.newIdempotencyKey('st_move');

  function resetForm() {
    editingId = null;
    stockSaveIdempotencyKey = Repository.newIdempotencyKey('st_item');
    $('stockItemForm').reset();
    $('stockItemId').value = '';
    $('stockInitialQty').value = '0';
    $('stockMinimum').value = '0';
    $('stockFormTitle').textContent = 'Cadastrar material';
    $('stockSaveItemBtn').textContent = 'Salvar material';
    $('stockInitialQtyWrap').hidden = false;
    clearMsg($('stockItemMessage'));
    if (typeof renderRegisterPreview === 'function') renderRegisterPreview();
  }

  function renderStockCenteredEmpty(title, subtitle, actionHtml = '') {
    return `
      <div class="ops-table-empty-center">
        <div class="ops-table-empty-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg>
        </div>
        <strong>${escapeHtml(title)}</strong>
        ${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}
        ${actionHtml ? `<div class="ops-table-empty-actions">${actionHtml}</div>` : ''}
      </div>
    `;
  }

  function isKanbanWarnItem(item) {
    const tone = String(item?.kanban?.tone || '').toLowerCase();
    return tone === 'red' || tone === 'yellow' || tone === 'amber';
  }

  function hasKanbanOc(item) {
    return Number(item?.kanban?.ordens || 0) > 0;
  }

  function kanbanTagClass(tone) {
    const t = String(tone || '').toLowerCase();
    if (t === 'red') return 'exp-err';
    if (t === 'yellow' || t === 'amber') return 'pending';
    return 'done';
  }

  const lastKpiNumbers = new Map();
  let catalogViewMode = 'list';
  let activeAlertFilter = '';
  const expandedCatalogIds = new Set();
  let stockRevealAllMode = false;
  try {
    stockRevealAllMode = localStorage.getItem('almox_stock_reveal_all') === '1';
  } catch {}

  function setKpiNumber(el, targetVal) {
    if (!el) return;
    const numeric = Math.max(0, Math.round(num(targetVal)));
    const prev = lastKpiNumbers.get(el.id);
    lastKpiNumbers.set(el.id, numeric);
    if (prev === undefined || prev === numeric || typeof requestAnimationFrame !== 'function') {
      el.textContent = fmt(numeric);
      return;
    }
    const startVal = prev;
    const startTs = performance.now();
    const duration = 340;
    const step = now => {
      const t = Math.min(1, (now - startTs) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const cur = Math.round(startVal + (numeric - startVal) * eased);
      el.textContent = fmt(cur);
      if (t < 1) requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  function applyStockRevealMode(reveal) {
    stockRevealAllMode = Boolean(reveal);
    const root = $('stock');
    const btn = $('stockExpandAllBtn');
    if (root) {
      root.classList.toggle('is-reveal-all', stockRevealAllMode);
      if (!stockRevealAllMode) {
        root.querySelectorAll('.tv-panel.is-pinned').forEach(p => p.classList.remove('is-pinned'));
      }
    }
    if (btn) {
      btn.classList.toggle('is-active', stockRevealAllMode);
      btn.setAttribute('aria-pressed', String(stockRevealAllMode));
      const eyeOpen = btn.querySelector('.ov-eye-open');
      const eyeClosed = btn.querySelector('.ov-eye-closed');
      if (eyeOpen) eyeOpen.hidden = !stockRevealAllMode;
      if (eyeClosed) eyeClosed.hidden = stockRevealAllMode;
    }
    try { localStorage.setItem('almox_stock_reveal_all', stockRevealAllMode ? '1' : '0'); } catch {}
  }

  function renderStats() {
    const active = (db.stockItems || []).filter(x => x.active !== false);
    const lowCount = lowItems().length;
    const outCount = outOfStockItems().length;
    const kanbanWarnCount = active.filter(isKanbanWarnItem).length;
    const withOcCount = active.filter(hasKanbanOc).length;
    const batchAlerts = [...AlmoxCore.collectKnownBatches().values()]
      .flat()
      .filter(b => b.expiryState === 'expired' || b.expiryState === 'soon');
    const expiredCount = batchAlerts.filter(b => b.expiryState === 'expired').length;
    const totalAlerts = lowCount + kanbanWarnCount + batchAlerts.length;
    const breakdown = AlmoxCore.getUnitBreakdown(active);
    const catCount = new Set(active.map(x => String(x.category || '').trim() || 'Sem categoria')).size;
    const opMovesCount = (db.stockMovements || []).filter(m => AlmoxCore.isOperationalStockMovement(m)).length;
    const kanbanSyncMovesCount = (db.stockMovements || []).length - opMovesCount;

    setKpiNumber($('stockTotalItems'), active.length);
    if ($('stockTotalItemsSub')) {
      $('stockTotalItemsSub').textContent = active.length
        ? `${catCount} ${catCount === 1 ? 'categoria' : 'categorias'} · ${breakdown.length} emb.`
        : 'Nenhum item cadastrado';
    }

    setKpiNumber($('stockLowCount'), totalAlerts);
    if ($('stockAlertsSub')) {
      if (!totalAlerts) $('stockAlertsSub').textContent = 'Tudo em dia';
      else if (expiredCount || outCount) $('stockAlertsSub').textContent = `${expiredCount + outCount} crítico(s)`;
      else $('stockAlertsSub').textContent = `${kanbanWarnCount} Kanban · ${batchAlerts.length} FEFO`;
    }

    setKpiNumber($('stockOcCount'), withOcCount);
    if ($('stockOcSub')) {
      $('stockOcSub').textContent = withOcCount
        ? `${withOcCount} ${withOcCount === 1 ? 'item' : 'itens'} em pedido`
        : 'Nenhuma OC aberta';
    }

    setKpiNumber($('stockMoveCount'), opMovesCount);
    if ($('stockMoveSub')) {
      $('stockMoveSub').textContent = opMovesCount
        ? `${opMovesCount} ${opMovesCount === 1 ? 'movimento real' : 'movimentos reais'}`
        : (kanbanSyncMovesCount ? 'Sem movs. manuais/saídas ainda' : 'Nenhum movimento ainda');
    }

    const lowCard = $('stockLowKpiCard');
    if (lowCard) {
      lowCard.classList.toggle('is-warn', totalAlerts > 0);
      lowCard.classList.toggle('is-ok', totalAlerts === 0);
    }
    const alertsHubBadge = $('stockAlertsHubBadge');
    if (alertsHubBadge) {
      alertsHubBadge.hidden = totalAlerts === 0;
      alertsHubBadge.textContent = String(totalAlerts);
    }
    const badge = $('lowStockBadge');
    if (badge) {
      badge.hidden = totalAlerts === 0;
      badge.textContent = totalAlerts + (totalAlerts === 1 ? ' alerta' : ' alertas');
    }
  }

  function estimateItemCoverage(item) {
    if (!item || !item.id) return { hasData: false };
    const now = Date.now();
    const cutoff = now - 30 * 86400000;
    let totalExited = 0;
    let earliestTs = now;

    (db.stockMovements || []).forEach(m => {
      if (m.itemId !== item.id || m.type !== 'exit' || !unitsMatch(m.unit, item.unit)) return;
      const ts = typeof parseBrOrIsoDate === 'function' ? parseBrOrIsoDate(m.createdAt || m.date) : 0;
      if (!ts || ts < cutoff) return;
      totalExited += num(m.quantity);
      if (ts < earliestTs) earliestTs = ts;
    });

    if (totalExited <= 0) return { hasData: false };
    const spanDays = Math.max(1, Math.min(30, Math.round((now - earliestTs) / 86400000) + 1));
    const avgDaily = totalExited / spanDays;
    if (avgDaily <= 0) return { hasData: false };
    const days = Math.max(0, Math.floor(num(item.quantity) / avgDaily));
    return { hasData: true, days, avgDaily, totalExited, spanDays };
  }

  function renderStockOverview() {
    const box = $('stockOverviewBody');
    if (!box) return;
    const active = (db.stockItems || []).filter(x => x.active !== false);
    if (!active.length) {
      box.innerHTML = `<div class="bento-card ops-table-card spotlight-card"><div class="bento-head bento-head--mov"><span>Visão Geral do Estoque</span></div><div class="bento-content ops-table-body">${renderStockCenteredEmpty('Catálogo vazio', 'Cadastre materiais ou sincronize o Kanban para acompanhar categorias, OCs e alertas FEFO.', '<button type="button" class="primary sm ops-btn-wave" data-stock-jump="register">+ Cadastrar material</button>')}</div></div>`;
      return;
    }

    const breakdown = AlmoxCore.getUnitBreakdown(active);
    const catMap = new Map();
    active.forEach(item => {
      const cat = String(item.category || '').trim() || 'Sem categoria';
      const cur = catMap.get(cat) || { category: cat, count: 0, ocCount: 0 };
      cur.count += 1;
      if (hasKanbanOc(item)) cur.ocCount += 1;
      catMap.set(cat, cur);
    });
    const categories = [...catMap.values()].sort((a, b) => b.count - a.count);
    const topCategory = categories[0];

    const healthyCount = active.filter(x => !isOutOfStock(x) && !isLowStock(x)).length;
    const lowOnly = lowItems().filter(x => !isOutOfStock(x)).length;
    const outCount = outOfStockItems().length;
    const withOcItems = active.filter(hasKanbanOc);
    const kanbanWarnItems = active.filter(isKanbanWarnItem);
    const priorityKanban = [...kanbanWarnItems, ...withOcItems.filter(x => !isKanbanWarnItem(x))].slice(0, 6);

    const batchMap = AlmoxCore.collectKnownBatches();
    const fefoAll = [...batchMap.values()].flat().filter(b => b.expiry);
    const fefoList = [...fefoAll].sort((a, b) => a.expiry.localeCompare(b.expiry)).slice(0, 6);
    const expiredCount = fefoAll.filter(b => b.expiryState === 'expired').length;
    const soonCount = fefoAll.filter(b => b.expiryState === 'soon').length;
    const fefoCritCount = expiredCount + soonCount;
    const totalAlerts = lowOnly + outCount + kanbanWarnItems.length + fefoCritCount;

    box.innerHTML = `
      <div class="stock-intel-grid stock-bar-anim">
        <article class="card-surface bento-card surface-base spotlight-card tv-panel stock-intel-card" tabindex="0">
          <h3 class="bento-head bento-head--mov">
            <span>Categorias</span>
            <span class="tag bento-head-pill">${categories.length} ativas</span>
          </h3>
          <div class="bento-content">
            <div class="tv-idle-stage" aria-hidden="true">
              <div class="tv-hero-num is-ok">${categories.length}</div>
              <div class="tv-hero-caption">Categorias cadastradas</div>
              <div class="tv-hero-sub">${topCategory ? `Principal: ${escapeHtml(topCategory.category)} (${topCategory.count})` : 'Sem categoria'}</div>
              <div class="tv-hover-cue">Passe o cursor ou clique para detalhar</div>
            </div>
            <div class="tv-reveal-stage">
              <div class="stock-overview-section-title">Distribuição por categoria</div>
              ${categories.slice(0, 5).map(c => `
                <div class="bar-row">
                  <div class="bar-head"><span>${escapeHtml(c.category)}</span><b>${c.count} itens${c.ocCount ? ` · ${c.ocCount} OC` : ''}</b></div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.max(5, Math.round((c.count / active.length) * 100))}%"></div></div>
                </div>
              `).join('')}
              <div class="stock-overview-section-title">Embalagens (${breakdown.length} tipos)</div>
              <div class="stock-unit-chips">
                ${breakdown.slice(0, 6).map(u => `<span class="stock-unit-chip">${escapeHtml(u.unit)} <b>${fmt(u.total)}</b></span>`).join('')}
              </div>
            </div>
          </div>
        </article>

        <article class="card-surface bento-card surface-base spotlight-card tv-panel stock-intel-card" tabindex="0">
          <h3 class="bento-head bento-head--sys">
            <span>Kanban & OCs</span>
            <span class="tag bento-head-pill">${withOcItems.length} abertas</span>
          </h3>
          <div class="bento-content">
            <div class="tv-idle-stage" aria-hidden="true">
              <div class="tv-hero-num is-teal">${withOcItems.length}</div>
              <div class="tv-hero-caption">Ordens de compra abertas</div>
              <div class="tv-led-pill ${kanbanWarnItems.length ? 'is-warn' : ''}">
                <span class="tv-led-dot"></span>
                <span>${kanbanWarnItems.length ? `${kanbanWarnItems.length} itens em atenção Kanban` : 'Kanban monitorado'}</span>
              </div>
            </div>
            <div class="tv-reveal-stage">
              ${priorityKanban.length ? `
                <div class="pendency-list">
                  ${priorityKanban.map(item => `
                    <div class="pendency-item">
                      <div>
                        <b>${escapeHtml(item.name)}</b>
                        <div class="muted" style="font-size:0.74rem">#${escapeHtml(item.code || '—')} · ${fmt(item.quantity)} ${escapeHtml(item.unit)}</div>
                      </div>
                      <span class="tag ${kanbanTagClass(item.kanban?.tone)}">${escapeHtml(item.kanban?.statusLabel || 'Normal')}${item.kanban?.ordens ? ` · ${item.kanban.ordens} OC` : ''}</span>
                    </div>
                  `).join('')}
                </div>
                <div class="mt-sm"><button type="button" class="secondary sm" data-stock-jump="items-oc">Consultar pedidos</button></div>
              ` : renderStockCenteredEmpty('Sem OCs abertas', 'Nenhuma ordem de compra ou alerta Kanban ativo no momento.')}
            </div>
          </div>
        </article>

        <article class="card-surface bento-card surface-base spotlight-card tv-panel stock-intel-card" tabindex="0">
          <h3 class="bento-head bento-head--amber">
            <span>Validade FEFO</span>
            <span class="tag bento-head-pill">${fefoCritCount ? `${fefoCritCount} atenção` : 'Sem vencimentos'}</span>
          </h3>
          <div class="bento-content">
            <div class="tv-idle-stage" aria-hidden="true">
              <div class="tv-hero-num ${expiredCount ? 'is-err' : (soonCount ? 'is-warn' : 'is-ok')}">${fefoCritCount || fefoAll.length}</div>
              <div class="tv-hero-caption">${fefoCritCount ? 'Lotes exigindo ação' : 'Lotes rastreados'}</div>
              ${expiredCount ? `<div class="tv-led-pill is-err"><span class="tv-led-dot"></span><span>${expiredCount} lote(s) vencido(s)</span></div>` : `<div class="tv-hero-sub">Controle de validade FEFO</div>`}
            </div>
            <div class="tv-reveal-stage">
              ${fefoList.length ? `
                <div class="pendency-list">
                  ${fefoList.map(b => `
                    <div class="pendency-item">
                      <div>
                        <b>${escapeHtml(b.product)}</b>
                        <div class="muted" style="font-size:0.74rem">Lote ${escapeHtml(b.batch)} · ${escapeHtml(b.expiry)}</div>
                      </div>
                      <span class="tag ${b.expiryState === 'expired' ? 'exp-err' : b.expiryState === 'soon' ? 'pending' : 'done'}">${b.expiryState === 'expired' ? 'Vencido' : b.expiryState === 'soon' ? `~${b.daysLeft}d` : 'Válido'}</span>
                    </div>
                  `).join('')}
                </div>
                <div class="mt-sm"><button type="button" class="secondary sm" data-stock-jump="alerts">Consultar validades</button></div>
              ` : renderStockCenteredEmpty('Sem lotes FEFO', 'Informe lote e validade nas movimentações para monitorar vencimentos.')}
            </div>
          </div>
        </article>

        <article class="card-surface bento-card surface-base spotlight-card tv-panel stock-intel-card" tabindex="0">
          <h3 class="bento-head bento-head--act">
            <span>Central de Alertas</span>
            <span class="tag bento-head-pill">${totalAlerts ? `${totalAlerts} ativos` : 'Saudável'}</span>
          </h3>
          <div class="bento-content">
            <div class="tv-idle-stage" aria-hidden="true">
              <div class="tv-hero-num ${expiredCount || outCount ? 'is-err' : (totalAlerts ? 'is-warn' : 'is-ok')}">${totalAlerts}</div>
              <div class="tv-hero-caption">${totalAlerts ? 'Alertas ativos' : 'Estoque equilibrado'}</div>
              <div class="tv-led-pill ${expiredCount || outCount ? 'is-err' : (totalAlerts ? 'is-warn' : '')}">
                <span class="tv-led-dot"></span>
                <span>${healthyCount} de ${active.length} materiais regulares</span>
              </div>
            </div>
            <div class="tv-reveal-stage">
              <div class="stock-overview-section-title">Composição da saúde</div>
              <div class="bar-row">
                <div class="bar-head"><span>Disponíveis</span><b>${healthyCount}</b></div>
                <div class="bar-track"><div class="bar-fill" style="width:${Math.round((healthyCount / active.length) * 100)}%"></div></div>
              </div>
              <div class="bar-row">
                <div class="bar-head"><span>Abaixo do mínimo / Zerados</span><b>${lowOnly + outCount}</b></div>
                <div class="bar-track"><div class="bar-fill is-err" style="width:${Math.round(((lowOnly + outCount) / active.length) * 100)}%"></div></div>
              </div>
              <div class="bar-row">
                <div class="bar-head"><span>Kanban Atenção + FEFO</span><b>${kanbanWarnItems.length + fefoCritCount}</b></div>
                <div class="bar-track"><div class="bar-fill is-secondary" style="width:${Math.min(100, Math.round(((kanbanWarnItems.length + fefoCritCount) / active.length) * 100))}%"></div></div>
              </div>
              <div class="mt-sm"><button type="button" class="primary sm" data-stock-jump="alerts">Abrir central de alertas</button></div>
            </div>
          </div>
        </article>
      </div>
    `;
  }

  function renderItemOptions() {
    const select = $('stockMoveItem');
    if (!select) return;
    const filterTerm = ($('stockMoveItemSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
    const selected = select.value;
    const allActive = (db.stockItems || [])
      .filter(x => x.active !== false)
      .sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));
    const filtered = filterTerm
      ? allActive.filter(x => [x.code, x.name, x.category].join(' ').toLocaleLowerCase('pt-BR').includes(filterTerm))
      : allActive;

    select.innerHTML = `<option value="">${filtered.length ? `Selecione um material (${filtered.length})...` : 'Nenhum material encontrado...'}</option>` +
      filtered
        .map(x => `<option value="${escapeHtml(x.id)}">${x.code ? `[${escapeHtml(x.code)}] ` : ''}${escapeHtml(x.name)} — ${fmt(x.quantity)} ${escapeHtml(x.unit)}</option>`)
        .join('');

    if (filtered.some(x => x.id === selected)) {
      select.value = selected;
    } else if (filterTerm && filtered.length === 1) {
      select.value = filtered[0].id;
    }
  }

  function openStockItemDrawer(id) {
    const item = (db.stockItems || []).find(x => x.id === id);
    if (!item) return;
    const sit = AlmoxCore.getStockSituation(item);
    const cov = estimateItemCoverage(item);
    const batches = AlmoxCore.collectKnownBatches().get(AlmoxCore.norm(item.name)) || [];

    openDrawer({
      title: item.name,
      subtitleHtml: `<span class="tag ${sit.tagCls}">${sit.label}</span> ${item.code ? `<span class="tag">${escapeHtml(item.code)}</span>` : ''}`,
      bodyHtml: `
        <dl class="drawer-dl">
          <div><dt>Saldo atual</dt><dd>${fmt(item.quantity)} ${escapeHtml(item.unit)}</dd></div>
          <div><dt>Estoque mínimo</dt><dd>${fmt(item.minimum)} ${escapeHtml(item.unit)}</dd></div>
          <div><dt>Cobertura estimada</dt><dd>${cov.hasData ? `~${cov.days} dia(s) (${fmt(cov.totalExited)} ${escapeHtml(item.unit)} em ${cov.spanDays}d)` : 'Sem histórico de saída'}</dd></div>
          <div><dt>Localização</dt><dd>${escapeHtml(item.location || 'Não informada')}</dd></div>
          <div><dt>Categoria</dt><dd>${escapeHtml(item.category || 'Não informada')}</dd></div>
          <div><dt>Última atualização</dt><dd>${escapeHtml(item.updatedAt || '-')}</dd></div>
        </dl>
        ${item.kanban ? `
          <div class="reference-summary">
            <strong>Status Kanban de Compras:</strong> ${escapeHtml(item.kanban.statusLabel || 'Sincronizado')} ·
            <b>${Number(item.kanban.ordens || 0)}</b> OC(s) · <b>${Number(item.kanban.solicitacoes || 0)}</b> solicitação(ões)
            ${item.kanban.ocDates?.length ? `<div class="muted" style="margin-top:3px">Datas de OC: ${escapeHtml(item.kanban.ocDates.join(', '))}</div>` : ''}
          </div>
        ` : ''}
        <div class="review-card">
          <div class="section-subhead mb-sm">Lotes / validades observados (FEFO)</div>
          ${batches.length ? `<ul class="stock-drawer-list">${batches.map(b => `<li>Lote <b>${escapeHtml(b.batch)}</b>${b.expiry ? ` · Validade ${escapeHtml(b.expiry)}` : ''} <span class="tag ${b.expiryState === 'expired' ? 'exp-err' : b.expiryState === 'soon' ? 'pending' : 'done'}">${b.expiryState === 'expired' ? 'Vencido' : b.expiryState === 'soon' ? `~${b.daysLeft}d` : 'OK'}</span></li>`).join('')}</ul>` : '<p class="muted">Nenhum lote com validade registrado para este material.</p>'}
        </div>
      `,
      actionsHtml: `
        <button type="button" class="primary sm" data-drawer-stock-restock="${escapeHtml(item.id)}">Movimentar saldo</button>
        <button type="button" class="secondary sm" data-drawer-stock-edit="${escapeHtml(item.id)}">Editar cadastro</button>
      `
    });
  }

  function populateStockCategoryFilter() {
    const sel = $('stockCategoryFilter');
    if (!sel) return;
    const prev = sel.value;
    const cats = [...new Set(
      (db.stockItems || [])
        .filter(x => x && x.active !== false && String(x.category || '').trim())
        .map(x => String(x.category).trim())
    )].sort((a, b) => a.localeCompare(b, 'pt-BR'));

    sel.innerHTML = '<option value="">Todas as categorias</option>' +
      cats.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('');
    if (cats.includes(prev)) sel.value = prev;
  }

  function renderItems() {
    populateStockCategoryFilter();
    const q = ($('stockSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
    const selectedCat = $('stockCategoryFilter')?.value || '';
    const statusFilter = $('stockStatusFilter')?.value || ($('stockOnlyLow')?.checked ? 'alerts' : '');

    const list = (db.stockItems || []).filter(item => {
      if (item.active === false) return false;
      if (selectedCat && String(item.category || '').trim() !== selectedCat) return false;
      if (statusFilter === 'alerts' && !isLowStock(item) && !isOutOfStock(item) && !isKanbanWarnItem(item)) return false;
      if (statusFilter === 'with-oc' && !hasKanbanOc(item)) return false;
      if (statusFilter === 'kanban-warn' && !isKanbanWarnItem(item)) return false;
      if (statusFilter === 'low' && (!isLowStock(item) || isOutOfStock(item))) return false;
      if (statusFilter === 'zero' && !isOutOfStock(item)) return false;
      return !q || [item.code, item.name, item.category, item.location].join(' ').toLocaleLowerCase('pt-BR').includes(q);
    }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'));

    const pillEl = $('stockItemsCountPill');
    if (pillEl) pillEl.textContent = `${list.length} ${list.length === 1 ? 'item' : 'itens'}`;

    if (!list.length) {
      $('stockItemsList').innerHTML = renderStockCenteredEmpty(
        'Nenhum material encontrado.',
        'Cadastre um novo material ou ajuste os filtros do catálogo.',
        '<button type="button" class="primary sm ops-btn-wave" data-stock-jump="register">+ Cadastrar material</button>'
      );
      return;
    }

    const batchMap = AlmoxCore.collectKnownBatches();
    const page = stockItemsPager.slicePage(list);
    if (catalogViewMode === 'list') {
      $('stockItemsList').innerHTML = `
        <div class="data-grid-scroll">
          <div class="stock-catalog-list">
            ${page.visible.map(item => {
              const sit = AlmoxCore.getStockSituation(item);
              const isExp = expandedCatalogIds.has(item.id);
              const ocDates = Array.isArray(item.kanban?.ocDates) ? item.kanban.ocDates : [];
              const cov = estimateItemCoverage(item);
              const showIssuePill = isOutOfStock(item) || isLowStock(item) || isKanbanWarnItem(item);
              return `
                <div class="stock-item-card${isExp ? ' is-expanded' : ''}" data-catalog-item="${escapeHtml(item.id)}">
                  <button type="button" class="stock-item-summary" data-catalog-toggle="${escapeHtml(item.id)}" aria-expanded="${isExp}">
                    <div>
                      <div class="stock-item-title-line">
                        <span class="stock-item-name">${escapeHtml(item.name)}</span>
                        ${item.code ? `<span class="stock-item-code">#${escapeHtml(item.code)}</span>` : ''}
                      </div>
                      <div class="stock-item-meta">
                        <span>${escapeHtml(item.category || 'Sem categoria')}</span>
                        ${hasKanbanOc(item) ? `<span class="tag">${item.kanban.ordens} OC${ocDates[0] ? ` · ${escapeHtml(ocDates[0])}` : ''}</span>` : ''}
                        ${showIssuePill ? `<span class="tag ${isKanbanWarnItem(item) ? kanbanTagClass(item.kanban?.tone) : sit.tagCls}">${isKanbanWarnItem(item) ? escapeHtml(item.kanban?.statusLabel || 'Atenção') : sit.label}</span>` : ''}
                      </div>
                    </div>
                    <div class="stock-item-qty-col">
                      <span class="stock-item-qty-num">${fmt(item.quantity)}</span>
                      <span class="stock-item-qty-unit">${escapeHtml(item.unit)}</span>
                      <svg class="stock-item-chevron" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                    </div>
                  </button>
                  <div class="stock-item-details">
                    <div class="stock-item-detail-facts">
                      <span>Situação: <b>${sit.label}</b></span>
                      ${num(item.minimum) > 0 ? `<span>Mínimo: <b>${fmt(item.minimum)} ${escapeHtml(item.unit)}</b></span>` : ''}
                      ${item.location ? `<span>Local: <b>${escapeHtml(item.location)}</b></span>` : ''}
                      ${cov.hasData ? `<span>Cobertura: <b>~${cov.days}d</b></span>` : ''}
                      ${item.kanban?.solicitacoes ? `<span>Solicitações: <b>${item.kanban.solicitacoes}</b></span>` : ''}
                    </div>
                    <div class="stock-item-detail-actions no-print">
                      <button type="button" class="secondary sm" data-stock-drawer="${escapeHtml(item.id)}">Ficha / FEFO</button>
                      <button type="button" class="primary sm" data-stock-restock="${escapeHtml(item.id)}">Movimentar</button>
                      <button type="button" class="quiet sm" data-stock-edit="${escapeHtml(item.id)}">Editar</button>
                    </div>
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        </div>
        ${stockItemsPager.pageFooterHtml(page, 'materiais')}
      `;
      return;
    }

    $('stockItemsList').innerHTML = `
      <div class="data-grid-scroll">
        <table class="data-grid" aria-label="Catálogo de materiais em estoque">
          <thead>
            <tr>
              <th>Código</th>
              <th>Material</th>
              <th>Saldo</th>
              <th>Pedidos (OC) / FEFO</th>
              <th>Situação</th>
              <th class="grid-actions-cell no-print">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${page.visible.map(item => {
              const sit = AlmoxCore.getStockSituation(item);
              const cov = estimateItemCoverage(item);
              const batches = batchMap.get(AlmoxCore.norm(item.name)) || [];
              const nextBatch = batches[0] || null;
              const minVal = num(item.minimum);
              const barPct = minVal > 0 ? Math.min(100, Math.round((num(item.quantity) / (minVal * 2)) * 100)) : (num(item.quantity) > 0 ? 100 : 0);

              const ocDates = Array.isArray(item.kanban?.ocDates) ? item.kanban.ocDates : [];
              const pedidosParts = [];
              if (hasKanbanOc(item)) {
                pedidosParts.push(`<span class="tag">${item.kanban.ordens} OC${ocDates[0] ? ` · ${escapeHtml(ocDates[0])}` : ''}</span>`);
              } else if (Number(item.kanban?.solicitacoes || 0) > 0) {
                pedidosParts.push(`<span class="tag pending">${item.kanban.solicitacoes} Solic.</span>`);
              }
              if (cov.hasData) {
                pedidosParts.push(`<span class="tag ${cov.days <= 5 ? 'exp-err' : cov.days <= 14 ? 'pending' : 'done'}">~${cov.days}d</span>`);
              }
              const covHtml = pedidosParts.length ? pedidosParts.join(' ') : '<span class="muted">—</span>';
              const fefoHtml = nextBatch
                ? `<div class="grid-cell-sub">FEFO: ${escapeHtml(nextBatch.batch)}${nextBatch.expiry ? ` (${nextBatch.expiryState === 'expired' ? 'Vencido' : escapeHtml(nextBatch.expiry)})` : ''}</div>`
                : '';

              const kanbanBadgeHtml = item.kanban?.statusLabel
                ? `<span class="tag ${kanbanTagClass(item.kanban.tone)}" title="Status Kanban">${escapeHtml(item.kanban.statusLabel)}</span>`
                : '';

              const subParts = [escapeHtml(item.category || 'Sem categoria')];
              if (minVal > 0) subParts.push(`Mín. ${fmt(minVal)} ${escapeHtml(item.unit)}`);
              if (item.location) subParts.push(`Loc.: ${escapeHtml(item.location)}`);

              return `
                <tr data-stock-row="${escapeHtml(item.id)}">
                  <td><span class="protocol-pill">${escapeHtml(item.code || '—')}</span></td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(item.name)}</div>
                    <div class="grid-cell-sub">${subParts.join(' · ')}</div>
                  </td>
                  <td>
                    <div class="grid-cell-main">${fmt(item.quantity)} ${escapeHtml(item.unit)}</div>
                    <div class="stock-level-bar"><div class="stock-level-fill ${sit.barCls}" style="width:${barPct}%"></div></div>
                  </td>
                  <td>
                    <div>${covHtml}</div>
                    ${fefoHtml}
                  </td>
                  <td><span class="tag ${sit.tagCls}">${sit.label}</span> ${kanbanBadgeHtml}</td>
                  <td class="grid-actions-cell no-print">
                    <div class="row-menu-wrap">
                      <button type="button" class="secondary sm" data-stock-restock="${escapeHtml(item.id)}">Movimentar</button>
                      <button type="button" class="quiet sm" data-stock-edit="${escapeHtml(item.id)}">Editar</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${stockItemsPager.pageFooterHtml(page, 'materiais')}
    `;
  }

  function renderAlerts() {
    const el = $('stockAlertsList');
    if (!el) return;
    const typeFilter = activeAlertFilter;
    const active = (db.stockItems || []).filter(x => x.active !== false);
    const out = outOfStockItems();
    const lowOnly = lowItems().filter(x => !isOutOfStock(x));
    const kanbanWarn = active.filter(isKanbanWarnItem);
    const batchAlerts = [...AlmoxCore.collectKnownBatches().values()]
      .flat()
      .filter(b => b.expiryState === 'expired' || b.expiryState === 'soon');

    const unified = [];
    batchAlerts.filter(b => b.expiryState === 'expired').forEach(b => {
      const linked = findStockItem(b.product);
      unified.push({
        group: 'fefo',
        isCritical: true,
        priority: 0,
        title: b.product,
        sub: `Lote ${b.batch} · Validade ${b.expiry}`,
        badgeCls: 'exp-err',
        badgeText: 'Vencido',
        actionHtml: `
          ${linked ? `<button type="button" class="secondary sm" data-stock-restock="${escapeHtml(linked.id)}">Movimentar</button>` : ''}
          <button type="button" class="primary sm" data-dismiss-batch="${escapeHtml(b.product)}::${escapeHtml(b.batch)}">Baixar lote</button>
        `
      });
    });
    out.forEach(item => {
      unified.push({
        group: 'critical',
        isCritical: true,
        priority: 1,
        title: item.name,
        sub: `${item.code ? `#${item.code} · ` : ''}${item.category || 'Sem categoria'} · 0 ${item.unit}`,
        badgeCls: 'exp-err',
        badgeText: 'Sem saldo',
        actionHtml: `<button type="button" class="primary sm" data-stock-restock="${escapeHtml(item.id)}">Repor saldo</button>`
      });
    });
    lowOnly.forEach(item => {
      unified.push({
        group: 'critical',
        isCritical: false,
        priority: 2,
        title: item.name,
        sub: `${item.code ? `#${item.code} · ` : ''}${fmt(item.quantity)} de mín. ${fmt(item.minimum)} ${item.unit}`,
        badgeCls: 'pending',
        badgeText: 'Abaixo do mínimo',
        actionHtml: `<button type="button" class="secondary sm" data-stock-restock="${escapeHtml(item.id)}">Repor</button>`
      });
    });
    kanbanWarn.forEach(item => {
      unified.push({
        group: 'kanban',
        isCritical: String(item.kanban?.tone || '').toLowerCase() === 'red',
        priority: String(item.kanban?.tone || '').toLowerCase() === 'red' ? 2 : 3,
        title: item.name,
        sub: `${item.code ? `#${item.code} · ` : ''}${fmt(item.quantity)} ${item.unit} · ${Number(item.kanban?.ordens || 0)} OC`,
        badgeCls: kanbanTagClass(item.kanban?.tone),
        badgeText: `Kanban · ${item.kanban?.statusLabel || 'Atenção'}`,
        actionHtml: `<button type="button" class="secondary sm" data-stock-restock="${escapeHtml(item.id)}">Movimentar</button>`
      });
    });
    batchAlerts.filter(b => b.expiryState === 'soon').forEach(b => {
      const linked = findStockItem(b.product);
      unified.push({
        group: 'fefo',
        isCritical: false,
        priority: 4,
        title: b.product,
        sub: `Lote ${b.batch} · Validade ${b.expiry}${b.daysLeft !== null ? ` (~${b.daysLeft}d)` : ''}`,
        badgeCls: 'pending',
        badgeText: 'Validade próxima',
        actionHtml: `
          ${linked ? `<button type="button" class="secondary sm" data-stock-restock="${escapeHtml(linked.id)}">Movimentar</button>` : ''}
          <button type="button" class="quiet sm" data-dismiss-batch="${escapeHtml(b.product)}::${escapeHtml(b.batch)}">Baixar lote</button>
        `
      });
    });

    const filtered = unified
      .filter(a => {
        if (!typeFilter) return true;
        if (typeFilter === 'critical') return a.isCritical || a.group === 'critical';
        return a.group === typeFilter;
      })
      .sort((a, b) => a.priority - b.priority);

    const alertsCountPill = $('stockAlertsCountPill');
    if (alertsCountPill) alertsCountPill.textContent = `${filtered.length} ${filtered.length === 1 ? 'ativo' : 'ativos'}`;

    if (!filtered.length) {
      el.innerHTML = renderStockCenteredEmpty(
        'Nenhum alerta ativo para este filtro.',
        'Todos os materiais exibidos estão em condição regular.'
      );
      return;
    }

    el.innerHTML = `
      <div class="data-grid-scroll">
        <div class="stock-alert-list">
          ${filtered.map(a => `
            <div class="stock-alert-row${a.isCritical ? ' is-critical' : ''}">
              <div class="stock-alert-main">
                ${a.isCritical ? '<span class="stock-alert-pulse" aria-hidden="true"></span>' : ''}
                <div>
                  <div class="grid-cell-main">${escapeHtml(a.title)}</div>
                  <div class="grid-cell-sub">${escapeHtml(a.sub)}</div>
                </div>
              </div>
              <div class="stock-alert-actions no-print">
                <span class="tag ${a.badgeCls}">${escapeHtml(a.badgeText)}</span>
                ${a.actionHtml}
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  function renderMovePreview() {
    const box = $('stockMovePreview');
    if (!box) return;
    const itemId = $('stockMoveItem')?.value;
    const type = $('stockMoveType')?.value || 'entry';
    const qty = Math.max(0, num($('stockMoveQty')?.value || 0));
    const item = (db.stockItems || []).find(x => x.id === itemId && x.active !== false);

    if (!item) {
      box.className = 'stock-move-preview';
      box.innerHTML = `
        <div class="stock-sim-cell"><span class="stock-sim-label">Saldo atual</span><span class="stock-sim-val">—</span></div>
        <div class="stock-sim-cell"><span class="stock-sim-label">Operação</span><span class="stock-sim-val">—</span></div>
        <div class="stock-sim-cell"><span class="stock-sim-label">Saldo previsto</span><span class="stock-sim-val">—</span></div>
      `;
      return;
    }

    const before = num(item.quantity);
    const delta = type === 'entry' ? qty : -qty;
    const after = Math.round((before + delta) * 1000) / 1000;
    const isErr = after < 0;
    const isWarn = !isErr && num(item.minimum) > 0 && after <= num(item.minimum);

    box.className = 'stock-move-preview' + (isErr ? ' is-err' : isWarn ? ' is-warn' : '');
    box.innerHTML = `
      <div class="stock-sim-cell">
        <span class="stock-sim-label">Saldo atual</span>
        <span class="stock-sim-val">${fmt(before)} <small>${escapeHtml(item.unit)}</small></span>
      </div>
      <div class="stock-sim-cell">
        <span class="stock-sim-label">${type === 'entry' ? 'Entrada' : 'Saída'}</span>
        <span class="stock-sim-val ${type === 'entry' ? 'is-in' : 'is-out'}">${type === 'entry' ? '+' : '−'}${fmt(qty)}</span>
      </div>
      <div class="stock-sim-cell">
        <span class="stock-sim-label">${type === 'entry' ? 'Após entrada' : 'Após saída'}</span>
        <span class="stock-sim-val ${isErr ? 'is-out' : ''}">${fmt(after)} <small>${escapeHtml(item.unit)}</small></span>
      </div>
    `;
  }

  function renderMovements() {
    const q = ($('stockMovementSearch')?.value || '').trim().toLocaleLowerCase('pt-BR');
    const showKanbanInit = Boolean($('stockShowKanbanMoves')?.checked);
    const allMoves = db.stockMovements || [];
    const kanbanSyncCount = allMoves.filter(m => !AlmoxCore.isOperationalStockMovement(m)).length;
    const kanbanLabel = $('stockShowKanbanLabel');
    if (kanbanLabel) {
      kanbanLabel.textContent = kanbanSyncCount
        ? `Exibir sincronizações Kanban (${kanbanSyncCount})`
        : 'Exibir sincronizações Kanban';
    }

    const list = allMoves.filter(m => {
      if (!showKanbanInit && !AlmoxCore.isOperationalStockMovement(m)) return false;
      return !q || [m.protocol, m.sourceProtocol, m.itemName, m.type, m.reason, m.operator].join(' ').toLocaleLowerCase('pt-BR').includes(q);
    });
    const movesCountPill = $('stockMovesCountPill');
    if (movesCountPill) movesCountPill.textContent = `${list.length} ${list.length === 1 ? 'movimento' : 'movimentos'}`;

    if (!list.length) {
      $('stockMovementsList').innerHTML = renderStockCenteredEmpty(
        kanbanSyncCount && !showKanbanInit
          ? 'Nenhuma movimentação operacional registrada.'
          : 'Nenhum movimento registrado.',
        kanbanSyncCount && !showKanbanInit
          ? `${kanbanSyncCount} registros de sincronização Kanban estão ocultos para não poluir a timeline.`
          : 'As entradas, saídas manuais e ajustes aparecem aqui.'
      );
      return;
    }
    const page = stockMovesPager.slicePage(list);
    $('stockMovementsList').innerHTML = `
      <div class="data-grid-scroll">
        <div class="stock-timeline">
          ${page.visible.map(m => {
            const isSync = m.sourceType === 'kanban-sync' || m.sourceType === 'kanban-init';
            const iconCls = isSync ? 'is-sync' : (m.type === 'entry' ? 'is-in' : 'is-out');
            const iconGlyph = isSync ? '↻' : (m.type === 'entry' ? '+' : '−');
            const proto = typeof formatShortProtocol === 'function' ? formatShortProtocol(m.protocol || 'EST') : (m.protocol || 'EST');
            return `
              <div class="stock-tl-item">
                <div class="stock-tl-icon ${iconCls}" aria-hidden="true">${iconGlyph}</div>
                <div>
                  <div class="stock-tl-title">${escapeHtml(m.itemName)}</div>
                  <div class="stock-tl-sub">
                    <span class="protocol-pill">${escapeHtml(proto)}</span>
                    ${escapeHtml(m.reason || (m.type === 'entry' ? 'Entrada manual' : 'Saída manual'))} · ${escapeHtml(m.operator)} · ${escapeHtml(m.date)}
                  </div>
                </div>
                <div class="stock-tl-right">
                  <div class="${m.type === 'entry' ? 'stock-in' : 'stock-out'}">${m.type === 'entry' ? '+' : '−'}${fmt(m.quantity)} ${escapeHtml(m.unit)}</div>
                  ${m.balanceAfter !== undefined ? `<div class="stock-tl-sub">${fmt(m.balanceBefore)} → ${fmt(m.balanceAfter)}</div>` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
      ${stockMovesPager.pageFooterHtml(page, 'movimentos')}
    `;
  }

  function renderRegisterPreview() {
    const box = $('stockRegisterPreviewCard');
    if (!box) return;
    const code = ($('stockCode')?.value || '').trim();
    const name = ($('stockName')?.value || '').trim() || 'Nome completo do material';
    const category = ($('stockCategory')?.value || '').trim() || 'Sem categoria';
    const unit = $('stockUnit')?.value || 'Unidade';
    const minimum = num($('stockMinimum')?.value || 0);
    const initial = editingId ? null : num($('stockInitialQty')?.value || 0);
    const location = ($('stockLocation')?.value || '').trim();

    box.innerHTML = `
      <div class="stock-overview-section-title" style="margin-bottom:6px">Pré-visualização da ficha</div>
      <div class="stock-register-preview-head">
        <div>
          <div class="stock-register-preview-name">${escapeHtml(name)}</div>
          <div class="muted" style="font-size:0.74rem">${code ? `#${escapeHtml(code)} · ` : ''}${escapeHtml(category)}${location ? ` · Loc.: ${escapeHtml(location)}` : ''}</div>
        </div>
        <div class="stock-register-preview-qty">${initial !== null ? fmt(initial) : 'Edição'} <small style="font-size:0.72rem;font-weight:500">${escapeHtml(unit)}</small></div>
      </div>
      ${minimum > 0 ? `<div class="muted" style="font-size:0.72rem;margin-top:4px">Alerta de estoque mínimo abaixo de ${fmt(minimum)} ${escapeHtml(unit)}</div>` : ''}
    `;
  }

  function renderRegisterSummary() {
    const body = $('stockRegisterSummaryBody');
    const pill = $('stockRegisterSummaryPill');
    if (!body) return;
    const active = (db.stockItems || []).filter(x => x.active !== false);
    if (pill) pill.textContent = `${active.length} ${active.length === 1 ? 'ativo' : 'ativos'}`;

    const catCounts = new Map();
    let kanbanSyncedCount = 0;
    let lastSyncedIso = '';
    active.forEach(item => {
      const cat = String(item.category || '').trim() || 'Sem categoria';
      catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
      if (item.kanban?.syncedAt) {
        kanbanSyncedCount += 1;
        if (item.kanban.syncedAt > lastSyncedIso) lastSyncedIso = item.kanban.syncedAt;
      }
    });
    const topCats = [...catCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const lastSyncText = lastSyncedIso
      ? new Date(lastSyncedIso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
      : 'Ainda não sincronizado';

    body.innerHTML = `
      <div class="stock-overview-section-title">Integração Kanban</div>
      <div class="reference-summary" style="margin-bottom:10px">
        <b>${kanbanSyncedCount}</b> itens vinculados ao Kanban.<br>
        <span class="muted">Última sincronização: ${escapeHtml(lastSyncText)}</span>
      </div>
      <div class="stock-overview-section-title">Categorias ativas</div>
      ${topCats.length ? topCats.map(([cat, count]) => `
        <div class="integrity-line stock-unit-line">
          <span>${escapeHtml(cat)}</span>
          <span class="tag">${count}</span>
        </div>
      `).join('') : '<p class="muted">Nenhuma categoria cadastrada.</p>'}
      <p class="muted" style="font-size:0.76rem;margin-top:12px">Dica: informe código único (ex.: código do ERP/Kanban) para que futuras sincronizações conciliem o saldo automaticamente sem duplicar cadastro.</p>
    `;
  }

  let extensionState = {
    connected: false,
    hasKanbanTab: false,
    inFlight: false,
    pendingPayload: null,
    syncTimeoutId: null
  };

  function updateExtensionUi() {
    const topBtn = $('stockKanbanBtn');
    const topLbl = $('stockKanbanBtnLabel');
    const extBtn = $('kanbanExtensionSyncBtn');
    const noteEl = $('kanbanExtensionNote');
    if (topBtn) {
      topBtn.classList.toggle('is-spinning', Boolean(extensionState.inFlight));
      if (extensionState.inFlight) {
        if (topLbl) topLbl.textContent = 'Sincronizando...';
        else topBtn.textContent = 'Sincronizando...';
        topBtn.disabled = true;
      } else {
        if (topLbl) topLbl.textContent = 'Sincronizar';
        else topBtn.textContent = 'Sincronizar';
        topBtn.disabled = false;
        topBtn.title = extensionState.connected
          ? 'Extensão ativa: clique para coletar e sincronizar em 1 clique'
          : 'Importar ou atualizar saldos a partir do JSON do Kanban';
      }
    }
    if (extBtn) extBtn.classList.toggle('hidden', !extensionState.connected);
    if (noteEl) {
      if (extensionState.connected) {
        noteEl.classList.remove('hidden');
        noteEl.textContent = extensionState.hasKanbanTab
          ? 'Extensão Almox Kanban Sync detectada e aba do Kanban encontrada.'
          : 'Extensão Almox Kanban Sync detectada. Abra e faça login na aba do Kanban para sincronizar em 1 clique.';
      } else {
        noteEl.classList.add('hidden');
      }
    }
  }

  function flashSyncCompleted() {
    const topBtn = $('stockKanbanBtn');
    const topLbl = $('stockKanbanBtnLabel');
    if (!topBtn) return;
    topBtn.classList.remove('is-spinning');
    topBtn.classList.add('is-synced');
    if (topLbl) topLbl.textContent = 'Sincronizado';
    setTimeout(() => {
      topBtn.classList.remove('is-synced');
      updateExtensionUi();
    }, 2200);
  }

  function flushPendingExtensionKanban() {
    if (!extensionState.pendingPayload) return;
    if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) return;
    const payload = extensionState.pendingPayload;
    extensionState.pendingPayload = null;
    applyKanbanParsedPayload(payload, { fromExtension: true }).catch(() => {});
  }

  function renderAll() {
    renderStats();
    renderStockOverview();
    renderItemOptions();
    renderItems();
    renderAlerts();
    renderMovements();
    renderMovePreview();
    renderRegisterPreview();
    renderRegisterSummary();
    flushPendingExtensionKanban();
  }

  async function saveItem(event) {
    event.preventDefault();
    const name = $('stockName').value.trim();
    const code = $('stockCode').value.trim();
    const unit = $('stockUnit').value;
    const minimum = num($('stockMinimum').value);
    const initial = num($('stockInitialQty').value);
    const category = $('stockCategory').value.trim();
    const location = $('stockLocation').value.trim();

    await syncBeforeAction();
    const v = ValidationService.validateStockItemInput(
      { name, code, unit, minimum, initial },
      db,
      editingId
    );
    if (!v.ok) {
      showMsg($('stockItemMessage'), v.errors[0], 'err');
      return;
    }

    let createdMovement = null;
    let savedItem = null;
    const txRes = await Repository.transact('stock:save-item', (working) => {
      const check = ValidationService.validateStockItemInput(
        { name, code, unit, minimum, initial },
        working,
        editingId
      );
      if (!check.ok) return { abort: true, error: check.errors[0] };

      if (editingId) {
        const item = working.stockItems.find(x => x.id === editingId);
        if (!item) return { abort: true, error: 'Material em edição não encontrado.' };
        Object.assign(item, { code, name, category, unit, minimum, location, updatedAt: nowLabel() });
        savedItem = item;
        addAudit('Edição de material do estoque', 'Material ' + name + ' atualizado');
      } else {
        const item = {
          id: CryptoService.randomId('st'),
          code,
          name,
          category,
          unit,
          minimum,
          location,
          quantity: 0,
          active: true,
          createdAt: nowLabel()
        };
        working.stockItems.unshift(item);
        if (initial > 0) {
          createdMovement = recordStockMovement({
            item,
            type: 'entry',
            quantity: initial,
            reason: 'Saldo inicial do cadastro',
            operator: working.activeOperator,
            skipReceipt: true
          });
        }
        savedItem = item;
        addAudit('Cadastro de material no estoque', 'Material ' + name + ' cadastrado com saldo inicial ' + fmt(initial) + ' ' + unit);
      }
      return { item: savedItem, movement: createdMovement };
    }, { requiredPermission: 'stock:admin', idempotencyKey: stockSaveIdempotencyKey });

    if (!txRes.ok) {
      showMsg($('stockItemMessage'), txRes.error, 'err');
      return;
    }
    if (txRes.result?.movement && txRes.result?.item) {
      archiveStockMovement(txRes.result.movement, txRes.result.item, 0, num(txRes.result.item.quantity));
    }

    refreshCatalogs();
    resetForm();
    renderAll();
    if (typeof renderReports === 'function') renderReports();
    if (typeof renderOverview === 'function') renderOverview();
    showMsg($('stockItemMessage'), 'Material salvo com sucesso.', 'ok');
    showToast(`Material ${name} salvo.`);
  }

  function editItem(id) {
    const item = db.stockItems.find(x => x.id === id);
    if (!item) return;
    closeDrawer();
    editingId = id;
    stockSaveIdempotencyKey = Repository.newIdempotencyKey('st_item');
    $('stockItemId').value = id;
    $('stockCode').value = item.code || '';
    $('stockName').value = item.name;
    $('stockCategory').value = item.category || '';
    $('stockUnit').value = item.unit;
    $('stockMinimum').value = item.minimum ?? 0;
    $('stockLocation').value = item.location || '';
    $('stockInitialQtyWrap').hidden = true;
    $('stockFormTitle').textContent = 'Editar material';
    $('stockSaveItemBtn').textContent = 'Salvar alterações';
    stockSubTabs.activate('register');
    renderRegisterPreview();
    $('stockName').focus();
    clearMsg($('stockItemMessage'));
  }

  function goToRestock(id) {
    closeDrawer();
    stockSubTabs.activate('move');
    if ($('stockMoveItemSearch')) {
      $('stockMoveItemSearch').value = '';
      renderItemOptions();
    }
    $('stockMoveType').value = 'entry';
    $('stockMoveTypeSwitch')?.querySelectorAll('button[data-move-type]').forEach(b => {
      const active = b.dataset.moveType === 'entry';
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    $('stockMoveItem').value = id;
    renderMovePreview();
    $('stockMoveQty').focus();
  }

  function archiveStockMovement(movement, item, balanceBefore, balanceAfter) {
    if (!movement) return;
    const kind = movement.type === 'entry' ? 'Entrada' : 'Saída';
    const html = '<h1 style="color:#075b3b;font-size:21px">Comprovante de ' + kind + ' de Estoque · ' + escapeHtml(movement.protocol) + '</h1>' +
      '<div style="padding:12px;border:1px solid #d5e0da;border-radius:8px;background:#f1f6f3">' +
      '<b>Data:</b> ' + escapeHtml(movement.date) + '<br><b>Operador:</b> ' + escapeHtml(movement.operator) +
      '<br><b>Material:</b> ' + escapeHtml(item.name) + ' ' + (item.code ? '(' + escapeHtml(item.code) + ')' : '') +
      '<br><b>Quantidade:</b> ' + fmt(movement.quantity) + ' ' + escapeHtml(item.unit) +
      '<br><b>Saldo anterior:</b> ' + fmt(balanceBefore) + ' ' + escapeHtml(item.unit) +
      '<br><b>Saldo atual:</b> ' + fmt(balanceAfter) + ' ' + escapeHtml(item.unit) +
      '<br><b>Motivo / documento:</b> ' + escapeHtml(movement.reason || 'Não informado') + '</div>';
    return saveReceiptHtml({
      module: 'estoque/' + (movement.type === 'entry' ? 'entrada' : 'saida'),
      record: movement,
      title: 'Comprovante de ' + kind.toLowerCase() + ' de estoque',
      html
    });
  }

  async function registerMovement() {
    const selectedId = $('stockMoveItem').value;
    const quantity = num($('stockMoveQty').value);
    const type = $('stockMoveType').value;
    const reason = $('stockMoveReason').value.trim();
    const batch = ($('stockMoveBatch')?.value || '').trim();
    const expiry = ($('stockMoveExpiry')?.value || '').trim();

    if (expiry && typeof ValidationService !== 'undefined' && !ValidationService.isValidMonth(expiry)) {
      showMsg($('stockMoveMessage'), 'Validade inválida (use AAAA-MM).', 'err');
      return;
    }

    await syncBeforeAction();
    const txRes = await Repository.transact('stock:move', (working) => {
      const item = working.stockItems.find(x => x.id === selectedId);
      const check = ValidationService.validateStockMovementInput(item, type, quantity);
      if (!check.ok) return { abort: true, error: check.errors[0] };

      const balanceBefore = num(item.quantity);
      const movement = recordStockMovement({
        item,
        type,
        quantity,
        reason,
        batch,
        expiry,
        operator: working.activeOperator,
        skipReceipt: true
      });
      if (batch && Array.isArray(working.dismissedBatches)) {
        working.dismissedBatches = working.dismissedBatches.filter(d =>
          !(AlmoxCore.norm(d.product) === AlmoxCore.norm(item.name) && AlmoxCore.norm(d.batch) === AlmoxCore.norm(batch))
        );
      }
      addAudit(
        type === 'entry' ? 'Entrada no estoque' : 'Saída do estoque',
        fmt(quantity) + ' ' + item.unit + ' de ' + item.name + (batch ? ` (Lote ${batch})` : '') + (reason ? ' — ' + reason : '')
      );
      return { movement, item: { ...item }, balanceBefore, balanceAfter: num(item.quantity) };
    }, { requiredPermission: 'stock:move', idempotencyKey: stockMoveIdempotencyKey });

    if (!txRes.ok) {
      showMsg($('stockMoveMessage'), txRes.error, 'err');
      return;
    }

    stockMoveIdempotencyKey = Repository.newIdempotencyKey('st_move');
    if (txRes.result?.movement) {
      archiveStockMovement(txRes.result.movement, txRes.result.item, txRes.result.balanceBefore, txRes.result.balanceAfter);
    }

    $('stockMoveQty').value = '1';
    $('stockMoveReason').value = '';
    if ($('stockMoveBatch')) $('stockMoveBatch').value = '';
    if ($('stockMoveExpiry')) $('stockMoveExpiry').value = '';
    renderAll();
    if (typeof renderHistory === 'function') renderHistory();
    if (typeof renderReports === 'function') renderReports();
    if (typeof renderOverview === 'function') renderOverview();
    showMsg(
      $('stockMoveMessage'),
      (type === 'entry' ? 'Entrada' : 'Saída') + ' registrada. Saldo atual: ' + fmt(txRes.result.balanceAfter) + ' ' + txRes.result.item.unit + '.',
      'ok'
    );
    showToast('Movimentação de estoque registrada.');
  }

  function parseCsvLine(line, sep) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === sep && !inQuotes) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  }

  async function importCatalogCsvText(rawText) {
    const cleanText = String(rawText || '').replace(/^\ufeff/, '').trim();
    if (!cleanText) {
      showToast('O arquivo CSV selecionado está vazio.', 'warn');
      return;
    }
    const lines = cleanText.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lines.length) return;
    const firstLine = lines[0];
    const sep = (firstLine.match(/;/g) || []).length >= (firstLine.match(/,/g) || []).length ? ';' : ',';
    const firstCols = parseCsvLine(firstLine, sep).map(c => AlmoxCore.norm(c));
    const hasHeader = firstCols.some(c => c.includes('material') || c.includes('descri') || c.includes('codigo') || c.includes('código') || c.includes('nome'));
    const dataLines = hasHeader ? lines.slice(1) : lines;

    if (!dataLines.length) {
      showToast('Nenhuma linha de material encontrada após o cabeçalho.', 'warn');
      return;
    }

    await syncBeforeAction();
    const txRes = await Repository.transact('stock:import-csv', (working) => {
      let added = 0;
      let skipped = 0;
      for (const line of dataLines) {
        const cols = parseCsvLine(line, sep);
        let code = '';
        let name = '';
        let category = '';
        let qtyRaw = 0;
        let unit = 'Unidade';
        let minRaw = 0;
        let location = '';

        if (cols.length >= 5) {
          [code, name, category, qtyRaw, unit, minRaw, location] = cols;
        } else if (cols.length >= 2) {
          [code, name, unit = 'Unidade', minRaw = 0, qtyRaw = 0] = cols;
        } else {
          name = cols[0];
        }

        name = String(name || '').trim();
        code = String(code || '').trim();
        unit = String(unit || 'Unidade').trim() || 'Unidade';
        const initial = Math.max(0, Number(String(qtyRaw ?? '0').replace(',', '.')) || 0);
        const minimum = Math.max(0, Number(String(minRaw ?? '0').replace(',', '.')) || 0);
        if (!name) {
          skipped += 1;
          continue;
        }
        const exists = (working.stockItems || []).some(x =>
          x && (
            AlmoxCore.norm(x.name) === AlmoxCore.norm(name) ||
            (code && x.code && AlmoxCore.norm(x.code) === AlmoxCore.norm(code))
          )
        );
        if (exists) {
          skipped += 1;
          continue;
        }

        const item = {
          id: CryptoService.randomId('st'),
          code,
          name,
          category: String(category || '').trim(),
          unit,
          minimum,
          location: String(location || '').trim(),
          quantity: 0,
          active: true,
          createdAt: nowLabel()
        };
        working.stockItems.unshift(item);
        if (initial > 0) {
          recordStockMovement({
            item,
            type: 'entry',
            quantity: initial,
            reason: 'Importação CSV inicial',
            operator: working.activeOperator,
            skipReceipt: true
          });
        }
        added += 1;
      }
      if (!added) {
        return { abort: true, error: `Nenhum material novo importado (${skipped} duplicado(s) ou inválido(s)).` };
      }
      addAudit('Importação de catálogo CSV', `${added} material(is) importado(s) via planilha (${skipped} ignorado(s)).`);
      return { added, skipped };
    }, { requiredPermission: 'stock:admin' });

    if (!txRes.ok) {
      showToast(txRes.error, 'warn');
      return;
    }
    refreshCatalogs();
    renderAll();
    if (typeof renderOverview === 'function') renderOverview();
    if (typeof renderReports === 'function') renderReports();
    showToast(`Catálogo importado: ${txRes.result.added} novo(s), ${txRes.result.skipped} ignorado(s).`);
  }

  const UNIT_NORMALIZE_MAP = Object.freeze({
    unidade: 'Unidade', un: 'Unidade', und: 'Unidade',
    pacote: 'Pacote', pct: 'Pacote',
    caixa: 'Caixa', cx: 'Caixa',
    frasco: 'Frasco', fr: 'Frasco',
    ampola: 'Ampola', amp: 'Ampola',
    comprimido: 'Comprimido', cp: 'Comprimido', comp: 'Comprimido',
    rolo: 'Rolo', rl: 'Rolo',
    kit: 'Kit',
    par: 'Par',
    litro: 'Litro', lt: 'Litro', l: 'Litro'
  });

  function normalizeKanbanUnit(rawUnit) {
    const key = AlmoxCore.norm(rawUnit);
    if (!key) return 'Unidade';
    if (UNIT_NORMALIZE_MAP[key]) return UNIT_NORMALIZE_MAP[key];
    return key.charAt(0).toLocaleUpperCase('pt-BR') + key.slice(1);
  }

  function extractKanbanProducts(parsed) {
    const out = [];
    const seen = new Set();
    const pushProduct = (p, colMeta = null) => {
      if (!p || typeof p !== 'object') return;
      const name = String(p.nome || p.name || '').trim();
      const code = String(p.codigo || p.id || '').trim();
      if (!name) return;
      const dedupKey = `${AlmoxCore.norm(code)}::${AlmoxCore.norm(name)}`;
      if (seen.has(dedupKey)) return;
      seen.add(dedupKey);
      const ocDates = Array.isArray(p.pedidos?.OC)
        ? p.pedidos.OC.map(o => String(o?.data || '').trim()).filter(Boolean)
        : [];
      out.push({
        code,
        name,
        category: String(p.especie || p.category || '').trim(),
        unit: normalizeKanbanUnit(p.unidade || p.unit),
        quantity: Math.max(0, num(p.saldo ?? p.quantity ?? 0)),
        kanban: {
          tone: String(p.statusTone || colMeta?.tone || '').trim(),
          statusLabel: String(p.statusLabel || colMeta?.titulo || '').trim(),
          percentual: num(p.percentual),
          solicitacoes: num(p.solicitacoes),
          ordens: num(p.ordens),
          ocDates,
          syncedAt: new Date().toISOString()
        }
      });
    };

    const inspectNode = (node) => {
      if (!node) return;
      if (Array.isArray(node)) {
        node.forEach(inspectNode);
        return;
      }
      if (typeof node !== 'object') return;
      if (Array.isArray(node.props?.colunas)) {
        node.props.colunas.forEach(col => {
          (col?.produtos || []).forEach(p => pushProduct(p, col));
        });
      }
      if (Array.isArray(node.colunas)) {
        node.colunas.forEach(col => {
          (col?.produtos || []).forEach(p => pushProduct(p, col));
        });
      }
      if (Array.isArray(node.produtos)) {
        node.produtos.forEach(p => pushProduct(p, node));
      }
      if (node.nome && (node.codigo !== undefined || node.saldo !== undefined)) {
        pushProduct(node, null);
      }
    };

    inspectNode(parsed);
    return out;
  }

  function parseKanbanPayloadText(rawText) {
    const trimmed = String(rawText || '').trim();
    if (!trimmed) throw new Error('empty');
    try {
      return JSON.parse(trimmed);
    } catch {
      const blocks = [];
      let i = 0;
      const n = trimmed.length;
      while (i < n) {
        while (i < n && (/\s|,/.test(trimmed[i]))) i++;
        if (i >= n) break;
        const openChar = trimmed[i];
        if (openChar !== '{' && openChar !== '[') throw new Error('invalid');
        const closeChar = openChar === '{' ? '}' : ']';
        let depth = 0;
        let inStr = false;
        let escaped = false;
        const start = i;
        for (; i < n; i++) {
          const ch = trimmed[i];
          if (inStr) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inStr = false;
          } else {
            if (ch === '"') inStr = true;
            else if (ch === openChar) depth++;
            else if (ch === closeChar) {
              depth--;
              if (depth === 0) {
                blocks.push(JSON.parse(trimmed.slice(start, i + 1)));
                i++;
                break;
              }
            }
          }
        }
        if (depth !== 0) throw new Error('unbalanced');
      }
      if (!blocks.length) throw new Error('empty');
      return blocks;
    }
  }

  async function applyKanbanParsedPayload(parsed, options = {}) {
    const statusEl = $('kanbanImportStatus');
    const fromExtension = Boolean(options.fromExtension);
    const products = extractKanbanProducts(parsed);
    if (!products.length) {
      const msg = 'Nenhum produto encontrado no JSON informado (esperado props.colunas[].produtos).';
      showMsg(statusEl, msg, 'err');
      if (fromExtension) showToast(msg);
      return false;
    }

    await syncBeforeAction();
    const txRes = await Repository.transact('stock:sync-kanban', (working) => {
      let created = 0;
      let updated = 0;
      let unchanged = 0;

      for (const entry of products) {
        const match = (working.stockItems || []).find(x =>
          x && (
            (entry.code && x.code && AlmoxCore.norm(x.code) === AlmoxCore.norm(entry.code)) ||
            AlmoxCore.norm(x.name) === AlmoxCore.norm(entry.name)
          )
        );

        if (match) {
          if (entry.category && !match.category) match.category = entry.category;
          if (entry.code && !match.code) match.code = entry.code;
          match.kanban = entry.kanban;
          match.updatedAt = nowLabel();
          const delta = Math.round((entry.quantity - num(match.quantity)) * 1000) / 1000;
          if (Math.abs(delta) > 1e-6) {
            recordStockMovement({
              item: match,
              type: delta > 0 ? 'entry' : 'exit',
              quantity: Math.abs(delta),
              reason: `Sincronização Kanban (${entry.kanban.statusLabel || 'Saldo atualizado'})`,
              sourceType: 'kanban-sync',
              operator: working.activeOperator,
              skipReceipt: true
            });
            updated += 1;
          } else {
            unchanged += 1;
          }
        } else {
          const item = {
            id: CryptoService.randomId('st'),
            code: entry.code,
            name: entry.name,
            category: entry.category,
            unit: entry.unit,
            minimum: 0,
            location: '',
            quantity: Math.round(num(entry.quantity) * 1000) / 1000,
            active: true,
            kanban: entry.kanban,
            createdAt: nowLabel()
          };
          working.stockItems.unshift(item);
          created += 1;
        }
      }

      addAudit(
        'Sincronização Kanban',
        `Kanban ${fromExtension ? '(extensão) ' : ''}processado: ${created} novo(s), ${updated} saldo(s) ajustado(s), ${unchanged} mantido(s).`
      );
      return { created, updated, unchanged, total: products.length };
    }, { requiredPermission: 'stock:admin' });

    if (!txRes.ok) {
      showMsg(statusEl, txRes.error, 'err');
      if (fromExtension) showToast(txRes.error);
      return false;
    }

    refreshCatalogs();
    renderAll();
    if (typeof renderHistory === 'function') renderHistory();
    if (typeof renderOverview === 'function') renderOverview();
    if (typeof renderReports === 'function') renderReports();
    const { created, updated, unchanged } = txRes.result;
    showToast(`Kanban sincronizado${fromExtension ? ' via extensão' : ''}: ${created} novo(s), ${updated} atualizado(s), ${unchanged} igual(is).`);
    return true;
  }

  async function importKanbanJsonText(rawText) {
    const statusEl = $('kanbanImportStatus');
    let parsed;
    try {
      parsed = parseKanbanPayloadText(rawText);
    } catch {
      showMsg(statusEl, 'JSON inválido. Verifique se copiou a(s) resposta(s) completa(s) do Kanban.', 'err');
      return false;
    }
    return applyKanbanParsedPayload(parsed, { fromExtension: false });
  }

  function openKanbanImportModal() {
    const modal = $('kanbanImportModalBackdrop');
    if (!modal) return;
    const ta = $('kanbanJsonTextarea');
    const lbl = $('kanbanImportFileLabel');
    const snippetEl = $('kanbanCollectorSnippet');
    if (ta) ta.value = '';
    if (lbl) lbl.textContent = 'Nenhum arquivo selecionado';
    clearMsg($('kanbanImportStatus'));
    if (snippetEl && !snippetEl.textContent) {
      snippetEl.textContent =
`(async () => {
  const params = new URLSearchParams(location.search);
  if (!params.get('estoque')) params.set('estoque', '143');
  let inertiaVer = '';
  try { inertiaVer = JSON.parse(document.querySelector('[data-page]')?.dataset?.page || '{}').version || ''; } catch {}
  const headers = { 'X-Inertia': 'true', 'X-Requested-With': 'XMLHttpRequest', 'Accept': 'application/json' };
  if (inertiaVer) headers['X-Inertia-Version'] = inertiaVer;
  const pages = [];
  let page = 1, maxPage = 1;
  while (page <= maxPage) {
    params.set('pagina', String(page));
    const url = location.pathname + '?' + params.toString();
    const res = await fetch(url, { headers, credentials: 'include' });
    const data = await res.json();
    pages.push(data);
    maxPage = Math.max(maxPage, ...(data?.props?.colunas || []).map(c => Number(c.totalPaginas) || 1));
    console.log(\`Kanban coletado: página \${page}/\${maxPage}\`);
    page++;
    if (page <= maxPage) await new Promise(r => setTimeout(r, 150));
  }
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([JSON.stringify(pages)], { type: 'application/json' })),
    download: 'kanban_estoque.json'
  });
  a.click();
})();`;
    }
    modal.classList.remove('hidden');
    setTimeout(() => ta?.focus(), 40);
  }

  function closeKanbanImportModal() {
    $('kanbanImportModalBackdrop')?.classList.add('hidden');
  }

  function requestExtensionSync() {
    if (extensionState.inFlight) return;
    extensionState.inFlight = true;
    updateExtensionUi();
    showToast('Coletando páginas do Kanban via extensão...');
    clearTimeout(extensionState.syncTimeoutId);
    extensionState.syncTimeoutId = setTimeout(() => {
      if (!extensionState.inFlight) return;
      extensionState.inFlight = false;
      updateExtensionUi();
      openKanbanImportModal();
      showMsg($('kanbanImportStatus'), 'A extensão não respondeu a tempo. Verifique a aba do Kanban ou use o envio manual .json.', 'err');
    }, 30000);
    window.postMessage({ source: 'ALMOX_ADMIN', type: 'ALMOX_KANBAN_SYNC_REQUEST' }, '*');
  }

  window.addEventListener?.('message', event => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== 'ALMOX_KANBAN_EXTENSION') return;

    if (msg.type === 'EXTENSION_READY') {
      extensionState.connected = true;
      extensionState.hasKanbanTab = Boolean(msg.hasKanbanTab);
      updateExtensionUi();
      return;
    }

    if (msg.type === 'ALMOX_KANBAN_PROGRESS') {
      const statusEl = $('kanbanImportStatus');
      const modal = $('kanbanImportModalBackdrop');
      if (statusEl && modal && !modal.classList.contains('hidden')) {
        showMsg(statusEl, `Coletando páginas do Kanban: ${msg.done}/${msg.total}...`, 'ok');
      }
      return;
    }

    if (msg.type === 'ALMOX_KANBAN_SYNC_RESULT') {
      clearTimeout(extensionState.syncTimeoutId);
      extensionState.inFlight = false;
      updateExtensionUi();

      if (!msg.ok) {
        openKanbanImportModal();
        showMsg($('kanbanImportStatus'), msg.error || 'Falha na sincronização pela extensão.', 'err');
        return;
      }

      if (msg.payload) {
        if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) {
          extensionState.pendingPayload = msg.payload;
          showToast('Kanban coletado em segundo plano! Faça login para aplicar ao estoque.');
          return;
        }
        applyKanbanParsedPayload(msg.payload, { fromExtension: true }).then(ok => {
          if (ok) {
            flashSyncCompleted();
            closeKanbanImportModal();
          }
        });
      }
    }
  });

  window.postMessage?.({ source: 'ALMOX_ADMIN', type: 'ALMOX_KANBAN_PING' }, '*');

  $('stockKanbanBtn')?.addEventListener('click', () => {
    if (extensionState.connected && extensionState.hasKanbanTab) {
      requestExtensionSync();
      return;
    }
    if (extensionState.connected) {
      window.postMessage?.({ source: 'ALMOX_ADMIN', type: 'ALMOX_KANBAN_PING' }, '*');
    }
    openKanbanImportModal();
  });
  $('kanbanExtensionSyncBtn')?.addEventListener('click', requestExtensionSync);
  $('kanbanImportCancelBtn')?.addEventListener('click', closeKanbanImportModal);
  $('kanbanImportModalBackdrop')?.addEventListener('click', ev => {
    if (ev.target.id === 'kanbanImportModalBackdrop') closeKanbanImportModal();
  });
  $('kanbanImportFileBtn')?.addEventListener('click', () => $('kanbanImportFileInput')?.click());
  $('kanbanCopyCollectorBtn')?.addEventListener('click', async () => {
    const text = $('kanbanCollectorSnippet')?.textContent || '';
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast('Script coletor copiado! Cole no Console da aba do Kanban.');
    } catch {
      showMsg($('kanbanImportStatus'), 'Não foi possível copiar automaticamente; selecione o código acima e use Ctrl+C.', 'err');
    }
  });
  $('kanbanImportFileInput')?.addEventListener('change', async ev => {
    const files = Array.from(ev.target.files || []);
    if (!files.length) return;
    const lbl = $('kanbanImportFileLabel');
    if (lbl) lbl.textContent = files.length === 1 ? files[0].name : `${files.length} arquivos selecionados`;
    try {
      const contents = await Promise.all(files.map(file => file.text()));
      const ta = $('kanbanJsonTextarea');
      if (ta) {
        if (contents.length === 1) {
          ta.value = String(contents[0] || '');
        } else {
          const merged = [];
          for (const raw of contents) {
            const parsed = parseKanbanPayloadText(raw);
            if (Array.isArray(parsed)) merged.push(...parsed);
            else merged.push(parsed);
          }
          ta.value = JSON.stringify(merged);
        }
      }
      clearMsg($('kanbanImportStatus'));
    } catch {
      showMsg($('kanbanImportStatus'), 'Um ou mais arquivos selecionados não contêm JSON válido.', 'err');
    } finally {
      ev.target.value = '';
    }
  });
  $('kanbanImportConfirmBtn')?.addEventListener('click', async () => {
    const raw = $('kanbanJsonTextarea')?.value || '';
    const ok = await importKanbanJsonText(raw);
    if (ok) closeKanbanImportModal();
  });

  function exportCsv() {
    const rows = [['Código', 'Material', 'Categoria', 'Quantidade', 'Unidade', 'Estoque mínimo', 'Localização'], ...db.stockItems.filter(x => x.active !== false).map(x => [x.code, x.name, x.category, x.quantity, x.unit, x.minimum, x.location])];
    const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'estoque_almoxarifado.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const debouncedStockSearch = debounce(() => {
    stockItemsPager.reset();
    renderItems();
  }, 220);
  const debouncedMoveSearch = debounce(() => {
    stockMovesPager.reset();
    renderMovements();
  }, 220);

  $('stockItemForm').addEventListener('submit', saveItem);
  $('stockCancelEditBtn').addEventListener('click', resetForm);
  $('stockRegisterMoveBtn').addEventListener('click', registerMovement);
  $('stockExpandAllBtn')?.addEventListener('click', () => applyStockRevealMode(!stockRevealAllMode));
  applyStockRevealMode(stockRevealAllMode);

  $('stockCatalogViewToggle')?.addEventListener('click', event => {
    const btn = event.target.closest?.('button[data-catalog-view]');
    if (!btn) return;
    catalogViewMode = btn.dataset.catalogView === 'table' ? 'table' : 'list';
    $('stockCatalogViewToggle').querySelectorAll('button[data-catalog-view]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderItems();
  });

  $('stockMoveTypeSwitch')?.addEventListener('click', event => {
    const btn = event.target.closest?.('button[data-move-type]');
    if (!btn) return;
    const val = btn.dataset.moveType === 'exit' ? 'exit' : 'entry';
    if ($('stockMoveType')) $('stockMoveType').value = val;
    $('stockMoveTypeSwitch').querySelectorAll('button[data-move-type]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderMovePreview();
  });

  $('stockAlertFilterGroup')?.addEventListener('click', event => {
    const btn = event.target.closest?.('button[data-alert-filter]');
    if (!btn) return;
    activeAlertFilter = String(btn.dataset.alertFilter || '');
    $('stockAlertFilterGroup').querySelectorAll('button[data-alert-filter]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderAlerts();
  });

  $('stockMoveItem')?.addEventListener('change', renderMovePreview);
  $('stockMoveQty')?.addEventListener('input', renderMovePreview);

  ['stockCode', 'stockName', 'stockCategory', 'stockUnit', 'stockLocation', 'stockMinimum', 'stockInitialQty'].forEach(fid => {
    $(fid)?.addEventListener('input', renderRegisterPreview);
    $(fid)?.addEventListener('change', renderRegisterPreview);
  });

  $('stockSearch')?.addEventListener('input', debouncedStockSearch);
  $('stockCategoryFilter')?.addEventListener('change', () => {
    stockItemsPager.reset();
    renderItems();
  });
  $('stockStatusFilter')?.addEventListener('change', () => {
    stockItemsPager.reset();
    renderItems();
  });
  $('stockMoveItemSearch')?.addEventListener('input', debounce(() => {
    renderItemOptions();
    renderMovePreview();
  }, 150));
  $('stockShowKanbanMoves')?.addEventListener('change', () => {
    stockMovesPager.reset();
    renderMovements();
  });
  $('stockMovementSearch')?.addEventListener('input', debouncedMoveSearch);
  $('stockExportBtn')?.addEventListener('click', exportCsv);
  const stockImportInputEl = $('stockImportInput');
  $('stockImportBtn')?.addEventListener('click', () => stockImportInputEl?.click());
  stockImportInputEl?.addEventListener('change', ev => {
    const file = ev.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async e => {
      await importCatalogCsvText(e.target?.result || '');
      ev.target.value = '';
    };
    reader.readAsText(file, 'utf-8');
  });

  document.getElementById('stock')?.addEventListener('click', event => {
    const jumpBtn = event.target.closest?.('[data-stock-jump]');
    if (jumpBtn) {
      const target = jumpBtn.dataset.stockJump;
      if (target === 'items-oc') {
        stockSubTabs.activate('items');
        if ($('stockStatusFilter')) {
          $('stockStatusFilter').value = 'with-oc';
          stockItemsPager.reset();
          renderItems();
        }
      } else {
        stockSubTabs.activate(target);
      }
      return;
    }
    const panel = event.target.closest?.('.stock-intel-card.tv-panel');
    if (panel && !event.target.closest?.('button, a, select, input')) {
      document.querySelectorAll('#stock .tv-panel.is-pinned').forEach(p => {
        if (p !== panel) p.classList.remove('is-pinned');
      });
      panel.classList.toggle('is-pinned');
    }
  });

  $('stockItemsList')?.addEventListener('click', event => {
    const editBtn = event.target.closest?.('[data-stock-edit]');
    if (editBtn) { editItem(editBtn.dataset.stockEdit); return; }
    const restockBtn = event.target.closest?.('[data-stock-restock]');
    if (restockBtn) { goToRestock(restockBtn.dataset.stockRestock); return; }
    const drawerBtn = event.target.closest?.('[data-stock-drawer]');
    if (drawerBtn) { openStockItemDrawer(drawerBtn.dataset.stockDrawer); return; }
    const toggleBtn = event.target.closest?.('[data-catalog-toggle]');
    if (toggleBtn) {
      const cid = toggleBtn.dataset.catalogToggle;
      if (expandedCatalogIds.has(cid)) expandedCatalogIds.delete(cid);
      else expandedCatalogIds.add(cid);
      renderItems();
      return;
    }
    const row = event.target.closest?.('tr[data-stock-row]');
    if (row && !event.target.closest?.('button')) openStockItemDrawer(row.dataset.stockRow);
  });
  $('stockAlertsList')?.addEventListener('click', async event => {
    const restockBtn = event.target.closest?.('[data-stock-restock]');
    if (restockBtn) { goToRestock(restockBtn.dataset.stockRestock); return; }
    const dismissBtn = event.target.closest?.('[data-dismiss-batch]');
    if (dismissBtn) {
      const [product, batch] = String(dismissBtn.dataset.dismissBatch || '').split('::');
      if (!product || !batch) return;
      const res = await Repository.transact('stock:dismiss-batch', working => {
        working.dismissedBatches = Array.isArray(working.dismissedBatches) ? working.dismissedBatches : [];
        if (!working.dismissedBatches.some(d => AlmoxCore.norm(d.product) === AlmoxCore.norm(product) && AlmoxCore.norm(d.batch) === AlmoxCore.norm(batch))) {
          working.dismissedBatches.push({ product, batch, dismissedAt: new Date().toISOString(), by: working.activeOperator });
        }
        addAudit('Lote encerrado', `Lote ${batch} de "${product}" marcado como esgotado/baixado.`);
      }, { requiredPermission: 'stock:move' });
      if (!res.ok) {
        showToast(res.error, 'warn');
        return;
      }
      renderAll();
      if (typeof renderOverview === 'function') renderOverview();
      showToast(`Lote ${batch} marcado como esgotado.`);
    }
  });
  document.getElementById('detailDrawerFoot')?.addEventListener('click', event => {
    const editBtn = event.target.closest?.('[data-drawer-stock-edit]');
    if (editBtn) editItem(editBtn.dataset.drawerStockEdit);
    const restockBtn = event.target.closest?.('[data-drawer-stock-restock]');
    if (restockBtn) goToRestock(restockBtn.dataset.drawerStockRestock);
  });

  renderAll();
  return {
    renderStock: renderAll,
    stockIntegration: {
      num,
      fmt,
      isLowStock,
      isOutOfStock,
      getLowStockItems: lowItems,
      getOutOfStockItems: outOfStockItems,
      findStockItem,
      ensureUnitOption,
      openItemDrawer: openStockItemDrawer,
      formatStockHint,
      bindProductStockHint,
      confirmStockExitProceed,
      getSourceDeductedMap,
      validateStockExit,
      applyStockSourceMovements,
      reverseStockSourceMovements,
      openSubTab(name) { stockSubTabs.activate(name); }
    }
  };
})();
