const BACKUP_RECEIPT_KEY = 'almox_backup_receipt_v1';
const DB_KEY = 'almox_v44_db_v1';
const REMOVED_DEFAULT_OPERATORS = new Set(['Operador Padrão', 'Almoxarife 01', 'Supervisor Plantão']);

const defaultDb = {
  users: [],
  activeOperator: '',
  withdrawals: [],
  loansOut: [],
  loansIn: [],
  stockItems: [],
  stockMovements: [],
  shiftHandovers: [],
  auditLog: [],
  lastBackupAt: null
};

function cloneDefaultDb() {
  return JSON.parse(JSON.stringify(defaultDb));
}

function loadDb() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return cloneDefaultDb();
    const parsed = JSON.parse(raw);
    const originalUsers = Array.isArray(parsed.users) ? parsed.users : [];
    const users = originalUsers.filter(user =>
      !REMOVED_DEFAULT_OPERATORS.has(String(user?.name || '').trim())
    );
    const activeUsers = users.filter(user => user.active !== false);
    const activeOperator = activeUsers.some(user => user.name === parsed.activeOperator)
      ? parsed.activeOperator
      : (activeUsers[0]?.name || '');
    const normalized = {
      ...cloneDefaultDb(),
      ...parsed,
      activeOperator,
      users,
      withdrawals: Array.isArray(parsed.withdrawals) ? parsed.withdrawals : [],
      loansOut: Array.isArray(parsed.loansOut) ? parsed.loansOut : [],
      loansIn: Array.isArray(parsed.loansIn) ? parsed.loansIn : [],
      stockItems: Array.isArray(parsed.stockItems) ? parsed.stockItems : [],
      stockMovements: Array.isArray(parsed.stockMovements) ? parsed.stockMovements : [],
      shiftHandovers: Array.isArray(parsed.shiftHandovers) ? parsed.shiftHandovers : [],
      auditLog: Array.isArray(parsed.auditLog) ? parsed.auditLog.slice(0, 200) : []
    };

    // Persiste imediatamente a remoção dos operadores genéricos no armazenamento deste navegador.
    const removedLegacyUsers = users.length !== originalUsers.length;
    const operatorChanged = normalized.activeOperator !== (parsed.activeOperator || '');
    if (removedLegacyUsers || operatorChanged) {
      try {
        localStorage.setItem(DB_KEY, JSON.stringify(normalized));
      } catch (storageError) {
        console.error('Não foi possível persistir a limpeza dos operadores antigos.', storageError);
      }
    }
    return normalized;
  } catch (e) {
    console.error('Não foi possível carregar a base local do Almoxarifado.', e);
    return cloneDefaultDb();
  }
}

let db = loadDb();

function saveDb() {
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(db));
  } catch (e) {
    console.error('Não foi possível salvar a base local do Almoxarifado.', e);
  }
  updateBadgesAndAlerts();
}

function addAudit(action, details, operatorOverride = null) {
  const now = new Date();
  const stamp = now.toLocaleString('pt-BR');
  const operator = operatorOverride || db.activeOperator || 'Operador não identificado';
  const previous = db.auditLog[0];
  const sameAction = previous &&
    previous.operator === operator &&
    previous.action === action &&
    previous.details === details &&
    now.getTime() - Number(previous.lastAt || previous.createdAt || 0) <= 5 * 60 * 1000;

  if (sameAction) {
    previous.count = Number(previous.count || 1) + 1;
    previous.lastAt = now.getTime();
    previous.lastTs = stamp;
  } else {
    db.auditLog.unshift({
      ts: stamp,
      lastTs: stamp,
      createdAt: now.getTime(),
      lastAt: now.getTime(),
      count: 1,
      operator,
      action,
      details
    });
  }
  // Guarda até 200 grupos de atividades, sem apagar o histórico recente.
  if (db.auditLog.length > 200) db.auditLog.length = 200;
}

function nextProtocol(prefix, list) {
  return `${prefix}-${String(list.length + 1).padStart(6, '0')}`;
}
