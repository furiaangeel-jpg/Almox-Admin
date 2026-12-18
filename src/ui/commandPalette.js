const CommandPalette = (() => {
  let activeIndex = 0;
  let currentResults = [];
  let lastFocused = null;

  const backdrop = () => document.getElementById('commandPaletteBackdrop');
  const inputEl = () => document.getElementById('commandPaletteInput');
  const resultsEl = () => document.getElementById('commandPaletteResults');

  function buildCatalog(query) {
    const q = AlmoxCore.norm(query);
    const items = [];
    const match = (...parts) => !q || parts.some(p => AlmoxCore.norm(p).includes(q));

    // 1. Ações rápidas & Funcionalidades
    const quickActions = [
      { group: 'Ações rápidas', title: 'Registrar retirada', sub: 'Abrir fluxo em 4 etapas de Nova Retirada', badge: 'Fluxo', run: () => activateTab('new') },
      { group: 'Ações rápidas', title: 'Registrar empréstimo', sub: 'Iniciar nova saída de empréstimo', badge: 'EMP', run: () => activateTab('loan_out') },
      { group: 'Ações rápidas', title: 'Acompanhar devoluções', sub: 'Ver empréstimos aguardando retorno', badge: 'EMP', run: () => {
        activateTab('loan_out');
        document.querySelector('#loan_out .hub-tab-btn[data-subtab="track_loan_out"]')?.click();
        const stEl = document.getElementById('loanFilterStatus');
        if (stEl) stEl.value = 'open';
        if (typeof renderLoansOut === 'function') renderLoansOut();
      } },
      { group: 'Ações rápidas', title: 'Entrada de terceiros', sub: 'Registrar recebimento avulso de material', badge: 'ENT', run: () => {
        activateTab('loan_in');
        document.querySelector('#loan_in [data-jump-subtab="loan_in:new_loan_in"]')?.click();
      } },
      { group: 'Ações rápidas', title: 'Consultar estoque', sub: 'Catálogo, saldos e alertas FEFO', badge: 'Estoque', run: () => activateTab('stock') },
      { group: 'Ações rápidas', title: 'Abrir histórico', sub: 'Rastreabilidade completa de movimentações', badge: 'Data Grid', run: () => activateTab('history') },
      { group: 'Ações rápidas', title: 'Iniciar passagem de plantão', sub: 'Transferência assistida de turno (5 etapas)', badge: 'Plantão', run: () => activateTab('handover') },
      { group: 'Ações rápidas', title: 'Consultar pendências e relatórios', sub: 'Panorama e inteligência operacional', badge: 'Relatórios', run: () => activateTab('reports') },
      { group: 'Ações rápidas', title: 'Usuários, auditoria e backups', sub: 'Operadores, trilha de auditoria e pasta bkps', badge: 'Sistema', run: () => activateTab('users') }
    ];
    quickActions.forEach(a => {
      if (match(a.title, a.sub, a.group)) items.push(a);
    });

    // 2. Pendências do Almox Core
    AlmoxCore.buildAttentionQueue().slice(0, 10).forEach(att => {
      if (match(att.category, att.context, att.origin, att.priorityLabel)) {
        items.push({
          group: 'Pendências operacionais',
          title: `${att.category} · ${att.priorityLabel}`,
          sub: att.context,
          badge: att.priorityLabel,
          badgeCls: att.priorityTagCls,
          run: () => window.dispatchRecordAction(att.action, att.actionValue)
        });
      }
    });

    // 3. Materiais do estoque (busca por código ou nome + abre ficha direta)
    let matchedStockCount = 0;
    (db.stockItems || []).filter(i => i && i.active !== false).forEach(item => {
      if (matchedStockCount >= 16) return;
      if (match(item.name, item.code, item.category, item.location)) {
        matchedStockCount += 1;
        const sit = AlmoxCore.getStockSituation(item);
        const ocCount = Number(item.kanban?.ordens || 0);
        items.push({
          group: 'Materiais',
          title: `${item.code ? `#${item.code} · ` : ''}${item.name}`,
          sub: `${AlmoxCore.fmt(item.quantity)} ${item.unit}${item.category ? ` · ${item.category}` : ''}${ocCount ? ` · ${ocCount} OC` : ''}${item.location ? ` · ${item.location}` : ''}`,
          badge: sit.label,
          badgeCls: sit.tagCls,
          run: () => {
            activateTab('stock');
            const stockSearchEl = document.getElementById('stockSearch');
            if (stockSearchEl) stockSearchEl.value = item.code || item.name;
            if (typeof renderStock === 'function') renderStock();
            if (typeof stockIntegration?.openItemDrawer === 'function') {
              stockIntegration.openItemDrawer(item.id);
            }
          }
        });
      }
    });

    // 4. Protocolos (Retiradas, Empréstimos, Entradas)
    const addProto = (rec, kind, label) => {
      if (items.length > 48) return;
      if (match(rec.protocol, rec.sector, rec.requester, rec.receiver, ...(rec.items || []).map(x => x.product))) {
        items.push({
          group: 'Protocolos',
          title: `${rec.protocol} · ${rec.sector || '-'}`,
          sub: `${label} · ${(rec.items || [])[0]?.product || '-'}`,
          badge: label,
          run: () => {
            activateTab('history');
            if (typeof openHistoryDetail === 'function') openHistoryDetail(kind, rec.id);
          }
        });
      }
    };
    (db.withdrawals || []).slice(0, 25).forEach(w => addProto(w, 'withdrawal', 'Retirada'));
    (db.loansOut || []).slice(0, 25).forEach(l => addProto(l, 'loan_out', 'Empréstimo'));
    (db.loansIn || []).slice(0, 15).forEach(e => addProto(e, 'loan_in', 'Entrada'));

    // 5. Setores e Unidades conhecidos (quando há busca)
    if (q) {
      const sectors = new Set([
        ...(db.withdrawals || []).map(w => w.sector),
        ...(db.loansOut || []).map(l => l.sector)
      ].filter(Boolean));
      sectors.forEach(sec => {
        if (items.length > 54) return;
        if (match(sec, 'setor unidade')) {
          items.push({
            group: 'Setores e Unidades',
            title: sec,
            sub: 'Filtrar movimentações deste setor no histórico',
            badge: 'Filtro',
            run: () => {
              const secSel = document.getElementById('filterSector');
              if (secSel) secSel.value = sec;
              activateTab('history');
            }
          });
        }
      });
    }

    return items.slice(0, 18);
  }

  function renderResults() {
    const box = resultsEl();
    if (!box) return;
    currentResults = buildCatalog(inputEl()?.value || '');
    activeIndex = Math.min(activeIndex, Math.max(0, currentResults.length - 1));

    if (!currentResults.length) {
      box.innerHTML = renderEmptyState('Nenhum resultado encontrado.', 'Tente pesquisar por protocolo, material, setor ou ação.');
      return;
    }

    let lastGroup = '';
    box.innerHTML = currentResults.map((item, idx) => {
      const header = item.group !== lastGroup
        ? `<div class="palette-group-label">${escapeHtml(item.group)}</div>`
        : '';
      lastGroup = item.group;
      return `
        ${header}
        <button type="button" class="palette-item${idx === activeIndex ? ' is-selected' : ''}" role="option" aria-selected="${idx === activeIndex}" data-palette-idx="${idx}">
          <div style="min-width:0">
            <div class="palette-item-title">${escapeHtml(item.title)}</div>
            <div class="muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(item.sub)}</div>
          </div>
          ${item.badge ? `<span class="tag ${escapeHtml(item.badgeCls || '')}">${escapeHtml(item.badge)}</span>` : ''}
        </button>
      `;
    }).join('');
  }

  function open() {
    if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) return;
    const bd = backdrop();
    const inp = inputEl();
    if (!bd || !inp) return;
    lastFocused = document.activeElement;
    inp.value = '';
    activeIndex = 0;
    bd.classList.remove('hidden');
    bd.setAttribute('aria-hidden', 'false');
    renderResults();
    setTimeout(() => inp.focus(), 20);
  }

  function close() {
    const bd = backdrop();
    if (!bd || bd.classList.contains('hidden')) return;
    bd.classList.add('hidden');
    bd.setAttribute('aria-hidden', 'true');
    if (lastFocused && typeof lastFocused.focus === 'function') {
      lastFocused.focus();
      lastFocused = null;
    }
  }

  function runAt(idx) {
    const item = currentResults[idx];
    if (!item || typeof item.run !== 'function') return;
    close();
    item.run();
  }

  document.getElementById('commandPaletteTriggerBtn')?.addEventListener('click', open);
  document.getElementById('commandPaletteCloseBtn')?.addEventListener('click', close);
  backdrop()?.addEventListener('click', event => {
    if (event.target.id === 'commandPaletteBackdrop') close();
  });

  inputEl()?.addEventListener('input', () => {
    activeIndex = 0;
    renderResults();
  });

  inputEl()?.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (currentResults.length) {
        activeIndex = (activeIndex + 1) % currentResults.length;
        renderResults();
      }
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (currentResults.length) {
        activeIndex = (activeIndex - 1 + currentResults.length) % currentResults.length;
        renderResults();
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      runAt(activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  });

  resultsEl()?.addEventListener('click', event => {
    const btn = event.target.closest?.('[data-palette-idx]');
    if (btn) runAt(Number(btn.dataset.paletteIdx));
  });

  if (typeof document.addEventListener === 'function') {
    document.addEventListener('keydown', event => {
      if ((event.ctrlKey || event.metaKey) && String(event.key || '').toLowerCase() === 'k') {
        event.preventDefault();
        const bd = backdrop();
        if (bd && !bd.classList.contains('hidden')) close();
        else open();
      } else if (event.key === 'Escape') {
        const bd = backdrop();
        if (bd && !bd.classList.contains('hidden')) {
          event.preventDefault();
          close();
        }
      }
    });
  }

  return { open, close };
})();
