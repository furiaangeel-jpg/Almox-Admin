const {
  triggerVoucherPrint,
  printRecordVoucher,
  saveVoucherPdf,
} = (() => {
  let activePrintRecord = null;
  let activePrintType = 'withdrawal'; // 'withdrawal' | 'loan_out' | 'loan_in'
  let activePrintTwoCopies = null;
  let pendingPrintRequest = null;

  function shouldPrintTwoCopies(sourceContext = 'withdrawal') {
    if (typeof activePrintTwoCopies === 'boolean') return activePrintTwoCopies;
    if (sourceContext === 'history') {
      const cb = document.getElementById('historyTwoCopies');
      return cb ? !!cb.checked : true;
    }
    return sourceContext === 'loan_out';
  }

  const CODE39_MAP = Object.freeze({
    '0': 'nnnwwnwnn', '1': 'wnnwnnnnw', '2': 'nnwwnnnnw', '3': 'wnwwnnnnn',
    '4': 'nnnwwnnnw', '5': 'wnnwwnnnn', '6': 'nnwwwnnnn', '7': 'nnnwnnwnw',
    '8': 'wnnwnnwnn', '9': 'nnwwnnwnn', 'A': 'wnnnnwnnw', 'B': 'nnwnnwnnw',
    'C': 'wnwnnwnnn', 'D': 'nnnnwwnnw', 'E': 'wnnnwwnnn', 'F': 'nnwnwwnnn',
    'G': 'nnnnnwwnw', 'H': 'wnnnnwwnn', 'I': 'nnwnnwwnn', 'J': 'nnnnwwwnn',
    'K': 'wnnnnnnww', 'L': 'nnwnnnnww', 'M': 'wnwnnnnwn', 'N': 'nnnnwnnww',
    'O': 'wnnnwnnwn', 'P': 'nnwnwnnwn', 'Q': 'nnnnnnwww', 'R': 'wnnnnnwwn',
    'S': 'nnwnnnwwn', 'T': 'nnnnwnwwn', 'U': 'wwnnnnnnw', 'V': 'nwwnnnnnw',
    'W': 'wwwnnnnnn', 'X': 'nwnnwnnnw', 'Y': 'wwnnwnnnn', 'Z': 'nwwnwnnnn',
    '-': 'nwnnnnwnw', '.': 'wwnnnnwnn', ' ': 'nwwnnnwnn', '*': 'nwnnwnwnn'
  });

  function buildCode39Svg(text) {
    const clean = String(text || '').toUpperCase().replace(/[^0-9A-Z\-. ]/g, '');
    if (!clean) return '';
    const full = `*${clean}*`;
    const narrow = 1.4;
    const wide = 3.4;
    const gap = 1.4;
    const h = 24;
    let x = 0;
    const rects = [];
    for (let c = 0; c < full.length; c += 1) {
      const pattern = CODE39_MAP[full[c]] || CODE39_MAP['-'];
      for (let i = 0; i < pattern.length; i += 1) {
        const w = pattern[i] === 'w' ? wide : narrow;
        if (i % 2 === 0) {
          rects.push(`<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="${h}" fill="#0d3025"/>`);
        }
        x += w;
      }
      x += gap;
    }
    const totalW = Math.ceil(x);
    return `<svg class="print-barcode-svg" viewBox="0 0 ${totalW} ${h}" width="${Math.min(180, totalW)}" height="24" role="img" aria-label="Código de barras ${escapeHtml(clean)}">${rects.join('')}</svg>`;
  }

  function buildSingleViaHtml(rec, type, viaLabel, isLoanOut) {
    const itemsRows = (rec.items || []).map((it, idx) => `
      <tr>
        <td>${idx + 1}</td>
        <td><b>${escapeHtml(it.product)}</b></td>
        <td>${escapeHtml(it.quantity)} ${escapeHtml(it.unit || '')}</td>
        <td>${escapeHtml(it.batch || '-')}</td>
        <td>${escapeHtml(it.expiry || it.condition || '-')}</td>
      </tr>
    `).join('');

    const extraRows = isLoanOut
      ? `
        <div><b>Empresa solicitante:</b> ${escapeHtml(rec.sector || '-')}</div>
        <div><b>Previsão devolução:</b> ${escapeHtml(rec.expectedReturn || 'Não informada')}</div>
        <div><b>Solicitante:</b> ${escapeHtml(rec.requester || '-')}</div>
        <div><b>Recebedor:</b> ${escapeHtml(rec.receiver || '-')}</div>
        <div><b>Almoxarife:</b> ${escapeHtml(rec.storekeeper || '-')}</div>
        <div><b>Motivo:</b> ${escapeHtml(rec.reason || '-')}</div>
      `
      : type === 'loan_in'
      ? `
        <div><b>Setor vinculado:</b> ${escapeHtml(rec.sector || '-')}</div>
        <div><b>Ref. protocolo:</b> ${escapeHtml(rec.refProtocol || '-')}</div>
        <div><b>Origem:</b> ${escapeHtml(rec.origin || '-')}</div>
        <div><b>Recebido por:</b> ${escapeHtml(rec.receiver || '-')}</div>
      `
      : `
        <div><b>Setor destino:</b> ${escapeHtml(rec.sector || '-')}</div>
        <div><b>Motivo:</b> ${escapeHtml(rec.reason || '-')}</div>
        <div><b>Solicitante:</b> ${escapeHtml(rec.requester || '-')}</div>
        <div><b>Recebedor:</b> ${escapeHtml(rec.receiver || '-')}</div>
        <div><b>Almoxarife:</b> ${escapeHtml(rec.storekeeper || '-')}</div>
        <div><b>Req. ERP:</b> ${escapeHtml(rec.erpReq || 'Pendente')}</div>
      `;

    const docTitle = isLoanOut
      ? 'COMPROVANTE DE SAÍDA DE EMPRÉSTIMO'
      : type === 'loan_in'
      ? 'COMPROVANTE DE ENTRADA DE EMPRÉSTIMO'
      : 'COMPROVANTE DE RETIRADA AVULSA';

    const barcodeSvg = rec.protocol && rec.protocol !== 'RASCUNHO' ? buildCode39Svg(rec.protocol) : '';

    return `
      <div class="print-via">
        <div class="print-via-head">
          <div class="print-via-title-wrap">
            <span class="print-via-title">ALMOX HOSPITALAR • ${docTitle}</span>
            <span class="print-via-badge">${escapeHtml(viaLabel)} • ${escapeHtml(rec.protocol || '')}</span>
          </div>
          ${barcodeSvg ? `<div class="print-barcode-wrap">${barcodeSvg}</div>` : ''}
        </div>
        <div class="print-meta">
          <div><b>Protocolo:</b> ${escapeHtml(rec.protocol || '-')}</div>
          <div><b>Data/Hora:</b> ${escapeHtml(rec.createdAt || new Date().toLocaleString('pt-BR'))}</div>
          ${extraRows}
        </div>
        <table class="print-items">
          <thead>
            <tr>
              <th style="width:36px">#</th>
              <th>Item / Material / Medicamento</th>
              <th style="width:95px">Qtd.</th>
              <th style="width:110px">Lote / Pat.</th>
              <th style="width:110px">Val. / Cond.</th>
            </tr>
          </thead>
          <tbody>
            ${itemsRows || '<tr><td colspan="5">Sem itens</td></tr>'}
          </tbody>
        </table>
        ${rec.notes ? `<div style="font-size:11.5px;margin-bottom:6px"><b>Observações:</b> ${escapeHtml(rec.notes)}</div>` : ''}
        <div class="print-sigs">
          <div class="print-sig-line">Entrega / Almoxarife (${escapeHtml(rec.storekeeper || rec.receiver || '')})</div>
          <div class="print-sig-line">Recebimento (${escapeHtml(rec.receiver || rec.origin || '')})</div>
        </div>
      </div>
    `;
  }

  function renderPrintVoucherArea(rec, type, twoCopies) {
    const area = document.getElementById('printVoucherArea');
    if (!area) return;
    const isLoanOut = type === 'loan_out';
    const recordObj = rec || {
      protocol: 'RASCUNHO',
      createdAt: new Date().toLocaleString('pt-BR'),
      requester: document.getElementById(isLoanOut ? 'loanRequester' : 'requester')?.value.trim() || '',
      receiver: document.getElementById(isLoanOut ? 'loanReceiver' : 'receiver')?.value.trim() || '',
      sector: document.getElementById(isLoanOut ? 'loanSector' : 'sector')?.value.trim() || '',
      storekeeper: document.getElementById(isLoanOut ? 'loanStorekeeper' : 'storekeeper')?.value.trim() || db.activeOperator,
      reason: document.getElementById(isLoanOut ? 'loanReason' : 'reason')?.value || '',
      expectedReturn: document.getElementById('loanExpectedReturn')?.value || '',
      notes: document.getElementById(isLoanOut ? 'loanNotes' : 'notes')?.value.trim() || '',
      items: isLoanOut ? getLoanOutDraftItems() : getWithdrawalDraftItems()
    };

    if (twoCopies) {
      area.innerHTML = `
        <div class="print-sheet">
          ${buildSingleViaHtml(recordObj, type, '1ª VIA — ALMOXARIFADO', isLoanOut)}
          <div class="print-cut-line">✂ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - ✂</div>
          ${buildSingleViaHtml(recordObj, type, '2ª VIA — SETOR / EMPRESA', isLoanOut)}
        </div>
      `;
    } else {
      area.innerHTML = `
        <div class="print-sheet">
          ${buildSingleViaHtml(recordObj, type, 'VIA ÚNICA', isLoanOut)}
        </div>
      `;
    }
  }

  function executeVoucherPrint(rec, type, twoCopies) {
    activePrintRecord = rec;
    activePrintType = type;
    activePrintTwoCopies = Boolean(twoCopies);
    renderPrintVoucherArea(rec, type, activePrintTwoCopies);
    window.print();
  }

  function closePrintCopiesModal() {
    const modal = document.getElementById('printCopiesModal');
    if (modal) modal.classList.add('hidden');
    pendingPrintRequest = null;
  }

  function openPrintCopiesModal(rec, type) {
    const modal = document.getElementById('printCopiesModal');
    if (!modal) {
      executeVoucherPrint(rec, type, false);
      return;
    }
    pendingPrintRequest = { rec, type };
    modal.classList.remove('hidden');
    modal.querySelector('[data-print-copies="1"]')?.focus();
  }

  document.getElementById('printCopiesModal')?.addEventListener('click', event => {
    const choice = event.target.closest?.('[data-print-copies]');
    if (choice && pendingPrintRequest) {
      const { rec, type } = pendingPrintRequest;
      const twoCopies = choice.dataset.printCopies === '2';
      closePrintCopiesModal();
      executeVoucherPrint(rec, type, twoCopies);
      return;
    }
    if (event.target.id === 'printCopiesModal' || event.target.closest?.('#printCopiesCancelBtn')) {
      closePrintCopiesModal();
    }
  });

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && pendingPrintRequest) {
      closePrintCopiesModal();
    }
  });

  function triggerVoucherPrint(rec = null, type = 'withdrawal', context = 'withdrawal', options = {}) {
    if (typeof options?.twoCopies === 'boolean') {
      executeVoucherPrint(rec, type, options.twoCopies);
      return;
    }
    openPrintCopiesModal(rec, type);
  }

  window.addEventListener('beforeprint', () => {
    const activeSec = document.querySelector('main > section.panel:not(.hidden)');
    const secId = activeSec ? activeSec.id : 'new';
    const ctx = secId === 'history' ? 'history' : secId === 'loan_out' ? 'loan_out' : 'withdrawal';
    const inferredType = activePrintRecord ? activePrintType : (secId === 'loan_out' ? 'loan_out' : secId === 'loan_in' ? 'loan_in' : 'withdrawal');
    renderPrintVoucherArea(activePrintRecord, inferredType, shouldPrintTwoCopies(ctx));
  });

  window.addEventListener('afterprint', () => {
    activePrintRecord = null;
    activePrintTwoCopies = null;
  });

  async function saveVoucherPdf(rec, type = 'withdrawal', context = 'history') {
    if (!rec) return { saved: false, reason: 'missing-record' };
    const copyContext = context === 'loan_out' ? 'loan_out' : 'history';
    renderPrintVoucherArea(rec, type, shouldPrintTwoCopies(copyContext));
    const element = document.querySelector('#printVoucherArea .print-sheet');
    const module = type === 'loan_out' ? 'emprestimos/saida'
      : type === 'loan_in' ? 'emprestimos/entrada' : 'retiradas-avulsas';
    const title = type === 'loan_out' ? 'Comprovante de saída de empréstimo'
      : type === 'loan_in' ? 'Comprovante de entrada de empréstimo' : 'Comprovante de retirada avulsa';
    return saveReceiptElement({ module, record: rec, element, title });
  }

  function printRecordVoucher(id, type = 'withdrawal') {
    const list = type === 'loan_out' ? db.loansOut : type === 'loan_in' ? db.loansIn : db.withdrawals;
    const found = list.find(x => x.id === id) || null;
    const ctx = type === 'loan_out' ? 'loan_out' : 'history';
    triggerVoucherPrint(found, type, ctx);
  }

  return {
    triggerVoucherPrint,
    printRecordVoucher,
    saveVoucherPdf,
  };
})();
