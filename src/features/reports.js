const {
  renderReports,
  updateBadgesAndAlerts,
} = (() => {
  initSubTabs('reports');

  function countBadge(count, singular, plural) {
    return `${count} ${count === 1 ? singular : plural}`;
  }

  function buildTemporalSeries(items, period) {
    const validTs = (items || []).filter(ts => Number.isFinite(ts) && ts > 0);
    const now = new Date();

    if (period === 'today') {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const labels = ['00h–06h', '06h–12h', '12h–18h', '18h–24h'];
      const buckets = labels.map((label, idx) => ({ key: `t_${idx}`, label, value: 0 }));
      validTs.forEach(ts => {
        if (ts < startOfDay) return;
        const h = new Date(ts).getHours();
        const slot = Math.min(3, Math.floor(h / 6));
        buckets[slot].value += 1;
      });
      return buckets;
    }

    if (period === '7d') {
      const buckets = [];
      const map = new Map();
      for (let i = 6; i >= 0; i -= 1) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
        const entry = { key, label, value: 0 };
        buckets.push(entry);
        map.set(key, entry);
      }
      validTs.forEach(ts => {
        const d = new Date(ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const b = map.get(key);
        if (b) b.value += 1;
      });
      return buckets;
    }

    if (period === '30d') {
      // Cobre integralmente todos os 30 dias em 10 blocos de 3 dias sem descartar registros dos dias 15 a 30.
      const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
      const buckets = [];
      for (let b = 9; b >= 0; b -= 1) {
        const startD = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (b * 3 + 2));
        const endD = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (b * 3), 23, 59, 59, 999);
        const lbl = `${String(startD.getDate()).padStart(2, '0')}/${String(startD.getMonth() + 1).padStart(2, '0')}`;
        buckets.push({ start: startD.getTime(), end: Math.min(endD.getTime(), todayEnd), label: lbl, value: 0 });
      }
      validTs.forEach(ts => {
        const match = buckets.find(b => ts >= b.start && ts <= b.end);
        if (match) match.value += 1;
      });
      return buckets;
    }

    // Período "Todo histórico" (''): cobre integralmente minTs..hoje/maxTs sem descartar nenhum registro.
    if (!validTs.length) return [];
    const minTs = Math.min(...validTs);
    const maxTs = Math.max(...validTs);
    const minDay = new Date(new Date(minTs).getFullYear(), new Date(minTs).getMonth(), new Date(minTs).getDate());
    const maxDay = new Date(new Date(maxTs).getFullYear(), new Date(maxTs).getMonth(), new Date(maxTs).getDate());
    const todayDay = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const endAnchor = maxDay.getTime() > todayDay.getTime() ? maxDay : todayDay;
    const fullSpanDays = Math.max(1, Math.round((endAnchor.getTime() - minDay.getTime()) / 86400000) + 1);

    if (fullSpanDays <= 12) {
      const daysCount = Math.max(7, fullSpanDays);
      const effectiveStart = new Date(endAnchor.getFullYear(), endAnchor.getMonth(), endAnchor.getDate() - (daysCount - 1));
      const buckets = [];
      const map = new Map();
      for (let i = 0; i < daysCount; i += 1) {
        const d = new Date(effectiveStart.getFullYear(), effectiveStart.getMonth(), effectiveStart.getDate() + i);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
        const entry = { key, label, value: 0 };
        buckets.push(entry);
        map.set(key, entry);
      }
      validTs.forEach(ts => {
        const d = new Date(ts);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const b = map.get(key);
        if (b) b.value += 1;
      });
      return buckets;
    }

    if (fullSpanDays <= 180) {
      const bucketCount = Math.min(12, Math.max(6, Math.ceil(fullSpanDays / 7)));
      const rangeEndMs = endAnchor.getTime() + 86400000;
      const bucketMs = Math.ceil((rangeEndMs - minDay.getTime()) / bucketCount);
      const buckets = Array.from({ length: bucketCount }, (_, idx) => {
        const start = minDay.getTime() + idx * bucketMs;
        const sd = new Date(start);
        return {
          start,
          end: start + bucketMs - 1,
          label: `${String(sd.getDate()).padStart(2, '0')}/${String(sd.getMonth() + 1).padStart(2, '0')}`,
          value: 0
        };
      });
      validTs.forEach(ts => {
        const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((ts - minDay.getTime()) / bucketMs)));
        buckets[idx].value += 1;
      });
      return buckets;
    }

    const monthMap = new Map();
    validTs.sort((a, b) => a - b).forEach(ts => {
      const d = new Date(ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      const label = `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`;
      const cur = monthMap.get(key) || { key, label, value: 0 };
      cur.value += 1;
      monthMap.set(key, cur);
    });
    return [...monthMap.values()].slice(-12);
  }

  function renderReportEmpty(title, subtitle = '') {
    return `
      <div class="ops-table-empty-center">
        <div class="ops-table-empty-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10"/><path d="M12 20V4"/><path d="M6 20v-6"/></svg>
        </div>
        <strong>${escapeHtml(title)}</strong>
        ${subtitle ? `<span>${escapeHtml(subtitle)}</span>` : ''}
      </div>
    `;
  }

  function renderReports() {
    const period = document.getElementById('reportsPeriod')?.value || '';
    const snap = AlmoxCore.getSnapshot({ period });

    const pendingCount = snap.pendingErp.length;
    const openLoansCount = snap.openLoans.length;
    const overdueCount = snap.overdueLoans.length;
    const totalMovements = snap.totalOperations;

    animateMetricValue(document.getElementById('statTotal'), snap.withdrawals.length);
    for (const [id, count] of [['statPending', pendingCount], ['statLoansOpen', openLoansCount]]) {
      const value = document.getElementById(id);
      if (!value) continue;
      animateMetricValue(value, count);
      const card = value.parentElement;
      card.classList.toggle('is-warn', count > 0);
      card.classList.toggle('is-ok', count === 0);
    }
    animateMetricValue(document.getElementById('statItems'), totalMovements);

    const breakdownEl = document.getElementById('statItemsBreakdown');
    if (breakdownEl) {
      breakdownEl.textContent = `${snap.withdrawals.length} ret. · ${snap.loansOut.length + snap.loansIn.length} emp. · ${snap.stockMovements.length} est.`;
    }

    const lowCount = snap.lowStock.length;
    const zeroCount = snap.outStock.length;
    const lowStockEl = document.getElementById('statLowStock');
    if (lowStockEl) {
      animateMetricValue(lowStockEl, lowCount);
      const lowCard = document.getElementById('statLowStockCard');
      if (lowCard) {
        lowCard.classList.toggle('is-warn', lowCount > 0 || zeroCount > 0);
        lowCard.classList.toggle('is-ok', lowCount === 0 && zeroCount === 0);
      }
    }

    const pendingHandovers = snap.pendingHandovers.length;
    const totalAlerts = pendingCount + openLoansCount + lowCount + zeroCount + pendingHandovers;
    const heroHeadline = document.getElementById('heroShiftHeadline');
    const heroSubtitle = document.getElementById('heroShiftSubtitle');
    if (heroHeadline && heroSubtitle) {
      heroHeadline.textContent = totalAlerts === 0
        ? 'Operação do período sem pendências abertas'
        : `${totalAlerts} ponto${totalAlerts === 1 ? '' : 's'} de atenção no período`;
      heroSubtitle.textContent = `${pendingCount} retirada(s) pendente(s) · ${openLoansCount} empréstimo(s) em aberto · ${lowCount + zeroCount} alerta(s) de estoque.`;
    }

    const tsAll = [
      ...snap.withdrawals.map(r => parseBrOrIsoDate(r.createdAt)),
      ...snap.loansOut.map(r => parseBrOrIsoDate(r.createdAt)),
      ...snap.loansIn.map(r => parseBrOrIsoDate(r.createdAt)),
      ...snap.stockMovements.map(r => parseBrOrIsoDate(r.createdAt || r.date))
    ];
    const temporalEl = document.getElementById('reportTemporalChart');
    if (temporalEl) {
      temporalEl.innerHTML = renderTemporalSvgChart(buildTemporalSeries(tsAll, period), 'Sem movimentações no período selecionado.');
    }

    const cadenceEl = document.getElementById('reportCadenceMatrix');
    if (cadenceEl) {
      const validCadenceTs = tsAll.filter(ts => Number.isFinite(ts) && ts > 0);
      if (validCadenceTs.length < 3) {
        cadenceEl.innerHTML = `<div class="muted">Volume insuficiente para mapa de cadência (&lt; 3 registros no período).</div>`;
      } else {
        let morning = 0;
        let afternoon = 0;
        let night = 0;
        const weekdays = [0, 0, 0, 0, 0, 0, 0];
        const dayNames = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
        validCadenceTs.forEach(ts => {
          const d = new Date(ts);
          const h = d.getHours();
          if (h >= 6 && h < 12) morning += 1;
          else if (h >= 12 && h < 18) afternoon += 1;
          else night += 1;
          weekdays[d.getDay()] += 1;
        });
        const maxDay = Math.max(1, ...weekdays);
        cadenceEl.innerHTML = `
          <div class="overview-sub-title">Cadência por turno e dia da semana</div>
          <div class="cadence-grid">
            <div class="cadence-pill"><span>Manhã (06–12h)</span><strong>${morning}</strong></div>
            <div class="cadence-pill"><span>Tarde (12–18h)</span><strong>${afternoon}</strong></div>
            <div class="cadence-pill"><span>Noite (18–06h)</span><strong>${night}</strong></div>
          </div>
          <div class="cadence-weekdays" aria-label="Movimentações por dia da semana">
            ${dayNames.map((nm, idx) => `
              <div class="cadence-day ${weekdays[idx] === maxDay && weekdays[idx] > 0 ? 'is-peak' : ''}">
                <span>${nm}</span>
                <b>${weekdays[idx]}</b>
              </div>
            `).join('')}
          </div>
        `;
      }
    }

    const donutEl = document.getElementById('reportDonutChart');
    if (donutEl && typeof renderOperationDonutSvg === 'function') {
      donutEl.innerHTML = renderOperationDonutSvg([
        { label: 'Retiradas (SAI)', value: snap.withdrawals.length, toneCls: 'tone-sai' },
        { label: 'Empréstimos (EMP)', value: snap.loansOut.length, toneCls: 'tone-emp' },
        { label: 'Devoluções (ENT)', value: snap.loansIn.length, toneCls: 'tone-ent' },
        { label: 'Estoque (EST)', value: snap.stockMovements.length, toneCls: 'tone-est' }
      ], totalMovements, 'Sem movimentações no período.');
    }

    const bySector = new Map();
    const addSectorCount = (sec, kind) => {
      const key = String(sec || 'Não informado').trim();
      const entry = bySector.get(key) || { total: 0, withdrawals: 0, loans: 0 };
      entry.total += 1;
      if (kind === 'withdrawal') entry.withdrawals += 1;
      if (kind === 'loan') entry.loans += 1;
      bySector.set(key, entry);
    };
    snap.withdrawals.forEach(w => addSectorCount(w.sector, 'withdrawal'));
    snap.loansOut.forEach(l => addSectorCount(l.sector, 'loan'));
    const entries = [...bySector].sort((a, b) => b[1].total - a[1].total);
    const maxVal = entries[0]?.[1].total || 1;
    document.getElementById('sectorBars').innerHTML = entries.length
      ? entries.slice(0, 8).map(([sec, data]) => {
        const detail = data.withdrawals && data.loans
          ? `${data.total} (${data.withdrawals} ret. · ${data.loans} emp.)`
          : data.loans && !data.withdrawals ? `${data.total} (empréstimo)` : `${data.total}`;
        return `
          <div class="bar-row">
            <div class="bar-head"><span>${escapeHtml(sec)}</span><b>${escapeHtml(detail)}</b></div>
            <div class="bar-track"><div class="bar-fill" style="width:${Math.round((data.total / maxVal) * 100)}%"></div></div>
          </div>
        `;
      }).join('')
      : renderEmptyState('Sem dados de saídas por setor neste período.');

    const loansBody = document.getElementById('reportLoansBody');
    if (loansBody) {
      if (!snap.loansOut.length && !snap.loansIn.length) {
        loansBody.innerHTML = `<div class="bento-card ops-table-card spotlight-card"><div class="bento-head bento-head--mov"><span>Relatório de Empréstimos</span></div><div class="bento-content ops-table-body">${renderReportEmpty('Sem empréstimos registrados neste período.', 'As movimentações externas aparecerão aqui conforme o período selecionado.')}</div></div>`;
      } else {
        const returnedCount = snap.completedLoans.length;
        const unitMap = new Map();
        snap.loansOut.forEach(l => unitMap.set(l.sector || '-', (unitMap.get(l.sector || '-') || 0) + 1));
        const topUnits = [...unitMap].sort((a, b) => b[1] - a[1]).slice(0, 6);
        const unitMax = topUnits[0]?.[1] || 1;
        loansBody.innerHTML = `
          <div class="ops-kpi-strip">
            <div class="ops-kpi-card"><span class="ops-kpi-label">Saídas (EMP)</span><strong class="ops-kpi-val">${snap.loansOut.length}</strong></div>
            <div class="ops-kpi-card ${openLoansCount > 0 ? 'is-warn' : 'is-ok'}"><span class="ops-kpi-label">Em aberto</span><strong class="ops-kpi-val">${openLoansCount}</strong></div>
            <div class="ops-kpi-card ${overdueCount > 0 ? 'is-err' : 'is-ok'}"><span class="ops-kpi-label">Em atraso</span><strong class="ops-kpi-val">${overdueCount}</strong></div>
            <div class="ops-kpi-card is-ok"><span class="ops-kpi-label">Concluídos / Entradas</span><strong class="ops-kpi-val">${returnedCount} / ${snap.loansIn.length}</strong></div>
          </div>
          <div class="report-cols ops-bento-fill">
            <div class="bento-card ops-table-card spotlight-card">
              <div class="bento-head bento-head--mov">
                <span>Unidades Solicitantes</span>
                <span class="tag bento-head-pill">${topUnits.length} unidades</span>
              </div>
              <div class="bento-content overview-pane-scroll">
                ${topUnits.length ? topUnits.map(([u, count]) => `
                  <div class="bar-row">
                    <div class="bar-head"><span>${escapeHtml(u)}</span><b>${count}</b></div>
                    <div class="bar-track"><div class="bar-fill is-secondary" style="width:${Math.round((count / unitMax) * 100)}%"></div></div>
                  </div>
                `).join('') : renderReportEmpty('Sem saídas externas neste período.')}
              </div>
            </div>
            <div class="bento-card ops-table-card spotlight-card">
              <div class="bento-head bento-head--amber">
                <span>Ciclo de Empréstimos em Aberto</span>
                <span class="tag bento-head-pill">${snap.openLoans.length} em aberto</span>
              </div>
              <div class="bento-content data-grid-scroll">
                ${snap.openLoans.length ? `
                  <table class="data-grid">
                    <thead><tr><th>Código</th><th>Unidade</th><th>Previsão</th><th>Situação</th></tr></thead>
                    <tbody>
                      ${snap.openLoans.slice(0, 8).map(l => {
                        const life = AlmoxCore.getLoanLifecycleState(l);
                        const shortProto = typeof formatShortProtocol === 'function' ? formatShortProtocol(l.protocol) : l.protocol;
                        return `
                          <tr>
                            <td><span class="protocol-pill">${escapeHtml(shortProto)}</span></td>
                            <td>${escapeHtml(l.sector)}</td>
                            <td class="muted">${escapeHtml(l.expectedReturn || 'Sem prev.')}</td>
                            <td><span class="tag ${life.tagCls}">${escapeHtml(life.label)} (${life.progressPct}%)</span></td>
                          </tr>
                        `;
                      }).join('')}
                    </tbody>
                  </table>
                ` : renderReportEmpty('Todos os empréstimos do período foram devolvidos.')}
              </div>
            </div>
          </div>
        `;
      }
    }

    const stockBody = document.getElementById('reportStockBody');
    if (stockBody) {
      if (!snap.activeStock.length && !snap.stockMovements.length) {
        stockBody.innerHTML = `<div class="bento-card ops-table-card spotlight-card"><div class="bento-head bento-head--mov"><span>Relatório de Estoque</span></div><div class="bento-content ops-table-body">${renderReportEmpty('Sem materiais ou movimentações de estoque no período.')}</div></div>`;
      } else {
        const opMoves = snap.stockMovements.filter(m => m.sourceType !== 'kanban-init');
        const entriesQty = opMoves.filter(m => m.type === 'entry').length;
        const exitsQty = opMoves.filter(m => m.type === 'exit').length;
        const critical = [...snap.outStock, ...snap.lowStock.filter(x => !AlmoxCore.isOutOfStock(x))];
        const withOcCount = snap.activeStock.filter(x => Number(x?.kanban?.ordens || 0) > 0).length;
        const exitsByMaterial = new Map();
        snap.stockMovements.filter(m => m.type === 'exit' && m.sourceType !== 'kanban-init').forEach(m => {
          const unit = m.unit || 'Unidade';
          const linked = typeof stockIntegration?.findStockItem === 'function'
            ? stockIntegration.findStockItem(m.itemName, m.itemId)
            : null;
          const key = `${AlmoxCore.norm(m.itemName)}::${AlmoxCore.norm(unit)}`;
          const cur = exitsByMaterial.get(key) || {
            name: m.itemName,
            code: linked?.code || '',
            unit,
            qty: 0,
            count: 0,
            currentQty: linked ? AlmoxCore.num(linked.quantity) : null,
            ordens: Number(linked?.kanban?.ordens || 0)
          };
          cur.qty += AlmoxCore.num(m.quantity);
          cur.count += 1;
          exitsByMaterial.set(key, cur);
        });
        const topExits = [...exitsByMaterial.values()].sort((a, b) => b.qty - a.qty).slice(0, 8);
        stockBody.innerHTML = `
          <div class="ops-kpi-strip">
            <div class="ops-kpi-card"><span class="ops-kpi-label">Materiais ativos</span><strong class="ops-kpi-val">${snap.activeStock.length}</strong></div>
            <div class="ops-kpi-card ${zeroCount > 0 ? 'is-err' : 'is-ok'}"><span class="ops-kpi-label">Sem saldo</span><strong class="ops-kpi-val">${zeroCount}</strong></div>
            <div class="ops-kpi-card"><span class="ops-kpi-label">Em pedido (OC)</span><strong class="ops-kpi-val">${withOcCount}</strong></div>
            <div class="ops-kpi-card"><span class="ops-kpi-label">Entradas / Saídas</span><strong class="ops-kpi-val">${entriesQty} / ${exitsQty}</strong></div>
          </div>
          <div class="report-cols ops-bento-fill">
            <div class="bento-card ops-table-card spotlight-card">
              <div class="bento-head bento-head--amber">
                <span>Itens Críticos ou Abaixo do Mínimo</span>
                <span class="tag bento-head-pill">${critical.length} alerta(s)</span>
              </div>
              <div class="bento-content data-grid-scroll">
                ${critical.length ? `
                  <table class="data-grid">
                    <thead><tr><th>Código</th><th>Material</th><th>Saldo</th><th>Mínimo</th><th>Situação</th></tr></thead>
                    <tbody>
                      ${critical.slice(0, 10).map(item => `
                        <tr>
                          <td><span class="protocol-pill">${escapeHtml(item.code || '—')}</span></td>
                          <td><b>${escapeHtml(item.name)}</b></td>
                          <td>${AlmoxCore.fmt(item.quantity)} ${escapeHtml(item.unit)}</td>
                          <td class="muted">${AlmoxCore.fmt(item.minimum)} ${escapeHtml(item.unit)}</td>
                          <td><span class="tag ${AlmoxCore.isOutOfStock(item) ? 'exp-err' : 'pending'}">${AlmoxCore.isOutOfStock(item) ? 'Sem saldo' : 'Abaixo do mínimo'}</span></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                ` : renderReportEmpty('Estoque saudável — nenhum item abaixo do mínimo.')}
              </div>
            </div>
            <div class="bento-card ops-table-card spotlight-card">
              <div class="bento-head bento-head--act">
                <span>Saídas por Material × Saldo Atual</span>
                <span class="tag bento-head-pill">${topExits.length} materiais</span>
              </div>
              <div class="bento-content overview-pane-scroll">
                ${topExits.length ? `
                  <table class="data-grid">
                    <thead><tr><th>Material</th><th>Saído</th><th>Saldo atual / OC</th></tr></thead>
                    <tbody>
                      ${topExits.map(ex => `
                        <tr>
                          <td>${ex.code ? `<span class="protocol-pill">${escapeHtml(ex.code)}</span> ` : ''}<b>${escapeHtml(ex.name)}</b><div class="grid-cell-sub">${ex.count} movimentação(ões)</div></td>
                          <td><span class="tag">${AlmoxCore.fmt(ex.qty)} ${escapeHtml(ex.unit)}</span></td>
                          <td>${ex.currentQty !== null ? `<b>${AlmoxCore.fmt(ex.currentQty)} ${escapeHtml(ex.unit)}</b>` : '<span class="muted">—</span>'}${ex.ordens ? ` <span class="tag">${ex.ordens} OC</span>` : ''}</td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                ` : renderReportEmpty('Sem saídas operacionais de estoque no período.', 'Cada item exibe sua própria unidade, sem soma entre unidades distintas.')}
              </div>
            </div>
          </div>
        `;
      }
    }

    const latestHandover = snap.latestHandover;
    const latestHandoverProto = latestHandover && typeof formatShortProtocol === 'function'
      ? formatShortProtocol(latestHandover.protocol)
      : latestHandover?.protocol;
    const latestHandoverText = latestHandover
      ? `${latestHandoverProto} · ${latestHandover.outgoing} · ${Number(latestHandover.notesReceived || 0)} NF(s) (${(latestHandover.supervisorValidated || latestHandover.status === 'validated') ? 'Validada' : 'Pendente validação'})`
      : 'Nenhuma passagem registrada';

    document.getElementById('shiftSummary').innerHTML = `
      <dl class="shift-rows">
        <div><dt>Retiradas pendentes no ERP</dt><dd>${pendingCount}</dd></div>
        <div><dt>Empréstimos aguardando devolução</dt><dd>${openLoansCount}${overdueCount ? ` (${overdueCount} atrasado${overdueCount === 1 ? '' : 's'})` : ''}</dd></div>
        <div><dt>Alertas de estoque</dt><dd>${lowCount} abaixo do mínimo · ${zeroCount} sem saldo</dd></div>
        <div><dt>Passagens aguardando validação</dt><dd>${pendingHandovers}</dd></div>
        <div><dt>Última passagem de plantão</dt><dd>${escapeHtml(latestHandoverText)}</dd></div>
        <div><dt>Última gravação em bkps</dt><dd>${snap.bkpsReceipt ? escapeHtml(new Date(snap.bkpsReceipt).toLocaleString('pt-BR')) : 'Sem cópia confirmada'}</dd></div>
        <div><dt>Último download JSON registrado</dt><dd>${escapeHtml(db.lastBackupAt || 'Nenhum')}</dd></div>
        <div><dt>Operador ativo</dt><dd>${escapeHtml(db.activeOperator)}</dd></div>
      </dl>
    `;
  }

  document.getElementById('reportsPeriod')?.addEventListener('change', renderReports);

  function updateBadgesAndAlerts() {
    const pendingCount = (db.withdrawals || []).filter(w => w.status !== 'done').length;
    const openLoansCount = (db.loansOut || []).filter(l => l.status === 'open').length;
    for (const [id, count, singular, plural] of [
      ['pendingBadge', pendingCount, 'pendente', 'pendentes'],
      ['openLoansBadge', openLoansCount, 'aberto', 'abertos'],
      ['openLoansInBadge', openLoansCount, 'aberto', 'abertos']
    ]) {
      const badge = document.getElementById(id);
      if (!badge) continue;
      badge.textContent = countBadge(count, singular, plural);
      badge.hidden = count === 0;
    }

    const alertEl = document.getElementById('backupAlert');
    const totalRegs = (db.withdrawals?.length || 0) + (db.loansOut?.length || 0) + (db.loansIn?.length || 0) + (db.stockMovements?.length || 0);
    if (alertEl && !db.lastBackupAt && !AlmoxCore.readBackupReceipt() && totalRegs >= 5) {
      document.getElementById('backupAlertText').textContent = `Você já possui ${totalRegs} registros salvos e ainda não realizou backup.`;
      alertEl.classList.remove('hidden');
    } else if (alertEl) {
      alertEl.classList.add('hidden');
    }
  }

  return {
    renderReports,
    updateBadgesAndAlerts,
  };
})();
