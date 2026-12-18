const renderHandover = (() => {
  const $ = id => document.getElementById(id);
  const today = () => AlmoxCore.todayIso();
  const formatDate = value => {
    if (!value) return 'Data não informada';
    const parts = value.split('-');
    return parts.length === 3 ? parts[2] + '/' + parts[1] + '/' + parts[0] : value;
  };
  const isValidated = record => record.supervisorValidated === true || record.status === 'validated';
  const statusLabel = record => isValidated(record) ? 'Validada pelo supervisor' : 'Aguardando validação';
  const priorityTag = p => p === 'Alta' ? 'tag exp-err' : p === 'Atenção' ? 'tag pending' : 'tag done';

  const handoverPager = createListPager('handoverRecords', renderRecords, () => computeAdaptivePageSize('compact'));
  const handoverSubTabs = initSubTabs('handover');

  function saveHandoverDraft() {
    if (typeof DraftStore === 'undefined') return;
    DraftStore.save('handover', {
      date: $('handoverDate')?.value || '',
      shift: $('handoverShift')?.value || '12x36 Diurno',
      outgoing: $('handoverOutgoing')?.value || '',
      incoming: $('handoverIncoming')?.value || '',
      start: $('handoverStart')?.value || '',
      end: $('handoverEnd')?.value || '',
      priority: $('handoverPriority')?.value || 'Normal',
      notesReceived: $('handoverNotesReceived')?.value || '0',
      occurrences: $('handoverOccurrences')?.value || '',
      pendingTasks: $('handoverPendingTasks')?.value || '',
      stock: $('handoverStock')?.value || '',
      notes: $('handoverNotes')?.value || ''
    });
  }

  function renderHandoverReview() {
    const card = $('handoverReviewCard');
    if (!card) return;
    const date = formatDate($('handoverDate')?.value);
    const shift = $('handoverShift')?.value || '12x36';
    const outgoing = $('handoverOutgoing')?.value.trim() || '—';
    const incoming = $('handoverIncoming')?.value.trim() || 'Não definido';
    const start = $('handoverStart')?.value || '--:--';
    const end = $('handoverEnd')?.value || '--:--';
    const priority = $('handoverPriority')?.value || 'Normal';
    const nfs = Number($('handoverNotesReceived')?.value || 0);
    const occ = $('handoverOccurrences')?.value.trim();
    const pend = $('handoverPendingTasks')?.value.trim();
    const stk = $('handoverStock')?.value.trim();
    const notes = $('handoverNotes')?.value.trim();

    card.innerHTML = `
      <div class="section-subhead" style="margin-bottom:4px">
        <span>Revisão preliminar para encaminhamento</span>
        <span class="${priorityTag(priority)}">Prioridade: ${escapeHtml(priority)}</span>
      </div>
      <dl class="review-dl">
        <div><dt>Data / Escala</dt><dd>${escapeHtml(date)} · ${escapeHtml(shift)}</dd></div>
        <div><dt>Passa → Assume</dt><dd>${escapeHtml(outgoing)} → ${escapeHtml(incoming)}</dd></div>
        <div><dt>Horário / NFs</dt><dd>${escapeHtml(start)} às ${escapeHtml(end)} · ${nfs} NF(s)</dd></div>
      </dl>
      ${occ ? `<div class="muted"><b>Ocorrências:</b> ${escapeHtml(occ)}</div>` : ''}
      ${pend ? `<div class="muted"><b>Pendências:</b> ${escapeHtml(pend)}</div>` : ''}
      ${stk ? `<div class="muted"><b>Estoque:</b> ${escapeHtml(stk)}</div>` : ''}
      ${notes ? `<div class="muted"><b>Observações:</b> ${escapeHtml(notes)}</div>` : ''}
    `;
  }

  const handoverWizard = initWizard({
    rootId: 'handoverForm',
    validateStep(step) {
      if (step === 1) {
        const outgoing = $('handoverOutgoing').value.trim();
        if (!outgoing) {
          showMsg($('handoverMessage'), 'Informe quem está passando o plantão.', 'err');
          $('handoverOutgoing').focus();
          return false;
        }
        clearMsg($('handoverMessage'));
        return true;
      }
      if (step === 2) {
        const notesReceived = Number($('handoverNotesReceived').value);
        if (!Number.isInteger(notesReceived) || notesReceived < 0) {
          showMsg($('handoverMessage'), 'Informe uma quantidade válida de notas fiscais recebidas.', 'err');
          $('handoverNotesReceived').focus();
          return false;
        }
        clearMsg($('handoverMessage'));
        return true;
      }
      return true;
    },
    getSummaryHtml: () => {
      const date = formatDate($('handoverDate').value);
      const shift = $('handoverShift')?.value || '12x36';
      const outgoing = $('handoverOutgoing').value.trim();
      const priority = $('handoverPriority').value;
      const nfs = Number($('handoverNotesReceived').value || 0);
      return `<span><strong>${escapeHtml(date)}</strong> · ${escapeHtml(shift)}</span><span>Responsável: <b>${escapeHtml(outgoing)}</b></span><span>Prioridade: <b>${escapeHtml(priority)}</b> · ${nfs} NF(s)</span>`;
    },
    onStepChange: step => {
      if (step === 3) renderSystemSummary();
      if (step === 4 || step === 5) renderHandoverReview();
    }
  });

  function renderSystemSummary() {
    const box = $('handoverSystemSummary');
    if (!box) return;
    const snap = AlmoxCore.getSnapshot();
    const todaySnap = AlmoxCore.getSnapshot({ period: 'today' });
    const choices = [];

    if (snap.overdueLoans.length) {
      choices.push({
        target: 'pending',
        label: `[Automático · Crítico] ${snap.overdueLoans.length} empréstimo(s) atrasado(s): ${snap.overdueLoans.slice(0, 3).map(l => `${l.protocol} (${l.sector})`).join(', ')}`,
        text: '[Auto] Empréstimos atrasados: ' + snap.overdueLoans.map(l => `${l.protocol} (${l.sector})`).join('; ')
      });
    }
    if (snap.pendingErp.length) {
      choices.push({
        target: 'pending',
        label: `[Automático] ${snap.pendingErp.length} retirada(s) pendente(s) no ERP (${snap.pendingErp.slice(0, 3).map(w => w.protocol).join(', ')})`,
        text: '[Auto] Retiradas pendentes no ERP: ' + snap.pendingErp.map(w => `${w.protocol} (${w.sector})`).join('; ')
      });
    }
    const openNotOverdue = snap.openLoans.filter(l => !AlmoxCore.isLoanOverdue(l));
    if (openNotOverdue.length) {
      choices.push({
        target: 'pending',
        label: `[Automático] ${openNotOverdue.length} empréstimo(s) aguardando devolução (${openNotOverdue.slice(0, 3).map(l => l.protocol).join(', ')})`,
        text: '[Auto] Empréstimos em aberto: ' + openNotOverdue.map(l => `${l.protocol} (${l.sector})`).join('; ')
      });
    }
    if (snap.outStock.length || snap.lowStock.length) {
      choices.push({
        target: 'stock',
        label: `[Automático] Estoque crítico: ${snap.outStock.length} sem saldo · ${snap.lowStock.length} abaixo do mínimo`,
        text: [
          snap.outStock.length ? '[Auto] Sem saldo: ' + snap.outStock.map(i => `${i.code ? `#${i.code} ` : ''}${i.name}`).join('; ') : '',
          snap.lowStock.length ? '[Auto] Abaixo do mínimo: ' + snap.lowStock.map(i => `${i.code ? `#${i.code} ` : ''}${i.name} (${AlmoxCore.fmt(i.quantity)}/${AlmoxCore.fmt(i.minimum)} ${i.unit})`).join('; ') : ''
        ].filter(Boolean).join('\n')
      });
    }
    const fefoCritical = [...AlmoxCore.collectKnownBatches().values()]
      .flat()
      .filter(b => b.expiryState === 'expired' || b.expiryState === 'soon');
    if (fefoCritical.length) {
      choices.push({
        target: 'stock',
        label: `[Automático · FEFO] ${fefoCritical.length} lote(s) vencido(s) ou próximo(s) do vencimento`,
        text: '[Auto FEFO] ' + fefoCritical.slice(0, 6).map(b => `${b.product} (Lote ${b.batch} · ${b.expiry})`).join('; ')
      });
    }
    const kanbanWarnItems = (snap.activeStock || []).filter(i => {
      const t = String(i?.kanban?.tone || '').toLowerCase();
      return t === 'red' || t === 'yellow' || t === 'amber';
    });
    if (kanbanWarnItems.length) {
      choices.push({
        target: 'stock',
        label: `[Automático · Kanban] ${kanbanWarnItems.length} item(ns) em atenção no Kanban de Compras`,
        text: '[Auto Kanban] ' + kanbanWarnItems.slice(0, 6).map(i => `${i.code ? `#${i.code} ` : ''}${i.name} (${AlmoxCore.fmt(i.quantity)} ${i.unit}${i.kanban?.ordens ? ` · ${i.kanban.ordens} OC` : ''})`).join('; ')
      });
    }
    if (snap.latestHandover && String(snap.latestHandover.pendingTasks || '').trim()) {
      const inherited = String(snap.latestHandover.pendingTasks).trim().split('\n')[0].slice(0, 120);
      choices.push({
        target: 'pending',
        label: `[Herdado ${snap.latestHandover.protocol}] ${inherited}`,
        text: `[Herdado ${snap.latestHandover.protocol}] ${inherited}`
      });
    }

    const bkpsStatus = snap.bkpsReceipt ? `Última sincronização em ${new Date(snap.bkpsReceipt).toLocaleString('pt-BR')}` : 'Pasta bkps ainda não sincronizada nesta sessão';
    const prevH = snap.latestHandover;
    const prevValidated = prevH ? isValidated(prevH) : false;
    const curShiftWindow = `${$('handoverStart')?.value || '--:--'}–${$('handoverEnd')?.value || '--:--'}`;
    const curShift = ($('handoverShift')?.value || '12x36').trim();
    const curOutgoing = ($('handoverOutgoing')?.value || db.activeOperator || 'Operador').trim();

    box.innerHTML = `
      <div class="handover-summary-head">
        <div>
          <strong>Assistente Almox Core (Gerado automaticamente)</strong>
          <div class="muted">Hoje: ${todaySnap.totalOperations} mov. (${todaySnap.withdrawals.length} ret., ${todaySnap.loansOut.length + todaySnap.loansIn.length} emp.) · Backup: ${escapeHtml(bkpsStatus)}</div>
        </div>
        ${choices.length ? '<button type="button" class="secondary sm" data-action="fill-handover-alerts">Incluir selecionados</button>' : ''}
      </div>
      <div class="shift-continuity-rail" aria-label="Linha de continuidade do plantão">
        <div class="shift-node ${prevH && !prevValidated ? 'is-pending' : ''}">
          <span class="shift-node-kicker">Plantão anterior</span>
          <span class="shift-node-title">${prevH ? escapeHtml(prevH.protocol) : 'Sem registro'}</span>
          <span class="shift-node-sub">${prevH ? `${escapeHtml(prevH.outgoing || '-')} · ${prevValidated ? 'Validado' : 'Aguard. supervisor'}` : 'Primeiro turno registrado'}</span>
        </div>
        <div class="shift-node is-current">
          <span class="shift-node-kicker">Turno em fechamento</span>
          <span class="shift-node-title">${escapeHtml(curOutgoing)} · ${escapeHtml(curShift)}</span>
          <span class="shift-node-sub">${escapeHtml(curShiftWindow)} · ${choices.length} alerta(s) aberto(s)</span>
        </div>
        <div class="shift-node">
          <span class="shift-node-kicker">Próximo plantão</span>
          <span class="shift-node-title">${snap.overdueLoans.length ? `${snap.overdueLoans.length} crítico(s)` : 'Continuidade limpa'}</span>
          <span class="shift-node-sub">${snap.pendingErp.length} ERP · ${snap.openLoans.length} empréstimo(s)</span>
        </div>
      </div>
      ${choices.length ? `
        <div class="handover-alerts-picker">
          ${choices.map(c => `
            <label class="handover-alert-choice">
              <input type="checkbox" checked data-handover-alert-target="${escapeHtml(c.target)}" data-handover-alert-text="${escapeHtml(c.text)}">
              <span>${escapeHtml(c.label)}</span>
            </label>
          `).join('')}
        </div>
      ` : '<div class="muted">Nenhuma pendência aberta detectada pelo Almox Core neste momento.</div>'}
    `;
  }

  function fillFromSystemAlerts() {
    const checkboxes = [...document.querySelectorAll('#handoverSystemSummary input[type="checkbox"][data-handover-alert-target]:checked')];
    const pendingLines = [];
    const stockLines = [];

    if (checkboxes.length) {
      checkboxes.forEach(cb => {
        if (cb.dataset.handoverAlertTarget === 'stock') stockLines.push(cb.dataset.handoverAlertText);
        else pendingLines.push(cb.dataset.handoverAlertText);
      });
    } else {
      const snap = AlmoxCore.getSnapshot();
      if (snap.pendingErp.length) pendingLines.push('[Auto] Retiradas pendentes no ERP: ' + snap.pendingErp.map(w => `${w.protocol} (${w.sector})`).join('; '));
      if (snap.openLoans.length) pendingLines.push('[Auto] Empréstimos em aberto: ' + snap.openLoans.map(l => `${l.protocol} (${l.sector})`).join('; '));
      if (snap.lowStock.length) stockLines.push('[Auto] Abaixo do mínimo: ' + snap.lowStock.map(i => `${i.name} (${AlmoxCore.fmt(i.quantity)}/${AlmoxCore.fmt(i.minimum)} ${i.unit})`).join('; '));
      if (snap.outStock.length) stockLines.push('[Auto] Sem saldo: ' + snap.outStock.map(i => i.name).join('; '));
    }

    const appendUnique = (el, lines) => {
      if (!el || !lines.length) return;
      const existing = el.value.trim();
      const fresh = lines.filter(line => !existing.includes(line));
      if (!fresh.length) return;
      el.value = existing ? existing + '\n' + fresh.join('\n') : fresh.join('\n');
    };

    appendUnique($('handoverPendingTasks'), pendingLines);
    appendUnique($('handoverStock'), stockLines);
    saveHandoverDraft();
    handoverSubTabs.activate('new_handover');
    handoverWizard.goTo(3, { skipValidation: true });
    showMsg($('handoverMessage'), (pendingLines.length || stockLines.length)
      ? 'Resumo automático do Almox Core incluído (sem duplicar itens).'
      : 'Não há alertas selecionados para importar.', 'ok');
  }

  ['handoverDate', 'handoverShift', 'handoverOutgoing', 'handoverIncoming', 'handoverStart', 'handoverEnd', 'handoverPriority', 'handoverNotesReceived', 'handoverOccurrences', 'handoverPendingTasks', 'handoverStock', 'handoverNotes'].forEach(id => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('input', saveHandoverDraft);
    el.addEventListener('change', saveHandoverDraft);
  });

  let handoverIdempotencyKey = Repository.newIdempotencyKey('plt');

  function resetForm() {
    handoverIdempotencyKey = Repository.newIdempotencyKey('plt');
    $('handoverForm').reset();
    $('handoverDate').value = today();
    $('handoverShift').value = '12x36 Diurno';
    $('handoverOutgoing').value = db.activeOperator || '';
    if ($('handoverIncoming')) $('handoverIncoming').value = '';
    $('handoverPriority').value = 'Normal';
    $('handoverNotesReceived').value = '0';
    handoverWizard.reset();
    clearMsg($('handoverMessage'));
  }

  function renderStats() {
    const records = db.shiftHandovers || [];
    const pending = records.filter(x => !isValidated(x));
    const validated = records.length - pending.length;
    $('handoverTotal').textContent = records.length;
    $('handoverPending').textContent = pending.length;
    $('handoverReceived').textContent = validated;
    $('handoverUrgent').textContent = pending.filter(x => x.priority === 'Alta').length;
    const badge = $('handoverOpenBadge');
    badge.hidden = pending.length === 0;
    badge.textContent = pending.length + ' pendente' + (pending.length === 1 ? '' : 's');
  }

  function openHandoverDrawer(id) {
    const r = (db.shiftHandovers || []).find(x => x.id === id);
    if (!r) return;
    const validated = isValidated(r);
    const fields = [
      ['Ocorrências do plantão', r.occurrences],
      ['Pendências para o próximo plantão', r.pendingTasks],
      ['Materiais / estoque', r.stock],
      ['Observações adicionais', r.notes]
    ].filter(x => x[1]);

    openDrawer({
      title: `${r.protocol} · Passagem (${r.shift || '12x36'})`,
      subtitleHtml: `<span class="${priorityTag(r.priority)}">${escapeHtml(r.priority || 'Normal')}</span> <span class="tag ${validated ? 'done' : 'pending'}">${statusLabel(r)}</span>`,
      bodyHtml: `
        <dl class="drawer-dl">
          <div><dt>Data</dt><dd>${escapeHtml(formatDate(r.date))}</dd></div>
          <div><dt>Passado por</dt><dd>${escapeHtml(r.outgoing)}</dd></div>
          ${r.incoming ? `<div><dt>Assume o turno</dt><dd>${escapeHtml(r.incoming)}</dd></div>` : ''}
          <div><dt>Horário</dt><dd>${escapeHtml(r.start || '--:--')} às ${escapeHtml(r.end || '--:--')}</dd></div>
          <div><dt>Notas fiscais</dt><dd>${Number(r.notesReceived || 0)} NF(s)</dd></div>
        </dl>
        ${fields.map(([lbl, val]) => `<div class="review-card"><div class="muted" style="font-weight:700">${escapeHtml(lbl)}</div><div style="white-space:pre-wrap">${escapeHtml(val)}</div></div>`).join('') || '<p class="muted">Sem ocorrências adicionais registradas.</p>'}
        <div class="audit-box">${validated ? `Validada por <b>${escapeHtml(r.validatedBy || 'Supervisor')}</b> em ${escapeHtml(r.validatedAt || '-')}` : 'Aguardando conferência do supervisor.'}</div>
      `,
      actionsHtml: `
        ${!validated ? `<button type="button" class="primary sm" data-handover-validate="${escapeHtml(r.id)}">Validar como supervisor</button>` : ''}
        <button type="button" class="secondary sm" data-handover-print="${escapeHtml(r.id)}">Imprimir passagem</button>
      `
    });
  }

  function renderRecords() {
    const query = $('handoverSearch').value.trim().toLocaleLowerCase('pt-BR');
    const filter = $('handoverFilter').value;
    const records = (db.shiftHandovers || []).filter(r => {
      if (filter === 'validated' && !isValidated(r)) return false;
      if (filter === 'pending' && isValidated(r)) return false;
      return !query || [r.protocol, r.outgoing, r.incoming, r.shift, r.occurrences, r.pendingTasks, r.stock, r.notes, r.notesReceived].join(' ').toLocaleLowerCase('pt-BR').includes(query);
    }).sort((a, b) => parseBrOrIsoDate(b.createdAt) - parseBrOrIsoDate(a.createdAt));

    const countPill = document.getElementById('handoverTableCountPill');
    if (countPill) countPill.textContent = `${records.length} ${records.length === 1 ? 'registro' : 'registros'}`;

    if (!records.length) {
      $('handoverRecords').innerHTML = renderEmptyState('Nenhuma passagem de plantão encontrada.');
      return;
    }

    const page = handoverPager.slicePage(records);
    $('handoverRecords').innerHTML = `
      <div class="data-grid-scroll">
        <table class="data-grid" aria-label="Histórico de passagens de plantão">
          <thead>
            <tr>
              <th>Protocolo</th>
              <th>Data / Turno</th>
              <th>Responsável</th>
              <th>Prioridade</th>
              <th>Validação</th>
              <th class="grid-actions-cell no-print">Ações</th>
            </tr>
          </thead>
          <tbody>
            ${page.visible.map(r => {
              const validated = isValidated(r);
              return `
                <tr data-handover-open="${escapeHtml(r.id)}">
                  <td><span class="protocol">${escapeHtml(r.protocol)}</span></td>
                  <td>
                    <div class="grid-cell-main">${escapeHtml(formatDate(r.date))}</div>
                    <div class="grid-cell-sub">${escapeHtml(r.start || '--:--')}–${escapeHtml(r.end || '--:--')} · ${Number(r.notesReceived || 0)} NF(s)</div>
                  </td>
                  <td>${escapeHtml(r.outgoing)}</td>
                  <td><span class="${priorityTag(r.priority)}">${escapeHtml(r.priority || 'Normal')}</span></td>
                  <td><span class="tag ${validated ? 'done' : 'pending'}">${validated ? `Validada (${escapeHtml(r.validatedBy || 'Sup.')})` : 'Pendente'}</span></td>
                  <td class="grid-actions-cell no-print">
                    <div class="row-menu-wrap">
                      ${!validated ? `<button type="button" class="primary sm" data-handover-validate="${escapeHtml(r.id)}">Validar</button>` : ''}
                      <button type="button" class="secondary sm" data-handover-print="${escapeHtml(r.id)}">Imprimir</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${handoverPager.pageFooterHtml(page, 'passagens')}
    `;
  }

  function renderAll() {
    renderStats();
    renderSystemSummary();
    renderRecords();
  }

  function withSupervisorValidation(onValid) {
    runWithPin(
      'Selecione o operador responsável pela validação. É necessário possuir perfil Supervisor.',
      confirmedName => {
        const supervisor = db.users.find(user => user.name === confirmedName && user.active !== false);
        if (!supervisor || supervisor.role !== 'Supervisor') {
          alert('Validação não realizada. Selecione um operador cadastrado com perfil Supervisor.');
          return;
        }
        onValid(confirmedName);
      },
      null,
      { requiredPermission: 'handover:validate' }
    );
  }

  function archiveHandover(record) {
    if (!record) return;
    const validated = isValidated(record);
    const fields = [
      ['Notas fiscais recebidas', String(Number(record.notesReceived || 0))],
      ['Ocorrências do plantão', record.occurrences],
      ['Pendências para o próximo plantão', record.pendingTasks],
      ['Materiais em falta / reposição / estoque', record.stock],
      ['Observações adicionais', record.notes]
    ].filter(item => item[1] !== undefined && item[1] !== null && item[1] !== '');
    const html = '<h1 style="color:#075b3b;font-size:21px">Passagem de Plantão · ' + escapeHtml(record.protocol) + '</h1>' +
      '<div style="padding:12px;border:1px solid #d5e0da;border-radius:8px;background:#f1f6f3">' +
      '<b>Data:</b> ' + formatDate(record.date) + ' · <b>Escala:</b> ' + escapeHtml(record.shift || '12x36') + ' · <b>Horário:</b> ' + escapeHtml(record.start || '--:--') + ' às ' + escapeHtml(record.end || '--:--') +
      '<br><b>Passado por:</b> ' + escapeHtml(record.outgoing) + (record.incoming ? ' · <b>Assume:</b> ' + escapeHtml(record.incoming) : '') +
      '<br><b>Prioridade:</b> ' + escapeHtml(record.priority || 'Normal') + '</div>' +
      fields.map(item => '<h2 style="font-size:14px;margin:16px 0 4px">' + item[0] + '</h2><p style="white-space:pre-wrap;line-height:1.45;margin:0 0 8px">' + escapeHtml(item[1]) + '</p>').join('') +
      '<div style="margin-top:14px;padding:10px;border:1px solid #d5e0da;border-radius:8px">' +
      (validated
        ? 'Validada por <b>' + escapeHtml(record.validatedBy || 'Supervisor') + '</b> em ' + escapeHtml(record.validatedAt || 'data não informada')
        : 'Aguardando validação do supervisor') +
      '</div><p style="margin-top:30px">Assinatura de quem passou: ______________________________<br><br>Assinatura do supervisor: ____________________________</p>';
    return saveReceiptHtml({ module: 'passagem-de-plantao', record, title: 'Comprovante de passagem de plantão', html });
  }

  async function persistRecord(validatedBy = null) {
    const outgoing = $('handoverOutgoing').value.trim();
    const notesReceived = Number($('handoverNotesReceived').value);
    const payload = {
      date: $('handoverDate').value,
      shift: $('handoverShift')?.value || '12x36 Diurno',
      outgoing,
      incoming: ($('handoverIncoming')?.value || '').trim(),
      start: $('handoverStart').value,
      end: $('handoverEnd').value,
      priority: $('handoverPriority').value,
      notesReceived,
      occurrences: $('handoverOccurrences').value.trim(),
      pendingTasks: $('handoverPendingTasks').value.trim(),
      stock: $('handoverStock').value.trim(),
      notes: $('handoverNotes').value.trim()
    };

    const check = ValidationService.validateHandoverInput(payload);
    if (!check.ok) {
      showMsg($('handoverMessage'), check.errors[0], 'err');
      return;
    }
    if (!validatedBy) await syncBeforeAction();

    const txRes = await Repository.transact('handover:save', (working) => {
      const records = working.shiftHandovers || (working.shiftHandovers = []);
      const protocol = nextProtocol('PLT', records);
      const record = {
        id: CryptoService.randomId('plt'),
        protocol,
        ...payload,
        supervisorValidated: Boolean(validatedBy),
        status: validatedBy ? 'validated' : 'pending',
        validatedBy: validatedBy || '',
        validatedAt: validatedBy ? new Date().toLocaleString('pt-BR') : '',
        createdAt: new Date().toISOString(),
        createdBy: working.activeOperator
      };
      records.unshift(record);
      addAudit('Passagem de plantão registrada', protocol + ' · 12x36 · ' + outgoing);
      if (validatedBy) addAudit('Passagem de plantão validada', protocol + ' validada por ' + validatedBy, validatedBy);
      return record;
    }, {
      idempotencyKey: handoverIdempotencyKey,
      requiredPermission: validatedBy ? 'handover:validate' : 'handover:write',
      actorOverride: validatedBy || db.activeOperator
    });

    if (!txRes.ok) {
      showMsg($('handoverMessage'), txRes.error, 'err');
      return;
    }

    const record = txRes.result;
    if (typeof DraftStore !== 'undefined') DraftStore.clear('handover');
    resetForm();
    renderAll();
    if (typeof renderReports === 'function') renderReports();
    if (typeof renderOverview === 'function') renderOverview();
    if (record) archiveHandover(record);
    showMsg($('handoverMessage'), 'Passagem ' + (record?.protocol || '') + ' salva com sucesso' + (validatedBy ? ' e validada pelo supervisor.' : '. Aguardando validação do supervisor.'));
    showToast(`Passagem ${record?.protocol || ''} registrada.`);
  }

  function save(event) {
    event.preventDefault();
    if ($('handoverSupervisorCheck').checked) {
      withSupervisorValidation(name => persistRecord(name));
    } else {
      persistRecord();
    }
  }

  function validateRecord(id) {
    const existing = (db.shiftHandovers || []).find(x => x.id === id);
    if (!existing || isValidated(existing)) return;
    withSupervisorValidation(async (name) => {
      const txRes = await Repository.transact('handover:validate', (working) => {
        const record = (working.shiftHandovers || []).find(x => x.id === id);
        if (!record || isValidated(record)) return { abort: true, error: 'Passagem já validada ou não encontrada.' };
        record.supervisorValidated = true;
        record.status = 'validated';
        record.validatedBy = name;
        record.validatedAt = new Date().toLocaleString('pt-BR');
        addAudit('Passagem de plantão validada', record.protocol + ' validada por ' + name, name);
        return record;
      }, { requiredPermission: 'handover:validate', actorOverride: name });

      if (!txRes.ok) {
        showToast(txRes.error, 'warn');
        return;
      }

      closeDrawer();
      renderAll();
      if (typeof renderReports === 'function') renderReports();
      if (typeof renderOverview === 'function') renderOverview();
      archiveHandover(txRes.result);
      showToast(`Passagem ${txRes.result.protocol} validada.`);
    });
  }

  function printRecord(id) {
    const r = (db.shiftHandovers || []).find(x => x.id === id);
    if (!r) return;
    const fields = [
      ['Quantidade de notas fiscais recebidas', String(Number(r.notesReceived || 0))],
      ['Ocorrências do plantão', r.occurrences],
      ['Pendências para o próximo plantão', r.pendingTasks],
      ['Materiais em falta / reposição / estoque', r.stock],
      ['Observações adicionais', r.notes]
    ].filter(x => x[1]);
    const validated = isValidated(r);
    const validationText = validated
      ? 'Validada por ' + escapeHtml(r.validatedBy || 'Supervisor') + ' em ' + escapeHtml(r.validatedAt || 'data não informada')
      : 'Aguardando validação do supervisor';
    const w = window.open('', '_blank', 'width=900,height=700');
    if (!w) {
      alert('Permita a abertura de janelas para imprimir a passagem.');
      return;
    }
    w.document.write('<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>' + escapeHtml(r.protocol) + '</title><style>body{font:14px Arial,sans-serif;color:#17251e;margin:32px}h1{color:#075b3b;font-size:22px}h2{font-size:15px;margin:18px 0 5px}p{white-space:pre-wrap;line-height:1.5}.meta{background:#f1f6f3;padding:12px;border:1px solid #d5e0da;border-radius:8px}.validation{margin-top:14px;padding:10px;background:#f7faf8;border:1px solid #d5e0da;border-radius:8px}@media print{button{display:none}}</style></head><body><h1>Passagem de Plantão · ' + escapeHtml(r.protocol) + '</h1><div class="meta"><b>Data:</b> ' + formatDate(r.date) + ' · <b>Escala:</b> ' + escapeHtml(r.shift || '12x36') + ' · <b>Horário:</b> ' + escapeHtml(r.start || '--:--') + ' às ' + escapeHtml(r.end || '--:--') + '<br><b>Passado por:</b> ' + escapeHtml(r.outgoing) + (r.incoming ? ' · <b>Assume:</b> ' + escapeHtml(r.incoming) : '') + '<br><b>Prioridade:</b> ' + escapeHtml(r.priority || 'Normal') + '</div>' + fields.map(x => '<h2>' + x[0] + '</h2><p>' + escapeHtml(x[1]) + '</p>').join('') + '<div class="validation">' + validationText + '</div><p style="margin-top:35px">Assinatura de quem passou: ____________________________<br><br>Assinatura de quem assumiu / supervisor: ____________________________</p><script>window.onload=()=>window.print();<\/script></body></html>');
    w.document.close();
  }

  function exportCsv() {
    const records = db.shiftHandovers || [];
    const rows = [['Protocolo', 'Data', 'Escala', 'Passado por', 'Assume', 'Início', 'Fim', 'Prioridade', 'Notas fiscais recebidas', 'Ocorrências', 'Pendências', 'Estoque', 'Observações', 'Status', 'Validado por', 'Validado em'],
      ...records.map(r => [r.protocol, formatDate(r.date), r.shift || '12x36', r.outgoing, r.incoming || '', r.start, r.end, r.priority, Number(r.notesReceived || 0), r.occurrences, r.pendingTasks, r.stock, r.notes, statusLabel(r), r.validatedBy, r.validatedAt])];
    const csv = rows.map(row => row.map(value => '"' + String(value ?? '').replace(/"/g, '""') + '"').join(';')).join('\r\n');
    const blob = new Blob(['\ufeff' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'passagem_plantao_almoxarifado.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  const debouncedSearch = debounce(() => {
    handoverPager.reset();
    renderRecords();
  }, 220);

  window.fillHandoverAlerts = fillFromSystemAlerts;
  $('handoverForm').addEventListener('submit', save);
  $('handoverClearBtn').addEventListener('click', () => {
    if (typeof DraftStore !== 'undefined') DraftStore.clear('handover');
    resetForm();
  });
  $('handoverSearch').addEventListener('input', debouncedSearch);
  $('handoverFilter').addEventListener('change', () => {
    handoverPager.reset();
    renderRecords();
  });
  $('handoverExportBtn').addEventListener('click', exportCsv);

  $('handoverRecords').addEventListener('click', event => {
    const v = event.target.closest?.('[data-handover-validate]');
    if (v) { validateRecord(v.dataset.handoverValidate); return; }
    const p = event.target.closest?.('[data-handover-print]');
    if (p) { printRecord(p.dataset.handoverPrint); return; }
    const row = event.target.closest?.('tr[data-handover-open]');
    if (row && !event.target.closest?.('button')) openHandoverDrawer(row.dataset.handoverOpen);
  });
  document.getElementById('detailDrawerFoot')?.addEventListener('click', event => {
    const v = event.target.closest?.('[data-handover-validate]');
    if (v) validateRecord(v.dataset.handoverValidate);
    const p = event.target.closest?.('[data-handover-print]');
    if (p) printRecord(p.dataset.handoverPrint);
  });

  resetForm();
  renderAll();
  return Object.assign(renderAll, {
    openHistoryTab() { handoverSubTabs.activate('history_handover'); }
  });
})();
