const ValidationService = (() => {
  const VALID_WITHDRAWAL_STATUSES = new Set(['pending', 'done']);
  const VALID_LOAN_STATUSES = new Set(['open', 'returned', 'cancelled']);
  const VALID_HANDOVER_PRIORITIES = new Set(['Normal', 'Atenção', 'Alta']);
  const ALLOWED_ROLES = new Set(['Almoxarife', 'Supervisor', 'Conferente']);

  function num(value) {
    const n = Number(value);
    return Number.isFinite(n) ? n : NaN;
  }

  function norm(value) {
    return String(value ?? '').trim().toLocaleLowerCase('pt-BR');
  }

  function isValidIsoDate(value) {
    if (!value) return true;
    const str = String(value).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
    const [y, m, d] = str.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function isValidMonth(value) {
    if (!value) return true;
    const str = String(value).trim();
    const m = /^(\d{4})-(\d{2})$/.exec(str);
    if (!m) return false;
    const month = Number(m[2]);
    return month >= 1 && month <= 12;
  }

  function validateItemsList(items, { minItems = 1, requireUnit = true } = {}) {
    if (!Array.isArray(items) || items.length < minItems) {
      return `Adicione pelo menos ${minItems} item(ns) válido(s).`;
    }
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i];
      if (!it || typeof it !== 'object') return `Item #${i + 1} está corrompido.`;
      const product = String(it.product || '').trim();
      const qty = num(it.quantity);
      const unit = String(it.unit || '').trim();
      if (!product) return `Informe a descrição do item #${i + 1}.`;
      if (!Number.isFinite(qty) || qty <= 0) return `Quantidade inválida em "${product}" (deve ser maior que zero).`;
      if (requireUnit && !unit) return `Informe a unidade de medida de "${product}".`;
      if (it.expiry && !isValidMonth(it.expiry)) return `Validade inválida em "${product}" (use AAAA-MM).`;
    }
    return null;
  }

  function protocolExistsAnywhere(protocol, dbSnapshot, ignoreId = null) {
    const target = String(protocol || '').trim().toUpperCase();
    if (!target || !dbSnapshot) return false;
    const collections = [
      dbSnapshot.withdrawals,
      dbSnapshot.loansOut,
      dbSnapshot.loansIn,
      dbSnapshot.stockMovements,
      dbSnapshot.shiftHandovers
    ];
    return collections.some(col =>
      Array.isArray(col) && col.some(r => r && r.id !== ignoreId && String(r.protocol || '').trim().toUpperCase() === target)
    );
  }

  function allocateUniqueProtocol(prefix, list, dbSnapshot = null) {
    const regex = new RegExp(`^${prefix}-(\\d+)$`);
    const allLists = [
      ...(Array.isArray(list) ? list : []),
      ...((dbSnapshot?.deletedRecords || []).filter(t => t && typeof t.protocol === 'string'))
    ];
    let maxSeq = allLists.reduce((max, item) => {
      const match = regex.exec(String(item?.protocol || ''));
      return match ? Math.max(max, Number(match[1])) : max;
    }, 0);

    let candidate;
    do {
      maxSeq += 1;
      candidate = `${prefix}-${String(maxSeq).padStart(2, '0')}`;
    } while (protocolExistsAnywhere(candidate, dbSnapshot));
    return candidate;
  }

  function validateWithdrawalInput(payload, dbSnapshot, editingId = null) {
    const errors = [];
    if (!payload || typeof payload !== 'object') return { ok: false, errors: ['Dados de retirada ausentes.'] };
    if (!String(payload.requester || '').trim()) errors.push('Solicitante obrigatório.');
    if (!String(payload.receiver || '').trim()) errors.push('Recebedor obrigatório.');
    if (!String(payload.sector || '').trim()) errors.push('Setor destino obrigatório.');
    if (!String(payload.storekeeper || '').trim()) errors.push('Almoxarife obrigatório.');
    if (payload.status && !VALID_WITHDRAWAL_STATUSES.has(payload.status)) {
      errors.push('Situação de retirada inválida.');
    }
    const itemsErr = validateItemsList(payload.items);
    if (itemsErr) errors.push(itemsErr);
    if (payload.protocol && protocolExistsAnywhere(payload.protocol, dbSnapshot, editingId)) {
      errors.push(`Protocolo duplicado detectado (${payload.protocol}).`);
    }
    return { ok: errors.length === 0, errors };
  }

  function validateLoanOutInput(payload, dbSnapshot, editingId = null) {
    const errors = [];
    if (!payload || typeof payload !== 'object') return { ok: false, errors: ['Dados de empréstimo ausentes.'] };
    if (!String(payload.requester || '').trim()) errors.push('Solicitante obrigatório.');
    if (!String(payload.receiver || '').trim()) errors.push('Recebedor obrigatório.');
    if (!String(payload.sector || '').trim()) errors.push('Empresa / Unidade obrigatória.');
    if (!String(payload.storekeeper || '').trim()) errors.push('Almoxarife obrigatório.');
    if (payload.expectedReturn && !isValidIsoDate(payload.expectedReturn)) {
      errors.push('Data prevista de retorno inválida.');
    }
    if (payload.status && !VALID_LOAN_STATUSES.has(payload.status)) {
      errors.push('Situação de empréstimo inválida.');
    }
    const itemsErr = validateItemsList(payload.items);
    if (itemsErr) errors.push(itemsErr);
    if (payload.protocol && protocolExistsAnywhere(payload.protocol, dbSnapshot, editingId)) {
      errors.push(`Protocolo duplicado detectado (${payload.protocol}).`);
    }
    return { ok: errors.length === 0, errors };
  }

  function validateLoanInInput(payload, dbSnapshot) {
    const errors = [];
    if (!payload || typeof payload !== 'object') return { ok: false, errors: ['Dados de entrada ausentes.'] };
    if (!String(payload.origin || '').trim()) errors.push('Origem obrigatória.');
    if (!String(payload.receiver || '').trim()) errors.push('Recebedor obrigatório.');
    if (!String(payload.sector || '').trim()) errors.push('Empresa / Unidade obrigatória.');

    const itemsErr = validateItemsList(payload.items);
    if (itemsErr) errors.push(itemsErr);

    const refProto = String(payload.refProtocol || '').trim().toUpperCase();
    if (refProto && dbSnapshot) {
      const targetLoan = (dbSnapshot.loansOut || []).find(l => String(l.protocol || '').trim().toUpperCase() === refProto);
      if (!targetLoan) {
        errors.push(`Protocolo referenciado (${refProto}) não encontrado na base de empréstimos.`);
      } else if (targetLoan.status === 'cancelled') {
        errors.push(`O empréstimo ${refProto} está cancelado e não aceita devoluções.`);
      } else if (targetLoan.status === 'returned') {
        errors.push(`O empréstimo ${refProto} já foi totalmente concluído.`);
      } else if (Array.isArray(payload.items) && typeof AlmoxCore !== 'undefined') {
        // Verifica saldo pendente item a item respeitando soma de entradas já efetuadas.
        const prevDb = typeof db !== 'undefined' ? db : dbSnapshot;
        const life = AlmoxCore.getLoanPendingItems(targetLoan);
        const remainingMap = life.map(it => ({ ...it, remaining: it.pendingQty }));

        for (const ret of payload.items) {
          const retQty = num(ret.quantity);
          const retProd = norm(ret.product);
          const retUnit = norm(ret.unit);
          const retBatch = norm(ret.batch);
          if (!Number.isFinite(retQty) || retQty <= 0) continue;

          const candidates = remainingMap.filter(m =>
            (ret.stockItemId && m.stockItemId && m.stockItemId === ret.stockItemId) ||
            (norm(m.product) === retProd && (!retBatch || !norm(m.batch) || norm(m.batch) === retBatch))
          );

          if (!candidates.length) {
            errors.push(`O item "${ret.product}" não pertence ao empréstimo ${refProto}.`);
            continue;
          }

          const matchingUnit = candidates.find(m => !retUnit || !norm(m.unit) || norm(m.unit) === retUnit);
          if (!matchingUnit) {
            errors.push(`Unidade incompatível para "${ret.product}" na devolução de ${refProto} (esperado: ${candidates[0].unit}).`);
            continue;
          }

          const totalPending = candidates.reduce((s, c) => s + c.remaining, 0);
          if (retQty > totalPending + 1e-6) {
            errors.push(`Quantidade devolvida de "${ret.product}" (${retQty}) excede o saldo pendente em ${refProto} (${totalPending}).`);
          } else {
            let left = retQty;
            for (const c of candidates) {
              const take = Math.min(left, c.remaining);
              c.remaining -= take;
              left -= take;
              if (left <= 0) break;
            }
          }
        }
        void prevDb;
      }
    }

    return { ok: errors.length === 0, errors };
  }

  function validateStockItemInput(payload, dbSnapshot, editingId = null) {
    const errors = [];
    const name = String(payload?.name || '').trim();
    const code = String(payload?.code || '').trim();
    const unit = String(payload?.unit || '').trim();
    const minimum = num(payload?.minimum ?? 0);
    const initial = num(payload?.initial ?? 0);

    if (!name) errors.push('Informe o nome do material.');
    if (!unit) errors.push('Selecione a unidade de medida.');
    if (!Number.isFinite(minimum) || minimum < 0) errors.push('Estoque mínimo deve ser zero ou maior.');
    if (!editingId && (!Number.isFinite(initial) || initial < 0)) errors.push('Saldo inicial deve ser zero ou maior.');

    const items = dbSnapshot?.stockItems || [];
    const duplicate = items.find(x =>
      x && x.id !== editingId && (
        (code && x.code && norm(x.code) === norm(code)) ||
        norm(x.name) === norm(name)
      )
    );
    if (duplicate) errors.push('Já existe um material cadastrado com esse nome ou código.');

    if (editingId) {
      const existing = items.find(x => x && x.id === editingId);
      if (!existing) {
        errors.push('Material em edição não foi encontrado.');
      } else if (norm(existing.unit) !== norm(unit)) {
        const hasMoves = (dbSnapshot?.stockMovements || []).some(m => m.itemId === editingId);
        if (hasMoves) {
          errors.push(`Não é permitido alterar a unidade de "${existing.name}" (${existing.unit} → ${unit}) após movimentações registradas.`);
        }
      }
    }

    return { ok: errors.length === 0, errors };
  }

  function validateStockMovementInput(item, type, quantity) {
    const errors = [];
    if (!item || item.active === false) {
      errors.push('Material inválido ou inativo.');
      return { ok: false, errors };
    }
    if (type !== 'entry' && type !== 'exit') {
      errors.push('Tipo de movimentação inválido.');
    }
    const qty = num(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      errors.push('Informe uma quantidade maior que zero.');
    } else if (type === 'exit' && qty > Number(item.quantity || 0) + 1e-6) {
      errors.push(`Saldo insuficiente. Disponível: ${item.quantity} ${item.unit}.`);
    }
    return { ok: errors.length === 0, errors };
  }

  function validateHandoverInput(payload) {
    const errors = [];
    if (!payload || typeof payload !== 'object') return { ok: false, errors: ['Dados da passagem ausentes.'] };
    if (!String(payload.outgoing || '').trim()) errors.push('Informe o responsável que está passando o plantão.');
    if (payload.date && !isValidIsoDate(payload.date)) errors.push('Data do plantão inválida.');
    const nfs = Number(payload.notesReceived);
    if (!Number.isInteger(nfs) || nfs < 0) errors.push('Quantidade de notas fiscais deve ser um inteiro zero ou maior.');
    if (payload.priority && !VALID_HANDOVER_PRIORITIES.has(payload.priority)) errors.push('Prioridade de plantão inválida.');
    return { ok: errors.length === 0, errors };
  }

  function validateUserInput({ name, role, pin, requirePin = false }) {
    const errors = [];
    if (!String(name || '').trim()) errors.push('Informe o nome do operador.');
    if (!ALLOWED_ROLES.has(role)) errors.push('Perfil inválido.');
    const cleanPin = String(pin ?? '').trim();
    if (requirePin && !cleanPin) errors.push('Informe um PIN de 4 a 6 dígitos.');
    if (cleanPin && !/^\d{4,6}$/.test(cleanPin)) errors.push('O PIN deve conter de 4 a 6 dígitos numéricos.');
    return { ok: errors.length === 0, errors };
  }

  function validateDbIntegrity(candidate) {
    const issues = [];
    if (!candidate || typeof candidate !== 'object') return { ok: false, issues: ['Estrutura raiz ausente.'] };

    const requiredArrays = ['users', 'withdrawals', 'loansOut', 'loansIn', 'stockItems', 'stockMovements', 'shiftHandovers', 'auditLog'];
    for (const key of requiredArrays) {
      if (!Array.isArray(candidate[key])) issues.push(`Coleção "${key}" inválida.`);
    }
    if (!candidate.users?.length) issues.push('Nenhum usuário cadastrado.');

    const seenProtocols = new Set();
    for (const colName of ['withdrawals', 'loansOut', 'loansIn', 'stockMovements', 'shiftHandovers']) {
      for (const rec of (candidate[colName] || [])) {
        if (!rec || typeof rec !== 'object') {
          issues.push(`Registro nulo em ${colName}.`);
          continue;
        }
        if (rec.protocol) {
          const p = String(rec.protocol).trim().toUpperCase();
          if (seenProtocols.has(p)) issues.push(`Protocolo duplicado na base: ${p}.`);
          seenProtocols.add(p);
        }
      }
    }

    for (const item of (candidate.stockItems || [])) {
      if (!item || typeof item !== 'object' || !item.name) {
        issues.push('Item de estoque sem identificação.');
      } else if (Number.isNaN(Number(item.quantity)) || Number(item.quantity) < -1e-6) {
        issues.push(`Saldo negativo inconsistente em "${item.name}": ${item.quantity}.`);
      }
    }

    return { ok: issues.length === 0, issues };
  }

  async function inspectBackupPayload(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      return { valid: false, error: 'O arquivo JSON não contém um objeto válido.' };
    }
    const coreKeys = ['withdrawals', 'loansOut', 'loansIn', 'stockItems', 'shiftHandovers'];
    if (!coreKeys.some(k => Array.isArray(parsed[k]))) {
      return { valid: false, error: 'Arquivo não corresponde ao formato do Almox Hospitalar.' };
    }

    const data = typeof normalizeDb === 'function' ? normalizeDb(parsed) : parsed;
    const integrity = validateDbIntegrity(data);
    const meta = parsed._backupMeta && typeof parsed._backupMeta === 'object' ? parsed._backupMeta : null;

    let checksumStatus = 'unhashed-legacy';
    if (meta && typeof meta.checksumSha256 === 'string' && meta.checksumSha256 && typeof CryptoService !== 'undefined') {
      const payloadToHash = { ...parsed };
      delete payloadToHash._backupMeta;
      const canonical = typeof CryptoService.canonicalJson === 'function'
        ? CryptoService.canonicalJson(payloadToHash)
        : JSON.stringify(payloadToHash);
      const computed = await CryptoService.sha256Hex(canonical);
      checksumStatus = computed === meta.checksumSha256 ? 'verified' : 'mismatch';
    }

    const counts = {
      users: (data.users || []).length,
      withdrawals: (data.withdrawals || []).length,
      loansOut: (data.loansOut || []).length,
      loansIn: (data.loansIn || []).length,
      stockItems: (data.stockItems || []).length,
      stockMovements: (data.stockMovements || []).length,
      shiftHandovers: (data.shiftHandovers || []).length,
      auditLog: (data.auditLog || []).length
    };

    return {
      valid: integrity.ok && checksumStatus !== 'mismatch',
      integrity,
      checksumStatus,
      meta,
      counts,
      data,
      error: checksumStatus === 'mismatch'
        ? 'Falha na verificação SHA-256: o arquivo foi alterado ou corrompido após a exportação.'
        : (!integrity.ok ? integrity.issues.join(' ') : null)
    };
  }

  return {
    VALID_WITHDRAWAL_STATUSES,
    VALID_LOAN_STATUSES,
    ALLOWED_ROLES,
    num,
    norm,
    isValidIsoDate,
    isValidMonth,
    validateItemsList,
    protocolExistsAnywhere,
    allocateUniqueProtocol,
    validateWithdrawalInput,
    validateLoanOutInput,
    validateLoanInInput,
    validateStockItemInput,
    validateStockMovementInput,
    validateHandoverInput,
    validateUserInput,
    validateDbIntegrity,
    inspectBackupPayload
  };
})();
