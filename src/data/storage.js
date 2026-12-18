const BACKUP_RECEIPT_KEY = 'almox_backup_receipt_v1';
const DB_KEY = 'almox_v44_db_v1';

// Sementes iniciais sem armazenamento de PIN em texto puro após inicialização/derivação PBKDF2.
const INITIAL_FACTORY_SEEDS = Object.freeze({
  'Almoxarife 01': '1234',
  'Supervisor Plantão': '9999'
});

const defaultDb = {
  schemaVersion: 4,
  revision: 0,
  stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
  lastModifiedBy: '',
  lastModifiedAt: '',
  users: [
    { name: 'Operador Padrão', role: 'Almoxarife', hasPin: false, active: true },
    { name: 'Almoxarife 01', role: 'Almoxarife', hasPin: true, factorySeed: true, active: true },
    { name: 'Supervisor Plantão', role: 'Supervisor', hasPin: true, factorySeed: true, active: true }
  ],
  activeOperator: 'Operador Padrão',
  withdrawals: [],
  loansOut: [],
  loansIn: [],
  stockItems: [],
  stockMovements: [],
  shiftHandovers: [],
  auditLog: [],
  deletedRecords: [],
  dismissedBatches: [],
  generationId: 'default',
  restoredAt: 0,
  lastBackupAt: null
};

function cloneDefaultDb() {
  return JSON.parse(JSON.stringify(defaultDb));
}

function normalizeUserRecord(u) {
  if (!u || typeof u !== 'object') return null;
  const copy = { ...u };
  copy.name = String(copy.name || '').trim();
  if (!copy.name) return null;
  copy.role = ['Almoxarife', 'Supervisor', 'Conferente'].includes(copy.role) ? copy.role : 'Almoxarife';
  copy.active = copy.active !== false;
  copy.hasPin = Boolean((copy.pinHash && copy.pinSalt) || (typeof copy.pin === 'string' && copy.pin.trim()) || copy.hasPin);
  return copy;
}

function normalizeDb(parsed) {
  const base = cloneDefaultDb();
  const data = parsed && typeof parsed === 'object' ? parsed : {};
  const rawUsers = Array.isArray(data.users) && data.users.length ? data.users : base.users;
  const normalizedUsers = rawUsers.map(normalizeUserRecord).filter(Boolean);
  return {
    ...base,
    ...data,
    schemaVersion: Number.isFinite(Number(data.schemaVersion)) ? Number(data.schemaVersion) : 3,
    revision: Number.isFinite(Number(data.revision)) ? Number(data.revision) : 0,
    stationId: typeof data.stationId === 'string' && data.stationId ? data.stationId : base.stationId,
    users: normalizedUsers.length ? normalizedUsers : base.users,
    withdrawals: Array.isArray(data.withdrawals) ? data.withdrawals : [],
    loansOut: Array.isArray(data.loansOut) ? data.loansOut : [],
    loansIn: Array.isArray(data.loansIn) ? data.loansIn : [],
    stockItems: Array.isArray(data.stockItems) ? data.stockItems : [],
    stockMovements: Array.isArray(data.stockMovements) ? data.stockMovements : [],
    shiftHandovers: Array.isArray(data.shiftHandovers) ? data.shiftHandovers : [],
    auditLog: Array.isArray(data.auditLog) ? data.auditLog : [],
    deletedRecords: Array.isArray(data.deletedRecords) ? data.deletedRecords : [],
    dismissedBatches: Array.isArray(data.dismissedBatches) ? data.dismissedBatches : [],
    generationId: typeof data.generationId === 'string' && data.generationId ? data.generationId : 'default',
    restoredAt: Number.isFinite(Number(data.restoredAt)) ? Number(data.restoredAt) : 0
  };
}

let dbStorageLoadError = null;

function loadDb() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return cloneDefaultDb();
    const parsed = JSON.parse(raw);
    dbStorageLoadError = null;
    return normalizeDb(parsed);
  } catch (e) {
    dbStorageLoadError = e;
    return cloneDefaultDb();
  }
}

let db = loadDb();

function serializeSafeDb(candidate) {
  const clean = normalizeDb(candidate);
  clean.users = clean.users.map(u => (typeof CryptoService !== 'undefined' ? CryptoService.sanitizeUserForExport(u) : u));
  return JSON.stringify(clean);
}

function saveDb(options = {}) {
  const nowIso = new Date().toISOString();
  if (!options.keepRevision) {
    db.revision = Number(db.revision || 0) + 1;
  }
  db.schemaVersion = typeof PersistenceService !== 'undefined' ? PersistenceService.SCHEMA_VERSION : 4;
  db.stationId = typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : (db.stationId || 'local');
  db.lastModifiedAt = nowIso;
  db.lastModifiedBy = db.activeOperator || '';

  let serialized;
  try {
    serialized = serializeSafeDb(db);
    localStorage.setItem(DB_KEY, serialized);
    if (typeof PythonStorageBridge !== 'undefined' && PythonStorageBridge.isEnabled()) {
      PythonStorageBridge.persist(JSON.parse(serialized)).catch(() => {});
    }
    const banner = document.getElementById('globalErrorBanner');
    if (banner && banner.textContent.includes('Falha crítica ao gravar dados')) {
      banner.textContent = '';
      banner.className = 'status-msg no-print';
    }
  } catch (err) {
    const errMsg = 'Falha crítica ao gravar dados no navegador (' + (err?.name || 'Erro de armazenamento') + '). Libere espaço ou exporte o backup imediatamente.';
    const banner = document.getElementById('globalErrorBanner');
    if (banner) {
      banner.textContent = errMsg;
      banner.className = 'status-msg err no-print';
    }
    throw new Error(errMsg);
  }

  if (typeof PersistenceService !== 'undefined') {
    PersistenceService.mirrorCurrentSnapshot(db).catch(() => {});
    if (!options.silentBroadcast) {
      PersistenceService.broadcastUpdate({ revision: db.revision, action: options.action || 'save' });
    }
  }

  if (typeof updateBadgesAndAlerts === 'function') updateBadgesAndAlerts();
  if (!options.silentSync) {
    window.dispatchEvent(new CustomEvent('almox:db-saved'));
  }
  return { ok: true, revision: db.revision };
}

function addAudit(action, details, operatorOverride = null, extra = {}) {
  const entry = {
    id: typeof CryptoService !== 'undefined' ? CryptoService.randomId('aud') : ('aud_' + Date.now()),
    isoTs: new Date().toISOString(),
    ts: new Date().toLocaleString('pt-BR'),
    operator: operatorOverride || db.activeOperator,
    stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
    action,
    details,
    ...(extra && typeof extra === 'object' ? extra : {})
  };
  db.auditLog.unshift(entry);
  if (db.auditLog.length > 1000) {
    const overflow = db.auditLog.splice(1000);
    if (typeof PersistenceService !== 'undefined') {
      PersistenceService.archiveAuditOverflow(overflow).catch(() => {});
    }
  }
  return entry;
}

function nextProtocol(prefix, list) {
  if (typeof ValidationService !== 'undefined') {
    return ValidationService.allocateUniqueProtocol(prefix, list, db);
  }
  const regex = new RegExp(`^${prefix}-(\\d+)$`);
  const next = (Array.isArray(list) ? list : []).reduce((max, item) => {
    const match = regex.exec(String(item?.protocol || ''));
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0) + 1;
  return `${prefix}-${String(next).padStart(2, '0')}`;
}

async function syncBeforeAction() {
  // Recarrega possíveis atualizações gravadas por outra aba do mesmo navegador antes de operar.
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (raw) {
      const disk = normalizeDb(JSON.parse(raw));
      if (Number(disk.revision || 0) > Number(db.revision || 0)) {
        const currentOp = db.activeOperator;
        db = disk;
        if (currentOp && db.users.some(u => u.name === currentOp && u.active !== false)) {
          db.activeOperator = currentOp;
        }
      }
    }
  } catch {}
  if (typeof window.syncSharedBackupNow === 'function') {
    await window.syncSharedBackupNow();
  }
}

const Repository = (() => {
  const inFlightKeys = new Set();
  const committedKeys = new Map();
  const IDEMPOTENCY_TTL_MS = 120000;

  function pruneCommitted() {
    const now = Date.now();
    for (const [k, info] of committedKeys.entries()) {
      if (now - info.at > IDEMPOTENCY_TTL_MS) committedKeys.delete(k);
    }
  }

  async function transact(opName, mutatorFn, options = {}) {
    const {
      idempotencyKey = null,
      requiredPermission = null,
      actorOverride = null,
      silentSync = false,
      validateAfter = true
    } = options;

    pruneCommitted();

    if (idempotencyKey) {
      const cacheKey = `${opName}:${idempotencyKey}`;
      if (inFlightKeys.has(cacheKey)) {
        return { ok: false, duplicate: true, error: 'Operação já está em processamento.' };
      }
      if (committedKeys.has(cacheKey)) {
        return { ok: true, duplicate: true, result: committedKeys.get(cacheKey).result };
      }
      inFlightKeys.add(cacheKey);
    }

    const previousSnapshot = JSON.parse(JSON.stringify(db));
    const workingCopy = JSON.parse(JSON.stringify(db));

    try {
      if (requiredPermission && typeof AuthService !== 'undefined') {
        AuthService.assertAuthorized(requiredPermission, actorOverride, workingCopy);
      }

      const prevRef = db;
      db = workingCopy;
      let mutResult;
      try {
        mutResult = await mutatorFn(workingCopy);
      } catch (err) {
        db = prevRef;
        throw err;
      }

      if (mutResult && mutResult.abort) {
        db = previousSnapshot;
        return { ok: false, error: mutResult.error || 'Operação cancelada.' };
      }

      if (validateAfter && typeof ValidationService !== 'undefined') {
        const integrity = ValidationService.validateDbIntegrity(workingCopy);
        if (!integrity.ok) {
          db = previousSnapshot;
          return { ok: false, error: integrity.issues.join(' ') };
        }
      }

      db = workingCopy;
      saveDb({ silentSync, action: opName });

      if (idempotencyKey) {
        committedKeys.set(`${opName}:${idempotencyKey}`, { at: Date.now(), result: mutResult });
      }
      return { ok: true, result: mutResult, revision: db.revision };
    } catch (err) {
      db = previousSnapshot;
      return { ok: false, error: err?.message || 'Falha ao persistir a operação.' };
    } finally {
      if (idempotencyKey) inFlightKeys.delete(`${opName}:${idempotencyKey}`);
    }
  }

  return {
    transact,
    newIdempotencyKey: (prefix = 'op') => (
      typeof CryptoService !== 'undefined' ? CryptoService.randomId(prefix) : `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    )
  };
})();

const StorageReadyPromise = (async () => {
  const currentSchema = Number(db.schemaVersion || 0);
  let rawStored = null;
  try { rawStored = localStorage.getItem(DB_KEY); } catch {}

  // Auto-recupera do IndexedDB apenas quando localStorage existir porém estiver corrompido.
  if (dbStorageLoadError && typeof PersistenceService !== 'undefined') {
    const recovered = await PersistenceService.recoverCurrentFromIdb();
    if (recovered && typeof ValidationService !== 'undefined') {
      const check = ValidationService.validateDbIntegrity(normalizeDb(recovered));
      if (check.ok) {
        db = normalizeDb(recovered);
        try { localStorage.setItem(DB_KEY, serializeSafeDb(db)); } catch {}
        addAudit('Recuperação automática', 'Base restaurada a partir do espelho transacional IndexedDB após falha de leitura local.');
      }
    }
  }

  let upgradedAnyUser = false;
  if (typeof CryptoService !== 'undefined') {
    if (rawStored && currentSchema < PersistenceService.SCHEMA_VERSION) {
      try {
        const rawParsed = JSON.parse(rawStored);
        await PersistenceService.savePreMigrationBackup(rawParsed, `v${currentSchema || 3}_to_v${PersistenceService.SCHEMA_VERSION}`);
      } catch {}
    }

    for (const user of (db.users || [])) {
      if (typeof user.pin === 'string' && user.pin.trim()) {
        const upgraded = await CryptoService.upgradeUserRecord(user);
        if (upgraded) upgradedAnyUser = true;
      } else if (user.factorySeed && !user.pinHash && Object.hasOwn(INITIAL_FACTORY_SEEDS, user.name)) {
        const cred = await CryptoService.createPinCredential(INITIAL_FACTORY_SEEDS[user.name]);
        Object.assign(user, cred, { factorySeed: true });
        upgradedAnyUser = true;
      }
    }
  }

  if (currentSchema < (typeof PersistenceService !== 'undefined' ? PersistenceService.SCHEMA_VERSION : 4) || upgradedAnyUser) {
    if (typeof ValidationService !== 'undefined') {
      const integrity = ValidationService.validateDbIntegrity(db);
      if (!integrity.ok && typeof PersistenceService !== 'undefined') {
        const fallback = await PersistenceService.loadPreMigrationBackup();
        if (fallback) db = normalizeDb(fallback);
      }
    }
    try {
      db.schemaVersion = typeof PersistenceService !== 'undefined' ? PersistenceService.SCHEMA_VERSION : 4;
      localStorage.setItem(DB_KEY, serializeSafeDb(db));
    } catch {}
  }

  if (typeof PythonStorageBridge !== 'undefined' && PythonStorageBridge.isPythonOrigin()) {
    const pythonState = await PythonStorageBridge.initialize(db, Boolean(rawStored));
    if (pythonState?.enabled && pythonState.data) {
      db = normalizeDb(pythonState.data);
      try { localStorage.setItem(DB_KEY, serializeSafeDb(db)); } catch {}
    }
  }

  if (typeof PersistenceService !== 'undefined') {
    await PersistenceService.mirrorCurrentSnapshot(db);
  }
})();
