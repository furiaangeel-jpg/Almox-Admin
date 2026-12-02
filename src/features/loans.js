const {
  renderLoanOutItems,
  renderLoanInItems,
  renderLoansOut,
  renderLoansInTab,
  getLoanOutDraftItems,
  removeLoanOutItem,
  removeLoanInItem,
  selectLoanReference,
} = (() => {
  let loanOutItems = [];
  let loanInItems = [];
  let editingLoanId = null;

  document.getElementById('loanSameAsRequester').addEventListener('click', () => {
    const req = document.getElementById('loanRequester').value.trim();
    if (req) document.getElementById('loanReceiver').value = req;
  });

  function renderLoanOutItems(highlightIndex = -1) {
    const el = document.getElementById('loanItemList');
    if (!loanOutItems.length) {
      el.innerHTML = '<p class="muted">Nenhum item adicionado à saída de empréstimo.</p>';
      return;
    }
    el.innerHTML = loanOutItems.map((it, i) => `
      <div class="item-row${i === highlightIndex ? ' recent-change' : ''}">
        <div>
          <strong>${escapeHtml(it.product)}</strong> — ${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}
          <div class="item-meta">
            ${it.batch ? `<span class="tag">Lote/Pat.: ${escapeHtml(it.batch)}</span>` : ''}
            ${it.expiry ? `<span class="tag">Validade: ${escapeHtml(it.expiry)}</span>` : ''}
          </div>
        </div>
        <button type="button" class="danger sm" data-action="remove-loan-out-item" data-value="${i}">Remover</button>
      </div>
    `).join('');
  }

  function removeLoanOutItem(idx) {
    loanOutItems.splice(idx, 1);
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

    const catalogItem = (db.stockItems || []).find(item => item.active !== false &&
      String(item.name || '').trim().toLocaleLowerCase('pt-BR') === product.toLocaleLowerCase('pt-BR'));
    loanOutItems.push({
      product,
      catalogItemId: catalogItem?.id || null,
      quantity,
      unit: catalogItem?.unit || unitEl.value,
      batch: batchEl.value.trim(),
      expiry: expEl.value
    });
    clearMsg(msgEl);
    prodEl.value = '';
    qtyEl.value = '1';
    batchEl.value = '';
    expEl.value = '';
    prodEl.focus();
    renderLoanOutItems(loanOutItems.length - 1);
  }

  document.getElementById('loanAddItem').addEventListener('click', addLoanOutItem);
  document.getElementById('loanEntryBox').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addLoanOutItem();
    }
  });

  function resetLoanOutForm() {
    editingLoanId = null;
    document.getElementById('loanEditBanner').classList.add('hidden');
    document.getElementById('loanFormTitle').textContent = 'Saída de empréstimo (material / medicamento)';
    document.getElementById('loanRequester').value = '';
    document.getElementById('loanReceiver').value = '';
    document.getElementById('loanSector').value = '';
    document.getElementById('loanStorekeeper').value = db.activeOperator;
    document.getElementById('loanExpectedReturn').value = '';
    document.getElementById('loanReason').value = 'Empréstimo temporário entre setores';
    document.getElementById('loanNotes').value = '';
    loanOutItems = [];
    renderLoanOutItems();
  }

  document.getElementById('clearLoan').addEventListener('click', () => {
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
    const sector = document.getElementById('loanSector').value;
    const storekeeper = document.getElementById('loanStorekeeper').value.trim();

    if (!db.activeOperator || !db.users.some(user => user.name === db.activeOperator && user.active !== false)) {
      showMsg(msgEl, 'Cadastre e selecione um operador antes de registrar a saída.', 'err');
      return;
    }
    if (!requester || !receiver || !sector || !storekeeper) {
      showMsg(msgEl, 'Preencha todos os campos obrigatórios (*).', 'err');
      return;
    }
    if (!loanOutItems.length) {
      showMsg(msgEl, 'Adicione pelo menos um item à saída de empréstimo.', 'err');
      return;
    }

    runWithPin('Confirme seu PIN para registrar esta saída de empréstimo.', (confirmedOp) => {
      const nowStr = new Date().toLocaleString('pt-BR');
      let proto;
      if (editingLoanId) {
        const idx = db.loansOut.findIndex(l => l.id === editingLoanId);
        if (idx !== -1) {
          proto = db.loansOut[idx].protocol;
          db.loansOut[idx] = {
            ...db.loansOut[idx],
            requester,
            receiver,
            sector,
            storekeeper,
            expectedReturn: document.getElementById('loanExpectedReturn').value,
            reason: document.getElementById('loanReason').value,
            notes: document.getElementById('loanNotes').value.trim(),
            items: [...loanOutItems],
            updatedAt: nowStr,
            updatedBy: confirmedOp
          };
          addAudit('Edição de empréstimo', `Protocolo ${proto} atualizado`, confirmedOp);
        }
      } else {
        proto = nextProtocol('EMP', db.loansOut);
        db.loansOut.unshift({
          id: 'l_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          protocol: proto,
          createdAt: nowStr,
          createdBy: confirmedOp,
          requester,
          receiver,
          sector,
          storekeeper,
          expectedReturn: document.getElementById('loanExpectedReturn').value,
          reason: document.getElementById('loanReason').value,
          notes: document.getElementById('loanNotes').value.trim(),
          items: [...loanOutItems],
          movementType: 'out'
        });
        addAudit('Saída de empréstimo', `Protocolo ${proto} registrado — Empresa solicitante: ${sector}`, confirmedOp);
      }

      saveDb();
      refreshCatalogs();
      resetLoanOutForm();
      showMsg(msgEl, `Empréstimo ${proto} salvo com sucesso!`, 'ok');
      const savedLoan = db.loansOut.find(loan => loan.protocol === proto);
      renderLoansOut(savedLoan?.id);
      renderLoansInTab();
      renderReports();
      saveVoucherPdf(savedLoan || null, 'loan_out', 'loan_out');
      if (shouldPrint) {
        triggerVoucherPrint(savedLoan || null, 'loan_out', 'loan_out');
      }
    });
  }

  document.getElementById('saveLoan').addEventListener('click', () => persistLoanOut(false));
  document.getElementById('saveLoanAndPrint').addEventListener('click', () => persistLoanOut(true));

  function renderLoanInItems(highlightIndex = -1) {
    const el = document.getElementById('loanInItemList');
    if (!loanInItems.length) {
      el.innerHTML = '<p class="muted">Nenhum item adicionado à entrada de empréstimo.</p>';
      return;
    }
    el.innerHTML = loanInItems.map((it, i) => `
      <div class="item-row${i === highlightIndex ? ' recent-change' : ''}">
        <div>
          <strong>${escapeHtml(it.product)}</strong> — ${escapeHtml(it.quantity)} ${escapeHtml(it.unit)}
          <div class="item-meta">
            ${it.batch ? `<span class="tag">Lote/Pat.: ${escapeHtml(it.batch)}</span>` : ''}
            <span class="tag">${escapeHtml(it.condition)}</span>
          </div>
        </div>
        <button type="button" class="danger sm" data-action="remove-loan-in-item" data-value="${i}">Remover</button>
      </div>
    `).join('');
  }

  function removeLoanInItem(idx) {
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

    const catalogItem = (db.stockItems || []).find(item => item.active !== false &&
      String(item.name || '').trim().toLocaleLowerCase('pt-BR') === product.toLocaleLowerCase('pt-BR'));
    loanInItems.push({
      product,
      catalogItemId: catalogItem?.id || null,
      quantity,
      unit: catalogItem?.unit || unitEl.value,
      batch: batchEl.value.trim(),
      condition: condEl.value
    });
    clearMsg(msgEl);
    prodEl.value = '';
    qtyEl.value = '1';
    batchEl.value = '';
    prodEl.focus();
    renderLoanInItems(loanInItems.length - 1);
  }

  document.getElementById('loanInAddItem').addEventListener('click', addLoanInItem);
  document.getElementById('loanInEntryBox').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addLoanInItem();
    }
  });

  document.getElementById('clearLoanInBtn').addEventListener('click', () => {
    document.getElementById('loanInOrigin').value = '';
    document.getElementById('loanInReceiver').value = db.activeOperator;
    document.getElementById('loanInSector').value = '';
    document.getElementById('loanInRefProtocol').value = '';
    renderLoanReference();
    document.getElementById('loanInNotes').value = '';
    loanInItems = [];
    renderLoanInItems();
    clearMsg(document.getElementById('loanInMessage'));
  });

  document.getElementById('saveLoanInBtn').addEventListener('click', () => {
    const msgEl = document.getElementById('loanInMessage');
    const origin = document.getElementById('loanInOrigin').value.trim();
    const receiver = document.getElementById('loanInReceiver').value.trim();
    const sector = document.getElementById('loanInSector').value;
    const refProtocol = document.getElementById('loanInRefProtocol').value.trim();

    if (!db.activeOperator || !db.users.some(user => user.name === db.activeOperator && user.active !== false)) {
      showMsg(msgEl, 'Cadastre e selecione um operador antes de registrar a entrada.', 'err');
      return;
    }
    if (!origin || !receiver || !sector) {
      showMsg(msgEl, 'Preencha Origem, Quem recebeu e Setor vinculado (*).', 'err');
      return;
    }
    if (!loanInItems.length) {
      showMsg(msgEl, 'Adicione pelo menos um item à entrada de empréstimo.', 'err');
      return;
    }

    runWithPin('Confirme seu PIN para registrar esta entrada de empréstimo.', (confirmedOp) => {
      const nowStr = new Date().toLocaleString('pt-BR');
      const proto = nextProtocol('ENT', db.loansIn);
      const savedEntry = {
        id: 'li_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        protocol: proto,
        createdAt: nowStr,
        createdBy: confirmedOp,
        origin,
        receiver,
        sector,
        refProtocol,
        notes: document.getElementById('loanInNotes').value.trim(),
        items: [...loanInItems]
      };
      db.loansIn.unshift(savedEntry);

      addAudit('Entrada de empréstimo', `Protocolo ${proto} registrado (${sector})`, confirmedOp);
      saveDb();
      refreshCatalogs();
      document.getElementById('loanInOrigin').value = '';
      document.getElementById('loanInSector').value = '';
      document.getElementById('loanInRefProtocol').value = '';
      document.getElementById('loanInNotes').value = '';
      loanInItems = [];
      renderLoanInItems();
      showMsg(msgEl, `Entrada ${proto} registrada com sucesso!`, 'ok');
      renderLoansOut();
      renderLoansInTab();
      renderReports();
      saveVoucherPdf(savedEntry, 'loan_in', 'history');
    });
  });

  function parseLoanDate(value) {
    const match = String(value || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
    if (!match) return 0;
    return new Date(Number(match[3]), Number(match[2]) - 1, Number(match[1]),
      Number(match[4] || 0), Number(match[5] || 0), Number(match[6] || 0)).getTime();
  }

  function setLoanView(view) {
    document.querySelectorAll('.loan-view').forEach(section => {
      section.classList.toggle('hidden', section.id !== view);
    });
    document.querySelectorAll('[data-loan-view]').forEach(button => {
      const active = button.dataset.loanView === view;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    if (view === 'loan_history') renderLoanUnified();
    if (view === 'loan_in') renderLoanReference();
  }

  document.querySelectorAll('[data-loan-view]').forEach(button => {
    button.addEventListener('click', () => setLoanView(button.dataset.loanView));
  });

  function renderLoanReference() {
    const input = document.getElementById('loanInRefProtocol');
    const summary = document.getElementById('loanReferenceSummary');
    const protocol = input.value.trim().toUpperCase();
    const match = protocol && db.loansOut.find(loan =>
      String(loan.protocol || '').toUpperCase() === protocol);
    summary.hidden = !match;
    summary.innerHTML = match ? '<strong>' + escapeHtml(match.protocol) + '</strong> · ' +
      escapeHtml(match.sector) + '<ul>' + (match.items || []).map(item =>
        '<li>' + escapeHtml(item.product) + ' — ' + escapeHtml(item.quantity) +
        ' ' + escapeHtml(item.unit) + '</li>').join('') + '</ul>' : '';
  }

  document.getElementById('loanInRefProtocol').addEventListener('input', renderLoanReference);

  function selectLoanReference(id) {
    const loan = db.loansOut.find(record => record.id === id);
    if (!loan) return;
    document.getElementById('loanInRefProtocol').value = loan.protocol;
    renderLoanReference();
    setLoanView('loan_in');
    document.getElementById('loanInRefProtocol').focus();
  }

  function renderLoanUnified(highlightId) {
    const container = document.getElementById('loanUnifiedRecords');
    if (!container) return;
    const query = (document.getElementById('loanUnifiedSearch').value || '').trim().toLocaleLowerCase('pt-BR');
    const type = document.getElementById('loanUnifiedType').value || 'all';
    const records = [
      ...db.loansOut.map(record => ({ record, type: 'out' })),
      ...db.loansIn.map(record => ({ record, type: 'in' }))
    ].filter(entry => type === 'all' || entry.type === type)
      .filter(entry => {
        const record = entry.record;
        const terms = [
          record.protocol, record.refProtocol, record.requester, record.receiver,
          record.origin, record.sector, record.storekeeper, record.reason, record.notes,
          ...(record.items || []).map(item => [item.product, item.batch, item.condition].join(' '))
        ];
        return !query || terms.join(' ').toLocaleLowerCase('pt-BR').includes(query);
      })
      .sort((a, b) => {
        const timeA = Number(a.record.createdAtEpoch) || parseLoanDate(a.record.createdAt);
        const timeB = Number(b.record.createdAtEpoch) || parseLoanDate(b.record.createdAt);
        return timeB - timeA;
      });

    if (!records.length) {
      container.innerHTML = '<p class="section-empty">Nenhuma movimentação encontrada.</p>';
      return;
    }

    container.innerHTML = records.map(entry => {
      const record = entry.record;
      const outgoing = entry.type === 'out';
      const kind = outgoing ? 'Saída' : 'Entrada';
      const people = outgoing
        ? '<div><b>Solicitante:</b> ' + escapeHtml(record.requester) + '</div>' +
          '<div><b>Recebedor:</b> ' + escapeHtml(record.receiver) + '</div>' +
          '<div><b>Almoxarife:</b> ' + escapeHtml(record.storekeeper) + '</div>' +
          '<div><b>Motivo:</b> ' + escapeHtml(record.reason || 'Não informado') + '</div>' +
          (record.expectedReturn ? '<div><b>Previsão informada:</b> ' + escapeHtml(record.expectedReturn) + '</div>' : '')
        : '<div><b>Origem:</b> ' + escapeHtml(record.origin) + '</div>' +
          '<div><b>Recebido por:</b> ' + escapeHtml(record.receiver) + '</div>';
      const items = (record.items || []).map(item =>
        '<li><b>' + escapeHtml(item.product) + '</b> — ' + escapeHtml(item.quantity) +
        ' ' + escapeHtml(item.unit) +
        (item.batch ? ' · Lote/Pat.: ' + escapeHtml(item.batch) : '') +
        (!outgoing && item.condition ? ' · ' + escapeHtml(item.condition) : '') +
        '</li>').join('');
      return '<article class="record loan-transaction' +
        (record.id === highlightId ? ' recent-change' : '') + '">' +
        '<div class="record-head"><div class="record-heading">' +
        '<span class="protocol">' + escapeHtml(record.protocol) + '</span>' +
        '<span class="tag ' + (outgoing ? 'loan-out-tag' : 'loan-in-tag') + '">' + kind + '</span>' +
        '<span class="tag">' + escapeHtml(record.sector || '') + '</span>' +
        (record.refProtocol ? '<span class="tag">Referência: ' + escapeHtml(record.refProtocol) + '</span>' : '') +
        '</div><span class="muted">' + escapeHtml(record.createdAt || '') + '</span></div>' +
        '<div class="record-grid">' + people + '</div><ul>' + items + '</ul>' +
        (record.notes ? '<p class="muted"><b>Observações:</b> ' + escapeHtml(record.notes) + '</p>' : '') +
        (outgoing ? '<div class="record-actions no-print"><button type="button" class="secondary sm" data-action="print-loan-out" data-value="' +
          escapeHtml(record.id) + '">Imprimir comprovante</button></div>' : '') +
        '</article>';
    }).join('');
  }

  document.getElementById('loanUnifiedSearch').addEventListener('input', () => renderLoanUnified());
  document.getElementById('loanUnifiedType').addEventListener('change', () => renderLoanUnified());

  function renderLoansOut(highlightId) {
    renderLoanUnified(highlightId);
  }

  function renderLoansInTab() {
    renderLoanUnified();
  }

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
    selectLoanReference,
  };
})();
