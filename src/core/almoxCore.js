const AlmoxCore = (() => {
  const spDateFmt = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Sao_Paulo' });

  const PRIORITY_ORDER = { critica: 0, alta: 1, moderada: 2, informativa: 3 };
  const PRIORITY_LABELS = {
    critica: 'Crítica',
    alta: 'Alta',
    moderada: 'Moderada',
    informativa: 'Informativa'
  };
  const PRIORITY_TAG_CLS = {
    critica: 'exp-err',
    alta: 'pending',
    moderada: 'loan-open',
    informativa: 'role-tag'
  };

  function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  function fmt(value) {
    return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 3 }).format(num(value));
  }

  function norm(value) {
    return String(value || '').trim().toLocaleLowerCase('pt-BR');
  }

  function todayIso() {
    return spDateFmt.format(new Date());
  }

  function daysBetweenIso(isoA, isoB) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(isoA) || !/^\d{4}-\d{2}-\d{2}$/.test(isoB)) return null;
    const [ya, ma, da] = isoA.split('-').map(Number);
    const [yb, mb, dbDay] = isoB.split('-').map(Number);
    return Math.round((Date.UTC(yb, mb - 1, dbDay) - Date.UTC(ya, ma - 1, da)) / 86400000);
  }

  function isLowStock(item) {
    return Boolean(item && item.active !== false && num(item.minimum) > 0 && num(item.quantity) <= num(item.minimum));
  }

  function isOutOfStock(item) {
    return Boolean(item && item.active !== false && num(item.quantity) <= 0);
  }

  function getStockSituation(item) {
    if (isOutOfStock(item)) return { code: 'out', label: 'Sem saldo', tagCls: 'exp-err', barCls: 'is-zero' };
    if (isLowStock(item)) return { code: 'low', label: 'Abaixo do mínimo', tagCls: 'pending', barCls: 'is-low' };
    return { code: 'ok', label: 'Disponível', tagCls: 'done', barCls: '' };
  }

  function getUnitBreakdown(items) {
    const map = new Map();
    (items || []).filter(x => x && x.active !== false).forEach(x => {
      const unit = String(x.unit || 'Unidade').trim() || 'Unidade';
      map.set(unit, Math.round(((map.get(unit) || 0) + num(x.quantity)) * 1000) / 1000);
    });
    return [...map.entries()].map(([unit, total]) => ({ unit, total })).sort((a, b) => b.total - a.total);
  }

  function isBatchDismissed(productName, batch) {
    const pKey = norm(productName);
    const bKey = norm(batch);
    if (!pKey || !bKey) return false;
    return (db.dismissedBatches || []).some(d => d && norm(d.product) === pKey && norm(d.batch) === bKey);
  }

  function collectKnownBatches() {
    const byProduct = new Map();
    const now = new Date();
    const addBatch = (entry, createdAt) => {
      if (!entry?.product || !entry?.batch) return;
      if (isBatchDismissed(entry.product, entry.batch)) return;
      const key = norm(entry.product);
      if (!key) return;
      const list = byProduct.get(key) || [];
      const batchNorm = norm(entry.batch);
      const exp = String(entry.expiry || '').trim();
      if (!list.some(x => norm(x.batch) === batchNorm && x.expiry === exp)) {
        let daysLeft = null;
        let expiryState = 'unknown';
        if (/^\d{4}-\d{2}$/.test(exp)) {
          const [y, m] = exp.split('-').map(Number);
          const expEnd = new Date(y, m, 0);
          daysLeft = Math.ceil((expEnd - now) / 86400000);
          expiryState = daysLeft < 0 ? 'expired' : daysLeft <= 60 ? 'soon' : 'ok';
        }
        list.push({
          product: entry.product,
          batch: entry.batch,
          expiry: exp,
          daysLeft,
          expiryState,
          seenAt: createdAt || ''
        });
        byProduct.set(key, list);
      }
    };

    (db.stockMovements || [])
      .filter(m => m && m.type === 'entry' && m.batch)
      .forEach(m => addBatch({ product: m.itemName, batch: m.batch, expiry: m.expiry || '' }, m.createdAt || m.date));
    (db.withdrawals || []).forEach(w => (w.items || []).forEach(it => addBatch(it, w.createdAt)));
    (db.loansOut || []).forEach(l => (l.items || []).forEach(it => addBatch(it, l.createdAt)));

    for (const [k, list] of byProduct.entries()) {
      list.sort((a, b) => {
        if (a.expiry && b.expiry) return a.expiry.localeCompare(b.expiry);
        if (a.expiry) return -1;
        if (b.expiry) return 1;
        return 0;
      });
      byProduct.set(k, list);
    }
    return byProduct;
  }

  function getFefoSuggestion(productName) {
    const key = norm(productName);
    if (!key) return null;
    const batches = collectKnownBatches().get(key) || [];
    if (!batches.length) return null;
    const valid = batches.find(b => b.expiry && b.expiryState !== 'expired');
    return valid || batches.find(b => b.expiry) || batches[0] || null;
  }

  function getLoanPendingItems(loan) {
    const protocol = String(loan?.protocol || '').trim().toUpperCase();
    const returnedEntries = protocol
      ? (db.loansIn || []).filter(entry => String(entry.refProtocol || '').trim().toUpperCase() === protocol)
      : [];

    const pool = [];
    returnedEntries.forEach(entry => {
      (entry.items || []).forEach(it => {
        pool.push({
          stockItemId: it.stockItemId || null,
          productKey: norm(it.product),
          batchKey: norm(it.batch),
          remaining: num(it.quantity)
        });
      });
    });

    return (loan?.items || []).map(it => {
      const lentQty = num(it.quantity);
      const productKey = norm(it.product);
      const batchKey = norm(it.batch);
      let returnedQty = 0;

      for (const ret of pool) {
        if (ret.remaining <= 0) continue;
        const matchesId = it.stockItemId && ret.stockItemId && it.stockItemId === ret.stockItemId;
        const matchesName = productKey && ret.productKey === productKey;
        const matchesBatch = !batchKey || !ret.batchKey || batchKey === ret.batchKey;
        if ((matchesId || matchesName) && matchesBatch) {
          const take = Math.min(lentQty - returnedQty, ret.remaining);
          if (take > 0) {
            returnedQty += take;
            ret.remaining -= take;
          }
          if (returnedQty >= lentQty) break;
        }
      }

      const pendingQty = Math.max(0, Math.round((lentQty - returnedQty) * 1000) / 1000);
      return { ...it, lentQty, returnedQty, pendingQty };
    });
  }

  function isLoanOverdue(loan) {
    if (!loan || loan.status !== 'open') return false;
    if (typeof loan.expectedReturn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(loan.expectedReturn)) return false;
    return loan.expectedReturn < todayIso();
  }

  function isLoanDueSoon(loan, daysAhead = 2) {
    if (!loan || loan.status !== 'open') return false;
    if (typeof loan.expectedReturn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(loan.expectedReturn)) return false;
    const diff = daysBetweenIso(todayIso(), loan.expectedReturn);
    return diff !== null && diff >= 0 && diff <= daysAhead;
  }

  function getLoanLifecycleState(loan) {
    const pending = getLoanPendingItems(loan);
    const lentTotal = pending.reduce((sum, it) => sum + it.lentQty, 0);
    const returnedTotal = pending.reduce((sum, it) => sum + it.returnedQty, 0);
    const progressPct = loan?.status === 'returned'
      ? 100
      : (lentTotal > 0 ? Math.min(100, Math.round((returnedTotal / lentTotal) * 100)) : 0);

    if (!loan) {
      return { code: 'registered', label: 'Registrado', tagCls: 'loan-open', progressPct: 0, lentTotal: 0, returnedTotal: 0, pending: [] };
    }
    if (loan.status === 'cancelled') {
      return { code: 'cancelled', label: 'Cancelado', tagCls: 'inactive-tag', progressPct, lentTotal, returnedTotal, pending };
    }
    if (loan.status === 'returned') {
      return { code: 'completed', label: 'Concluído', tagCls: 'loan-returned', progressPct: 100, lentTotal, returnedTotal, pending };
    }
    if (isLoanOverdue(loan)) {
      return { code: 'overdue', label: 'Atrasado', tagCls: 'loan-late', progressPct, lentTotal, returnedTotal, pending };
    }
    const diff = typeof loan.expectedReturn === 'string' ? daysBetweenIso(todayIso(), loan.expectedReturn) : null;
    if (diff === 0) {
      return { code: 'due_today', label: 'Vence hoje', tagCls: 'loan-due', progressPct, lentTotal, returnedTotal, pending };
    }
    if (returnedTotal > 0 && pending.some(it => it.pendingQty > 0)) {
      return { code: 'partial', label: 'Parcialmente devolvido', tagCls: 'pending', progressPct, lentTotal, returnedTotal, pending };
    }
    return { code: 'waiting', label: 'Aguardando devolução', tagCls: 'loan-open', progressPct, lentTotal, returnedTotal, pending };
  }

  function getLoanTimelineEvents(loan) {
    if (!loan) return [];
    const events = [];
    events.push({
      ts: parseBrOrIsoDate(loan.createdAt),
      time: loan.createdAt || '-',
      title: `Registrado (${loan.protocol})`,
      detail: `Saída para ${loan.sector} · Solicitante: ${loan.requester} · Almoxarife: ${loan.storekeeper}`,
      tone: 'info'
    });

    if (loan.updatedAt) {
      events.push({
        ts: parseBrOrIsoDate(loan.updatedAt),
        time: loan.updatedAt,
        title: 'Registro atualizado',
        detail: `Alterado por ${loan.updatedBy || '-'}`,
        tone: ''
      });
    }

    const protoUpper = String(loan.protocol || '').trim().toUpperCase();
    const linked = (db.loansIn || []).filter(e => String(e.refProtocol || '').trim().toUpperCase() === protoUpper);
    linked.forEach(ent => {
      const qtySummary = (ent.items || []).map(i => `${i.product} (${fmt(i.quantity)} ${i.unit})`).join(', ');
      events.push({
        ts: parseBrOrIsoDate(ent.createdAt),
        time: ent.createdAt || '-',
        title: `Devolução registrada (${ent.protocol})`,
        detail: `${qtySummary || 'Sem itens'} · Recebido por ${ent.receiver || '-'}`,
        tone: ''
      });
    });

    if (isLoanOverdue(loan)) {
      events.push({
        ts: Date.now(),
        time: loan.expectedReturn,
        title: 'Previsão de retorno vencida',
        detail: `Retorno previsto para ${loan.expectedReturn}`,
        tone: 'warn'
      });
    }

    if (loan.status === 'returned' && loan.returnedAt) {
      events.push({
        ts: parseBrOrIsoDate(loan.returnedAt) || Date.now(),
        time: loan.returnedAt,
        title: 'Ciclo concluído',
        detail: 'Todos os itens vinculados foram devolvidos.',
        tone: ''
      });
    }

    return events.sort((a, b) => a.ts - b.ts);
  }

  function getRelatedAuditEntries(protocol, limit = 8) {
    const p = String(protocol || '').trim().toUpperCase();
    if (!p) return [];
    return (db.auditLog || [])
      .filter(entry => String(entry.details || '').toUpperCase().includes(p) || String(entry.action || '').toUpperCase().includes(p))
      .slice(0, limit);
  }

  function readBackupReceipt() {
    try {
      const receipt = typeof BACKUP_RECEIPT_KEY !== 'undefined' ? localStorage.getItem(BACKUP_RECEIPT_KEY) : null;
      return Number.isFinite(Date.parse(receipt)) ? receipt : null;
    } catch {
      return null;
    }
  }

  function buildAttentionQueue() {
    const queue = [];
    const today = todayIso();
    const nowMs = Date.now();
    const seenIds = new Set();
    const pushItem = item => {
      if (!item || !item.id || seenIds.has(item.id)) return;
      seenIds.add(item.id);
      queue.push({
        ...item,
        priorityLabel: PRIORITY_LABELS[item.priority] || 'Moderada',
        priorityTagCls: PRIORITY_TAG_CLS[item.priority] || 'pending'
      });
    };

    // 1. Empréstimos em aberto (Atrasados -> Vencendo -> Parciais -> Em aberto)
    (db.loansOut || []).filter(l => l.status === 'open').forEach(loan => {
      const life = getLoanLifecycleState(loan);
      const diff = typeof loan.expectedReturn === 'string' ? daysBetweenIso(today, loan.expectedReturn) : null;
      if (life.code === 'overdue') {
        pushItem({
          id: `loan_overdue:${loan.id}`,
          domain: 'operation',
          requiredPermission: 'loan:write',
          category: 'Empréstimo em atraso',
          origin: loan.sector || 'Unidade parceira',
          priority: 'critica',
          createdAt: loan.createdAt || '-',
          deadline: loan.expectedReturn || '-',
          responsible: loan.requester || '-',
          situation: 'Atrasado',
          context: `${loan.protocol} (${loan.sector}) venceu em ${loan.expectedReturn}`,
          recommendedAction: 'Cobrar retorno e registrar devolução',
          action: 'open-loan-return',
          actionValue: loan.id
        });
      } else if (diff !== null && diff <= 2) {
        pushItem({
          id: `loan_due:${loan.id}`,
          domain: 'operation',
          requiredPermission: 'loan:write',
          category: diff === 0 ? 'Vence hoje' : 'Vencimento próximo',
          origin: loan.sector || 'Unidade parceira',
          priority: diff === 0 ? 'alta' : 'moderada',
          createdAt: loan.createdAt || '-',
          deadline: loan.expectedReturn,
          responsible: loan.requester || '-',
          situation: diff === 0 ? 'Vence hoje' : `Vence em ${diff} dia(s)`,
          context: `${loan.protocol} · ${loan.sector}`,
          recommendedAction: 'Acompanhar devolução prevista',
          action: 'open-loan-return',
          actionValue: loan.id
        });
      } else if (life.code === 'partial') {
        pushItem({
          id: `loan_partial:${loan.id}`,
          domain: 'operation',
          requiredPermission: 'loan:write',
          category: 'Devolução parcial',
          origin: loan.sector || 'Unidade parceira',
          priority: 'moderada',
          createdAt: loan.createdAt || '-',
          deadline: loan.expectedReturn || 'Sem previsão',
          responsible: loan.requester || '-',
          situation: `${life.progressPct}% devolvido`,
          context: `${loan.protocol} · ${loan.sector} aguardando restante`,
          recommendedAction: 'Concluir recebimento dos itens restantes',
          action: 'open-loan-return',
          actionValue: loan.id
        });
      } else {
        pushItem({
          id: `loan_open:${loan.id}`,
          domain: 'operation',
          requiredPermission: 'loan:write',
          category: 'Empréstimo em aberto',
          origin: loan.sector || 'Unidade parceira',
          priority: 'informativa',
          createdAt: loan.createdAt || '-',
          deadline: loan.expectedReturn || 'Sem previsão',
          responsible: loan.requester || '-',
          situation: 'Aguardando retorno',
          context: `${loan.protocol} · ${loan.sector}`,
          recommendedAction: 'Registrar devolução quando retornar',
          action: 'open-loan-return',
          actionValue: loan.id
        });
      }
    });

    // 2. Retiradas pendentes no ERP
    (db.withdrawals || []).filter(w => w.status !== 'done').forEach(w => {
      const ts = typeof parseBrOrIsoDate === 'function' ? parseBrOrIsoDate(w.createdAt) : 0;
      const ageHours = ts ? (nowMs - ts) / 3600000 : 0;
      pushItem({
        id: `erp_pending:${w.id}`,
        domain: 'operation',
        requiredPermission: 'withdrawal:status',
        category: 'Pendência ERP',
        origin: w.sector || '-',
        priority: ageHours >= 24 ? 'alta' : 'moderada',
        createdAt: w.createdAt || '-',
        deadline: 'Lançar no turno',
        responsible: w.storekeeper || w.requester || '-',
        situation: 'Aguardando requisição',
        context: `${w.protocol} · ${w.sector} (${(w.items || []).length} item/ns)`,
        recommendedAction: 'Informar número da requisição ERP',
        action: 'show-pending-withdrawals',
        actionValue: ''
      });
    });

    // 3. Estoque: Sem saldo & Abaixo do mínimo
    (db.stockItems || []).filter(i => i && i.active !== false).forEach(item => {
      if (isOutOfStock(item)) {
        const hasMin = num(item.minimum) > 0;
        pushItem({
          id: `stock_zero:${item.id}`,
          domain: 'operation',
          requiredPermission: 'stock:move',
          category: 'Estoque zerado',
          origin: item.location || 'Almoxarifado',
          priority: hasMin ? 'critica' : 'alta',
          createdAt: item.updatedAt || item.createdAt || '-',
          deadline: 'Reposição imediata',
          responsible: 'Almoxarifado',
          situation: 'Sem saldo',
          context: `${item.name} (0 ${item.unit})`,
          recommendedAction: 'Registrar entrada / reposição de saldo',
          action: 'ov-go-stock-alerts',
          actionValue: item.id
        });
      } else if (isLowStock(item)) {
        pushItem({
          id: `stock_low:${item.id}`,
          domain: 'operation',
          requiredPermission: 'stock:move',
          category: 'Abaixo do mínimo',
          origin: item.location || 'Almoxarifado',
          priority: 'alta',
          createdAt: item.updatedAt || item.createdAt || '-',
          deadline: 'Programar reposição',
          responsible: 'Almoxarifado',
          situation: `${fmt(item.quantity)} / mín. ${fmt(item.minimum)} ${item.unit}`,
          context: `${item.name}`,
          recommendedAction: 'Avaliar pedido de compra / transferência',
          action: 'ov-go-stock-alerts',
          actionValue: item.id
        });
      }
    });

    // 4. Lotes vencidos ou próximos ao vencimento (registrados em movimentações)
    for (const batches of collectKnownBatches().values()) {
      batches.forEach(b => {
        if (b.expiryState === 'expired' || b.expiryState === 'soon') {
          pushItem({
            id: `batch_exp:${norm(b.product)}:${norm(b.batch)}`,
            domain: 'operation',
            requiredPermission: 'stock:move',
            category: b.expiryState === 'expired' ? 'Validade vencida (lote)' : 'Validade próxima (lote)',
            origin: 'Controle de lotes',
            priority: b.expiryState === 'expired' ? 'alta' : 'moderada',
            createdAt: b.seenAt || '-',
            deadline: b.expiry,
            responsible: 'Conferência de lote',
            situation: b.expiryState === 'expired' ? `Vencido (${b.expiry})` : `Vence em ~${b.daysLeft}d (${b.expiry})`,
            context: `${b.product} · Lote ${b.batch}`,
            recommendedAction: 'Conferir lote físico (FEFO)',
            action: 'ov-go-stock-alerts',
            actionValue: ''
          });
        }
      });
    }

    // 5. Passagem de plantão aguardando validação & pendências herdadas
    const handovers = [...(db.shiftHandovers || [])].sort((a, b) =>
      (typeof parseBrOrIsoDate === 'function' ? parseBrOrIsoDate(b.createdAt) - parseBrOrIsoDate(a.createdAt) : 0)
    );
    handovers.filter(h => !(h.supervisorValidated === true || h.status === 'validated')).forEach(h => {
      pushItem({
        id: `handover_pending:${h.id}`,
        domain: 'operation',
        requiredPermission: 'handover:validate',
        category: 'Passagem não validada',
        origin: `Escala ${h.shift || '12x36'}`,
        priority: h.priority === 'Alta' ? 'alta' : 'moderada',
        createdAt: h.createdAt || '-',
        deadline: 'Validar com Supervisor',
        responsible: h.outgoing || '-',
        situation: 'Aguardando supervisor',
        context: `${h.protocol} · Passado por ${h.outgoing}`,
        recommendedAction: 'Conferir e validar com PIN de Supervisor',
        action: 'ov-go-handover-history',
        actionValue: h.id
      });
    });

    const latestHandover = handovers[0] || null;
    if (latestHandover && (String(latestHandover.pendingTasks || '').trim() || String(latestHandover.stock || '').trim())) {
      const inheritedSnippet = String(latestHandover.pendingTasks || latestHandover.stock).trim().split('\n')[0].slice(0, 110);
      pushItem({
        id: `handover_inherited:${latestHandover.id}`,
        domain: 'operation',
        requiredPermission: 'handover:write',
        category: 'Pendência herdada do plantão',
        origin: latestHandover.protocol || 'Plantão anterior',
        priority: 'moderada',
        createdAt: latestHandover.date || latestHandover.createdAt || '-',
        deadline: 'Plantão atual',
        responsible: latestHandover.outgoing || '-',
        situation: 'Continuidade de turno',
        context: `${latestHandover.protocol}: ${inheritedSnippet}`,
        recommendedAction: 'Revisar na Passagem de Plantão',
        action: 'ov-go-handover-history',
        actionValue: latestHandover.id
      });
    }

    // 6. Saúde do backup / persistência (domínio sistema — separado da operação)
    const opMovesCount = (db.stockMovements || []).filter(isOperationalStockMovement).length;
    const totalRegs = (db.withdrawals?.length || 0) + (db.loansOut?.length || 0) + (db.loansIn?.length || 0) + opMovesCount;
    const bkpsReceipt = readBackupReceipt();
    const statusText = document.getElementById('autoBackupStatus')?.textContent || '';
    const hasSyncErr = document.getElementById('autoBackupStatus')?.classList?.contains('backup-status-error') && statusText.includes('Falha');
    if (hasSyncErr) {
      pushItem({
        id: 'backup_sync_error',
        domain: 'system',
        requiredPermission: 'backup:import',
        category: 'Falha na pasta bkps',
        origin: 'Persistência compartilhada',
        priority: 'alta',
        createdAt: '-',
        deadline: 'Verificar pasta bkps',
        responsible: db.activeOperator,
        situation: 'Erro de sincronização',
        context: 'Sincronização com bkps/almox_backup.json falhou nesta sessão',
        recommendedAction: 'Reautorizar pasta bkps ou exportar JSON',
        action: 'ov-go-backups',
        actionValue: ''
      });
    } else if (!db.lastBackupAt && !bkpsReceipt && totalRegs >= 5) {
      pushItem({
        id: 'backup_needed',
        domain: 'system',
        requiredPermission: 'backup:import',
        category: 'Backup pendente',
        origin: 'Persistência local',
        priority: 'moderada',
        createdAt: '-',
        deadline: 'Recomendado',
        responsible: db.activeOperator,
        situation: 'Sem backup confirmado',
        context: `${totalRegs} registros apenas no navegador local`,
        recommendedAction: 'Autorizar pasta bkps ou baixar cópia JSON',
        action: 'ov-go-backups',
        actionValue: ''
      });
    }

    queue.sort((a, b) => (PRIORITY_ORDER[a.priority] ?? 9) - (PRIORITY_ORDER[b.priority] ?? 9));
    return queue;
  }

  function isOperationalStockMovement(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.sourceType === 'kanban-init' || m.sourceType === 'kanban-sync') return false;
    const reason = String(m.reason || '').trim();
    if (/^(Carga Kanban|Sincroniza[çc][ãa]o Kanban)\b/i.test(reason)) return false;
    return true;
  }

  function getSnapshot({ period = '' } = {}) {
    const inPeriod = (list, getDt = r => r.createdAt) =>
      (list || []).filter(r => typeof matchesDatePeriod === 'function' ? matchesDatePeriod(parseBrOrIsoDate(getDt(r)), period) : true);

    const withdrawals = inPeriod(db.withdrawals);
    const loansOut = inPeriod(db.loansOut);
    const loansIn = inPeriod(db.loansIn);
    const operationalStockMovements = (db.stockMovements || []).filter(isOperationalStockMovement);
    const stockMovements = inPeriod(operationalStockMovements, r => r.createdAt || r.date);
    const handovers = inPeriod(db.shiftHandovers);

    const pendingErp = withdrawals.filter(w => w.status !== 'done');
    const doneErp = withdrawals.length - pendingErp.length;
    const openLoans = loansOut.filter(l => l.status === 'open');
    const overdueLoans = openLoans.filter(isLoanOverdue);
    const dueSoonLoans = openLoans.filter(l => !isLoanOverdue(l) && isLoanDueSoon(l, 2));
    const partialLoans = openLoans.filter(l => getLoanLifecycleState(l).code === 'partial');
    const completedLoans = loansOut.filter(l => l.status === 'returned');

    const activeStock = (db.stockItems || []).filter(x => x && x.active !== false);
    const outStock = activeStock.filter(isOutOfStock);
    const lowStock = activeStock.filter(isLowStock);

    const sortedHandovers = [...(db.shiftHandovers || [])].sort((a, b) => parseBrOrIsoDate(b.createdAt) - parseBrOrIsoDate(a.createdAt));
    const latestHandover = sortedHandovers[0] || null;
    const pendingHandovers = handovers.filter(h => !(h.supervisorValidated === true || h.status === 'validated'));

    const totalOperations = withdrawals.length + loansOut.length + loansIn.length + stockMovements.length;
    const completedOps = doneErp + completedLoans.length + loansIn.length + stockMovements.length;
    const openOps = pendingErp.length + openLoans.length;

    const allQueue = buildAttentionQueue();
    const operationalAttentionQueue = allQueue.filter(item => item.domain !== 'system');
    const systemAttentionQueue = allQueue.filter(item => item.domain === 'system');

    return {
      withdrawals,
      loansOut,
      loansIn,
      stockMovements,
      handovers,
      pendingErp,
      doneErp,
      openLoans,
      overdueLoans,
      dueSoonLoans,
      partialLoans,
      completedLoans,
      activeStock,
      outStock,
      lowStock,
      latestHandover,
      pendingHandovers,
      totalOperations,
      completedOps,
      openOps,
      attentionQueue: allQueue,
      operationalAttentionQueue,
      systemAttentionQueue,
      bkpsReceipt: readBackupReceipt()
    };
  }

  return {
    num,
    fmt,
    norm,
    todayIso,
    isLowStock,
    isOutOfStock,
    getStockSituation,
    getUnitBreakdown,
    isOperationalStockMovement,
    isBatchDismissed,
    collectKnownBatches,
    getFefoSuggestion,
    getLoanPendingItems,
    isLoanOverdue,
    isLoanDueSoon,
    getLoanLifecycleState,
    getLoanTimelineEvents,
    getRelatedAuditEntries,
    buildAttentionQueue,
    getSnapshot,
    readBackupReceipt
  };
})();
