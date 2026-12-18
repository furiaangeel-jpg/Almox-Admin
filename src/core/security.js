class AuthorizationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthorizationError';
  }
}

const AuthService = (() => {
  const SESSION_KEY = 'almox_auth_session_v1';
  const THROTTLE_KEY = 'almox_auth_throttle_v1';
  const INACTIVITY_LIMIT_MS = 10 * 60 * 1000;

  const SECURITY_NOTICE = 'Autenticação local (PBKDF2-SHA256 + salt por operador). Controles executados no navegador não substituem autenticação corporativa com servidor e podem ser contornados com acesso direto ao dispositivo ou DevTools.';

  const ROLE_PERMISSIONS = Object.freeze({
    Supervisor: new Set([
      'ops:read',
      'withdrawal:write',
      'withdrawal:status',
      'loan:write',
      'stock:move',
      'stock:admin',
      'handover:write',
      'handover:validate',
      'record:delete',
      'user:manage',
      'backup:export',
      'backup:import'
    ]),
    Almoxarife: new Set([
      'ops:read',
      'withdrawal:write',
      'withdrawal:status',
      'loan:write',
      'stock:move',
      'stock:admin',
      'handover:write',
      'backup:export'
    ]),
    Conferente: new Set([
      'ops:read',
      'withdrawal:write',
      'loan:write',
      'handover:write',
      'backup:export'
    ])
  });

  const PERMISSION_LABELS = Object.freeze({
    'ops:read': 'Consultar plataforma',
    'withdrawal:write': 'Registrar ou editar retirada',
    'withdrawal:status': 'Alterar status/ERP da retirada',
    'loan:write': 'Registrar empréstimo ou devolução',
    'stock:move': 'Movimentar saldo de estoque',
    'stock:admin': 'Cadastrar ou editar material do catálogo',
    'handover:write': 'Registrar passagem de plantão',
    'handover:validate': 'Validar passagem de plantão (Supervisor)',
    'record:delete': 'Excluir ou cancelar registros (Supervisor)',
    'user:manage': 'Gerenciar operadores e acessos (Supervisor)',
    'backup:export': 'Exportar backup JSON / CSV',
    'backup:import': 'Restaurar ou importar backup (Supervisor)'
  });

  function opKey(name) {
    return String(name || '').trim().toLocaleLowerCase('pt-BR');
  }

  function getThrottleMap() {
    try {
      const raw = localStorage.getItem(THROTTLE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function saveThrottleMap(map) {
    try {
      localStorage.setItem(THROTTLE_KEY, JSON.stringify(map));
    } catch {}
  }

  function getLockState(operatorName) {
    const key = opKey(operatorName);
    const entry = getThrottleMap()[key];
    if (!entry) return { locked: false, remainingSec: 0, failures: 0 };
    const now = Date.now();
    const lockUntil = Number(entry.lockUntil || 0);
    if (lockUntil > now) {
      return {
        locked: true,
        remainingSec: Math.max(1, Math.ceil((lockUntil - now) / 1000)),
        failures: Number(entry.failures || 0)
      };
    }
    return { locked: false, remainingSec: 0, failures: Number(entry.failures || 0) };
  }

  function registerFailedAttempt(operatorName) {
    const key = opKey(operatorName);
    const map = getThrottleMap();
    const cur = map[key] || { failures: 0, lockUntil: 0 };
    const failures = Number(cur.failures || 0) + 1;
    let cooldownMs = 0;
    if (failures >= 8) cooldownMs = 300000;
    else if (failures >= 5) cooldownMs = 60000;
    else if (failures >= 3) cooldownMs = 15000;
    map[key] = {
      failures,
      lockUntil: cooldownMs ? Date.now() + cooldownMs : 0
    };
    saveThrottleMap(map);
    if (cooldownMs && typeof addAudit === 'function') {
      addAudit(
        'Tentativa de PIN bloqueada',
        `Operador "${operatorName}" bloqueado por ${Math.round(cooldownMs / 1000)}s após ${failures} falha(s).`,
        operatorName
      );
      try { saveDb({ silentSync: true, keepRevision: true }); } catch {}
    }
    return { failures, cooldownSec: Math.round(cooldownMs / 1000) };
  }

  function clearThrottle(operatorName) {
    const key = opKey(operatorName);
    const map = getThrottleMap();
    if (map[key]) {
      delete map[key];
      saveThrottleMap(map);
    }
  }

  function readSession() {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeSession(session) {
    try {
      if (!session) sessionStorage.removeItem(SESSION_KEY);
      else sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
    } catch {}
  }

  function findActiveUser(name, snapshot = null) {
    const targetDb = snapshot || (typeof db !== 'undefined' ? db : null);
    if (!targetDb || !Array.isArray(targetDb.users)) return null;
    return targetDb.users.find(u => u && u.name === name && u.active !== false) || null;
  }

  function isAuthenticated() {
    const session = readSession();
    if (!session || !session.authenticated || !session.operatorName) return false;
    const now = Date.now();
    if (now - Number(session.lastActivityAt || 0) > INACTIVITY_LIMIT_MS) {
      writeSession(null);
      return false;
    }
    const user = findActiveUser(session.operatorName);
    return Boolean(user);
  }

  function getSession() {
    if (!isAuthenticated()) return null;
    return readSession();
  }

  function touchActivity() {
    const session = readSession();
    if (!session || !session.authenticated) return;
    session.lastActivityAt = Date.now();
    writeSession(session);
  }

  function hasPermission(role, permission) {
    const set = ROLE_PERMISSIONS[role];
    return Boolean(set && set.has(permission));
  }

  function assertAuthorized(permission, actorOverride = null, dbSnapshot = null) {
    const session = getSession();
    if (!session) {
      throw new AuthorizationError('Sessão não autenticada. Faça login para executar esta operação.');
    }
    const actorName = actorOverride || session.operatorName;
    const user = findActiveUser(actorName, dbSnapshot);
    if (!user) {
      throw new AuthorizationError(`Operador "${actorName}" inativo ou não encontrado.`);
    }
    if (!hasPermission(user.role, permission)) {
      const desc = PERMISSION_LABELS[permission] || permission;
      throw new AuthorizationError(`Acesso negado: o perfil "${user.role}" não possui permissão para "${desc}".`);
    }
    return user;
  }

  async function verifyCredential(operatorName, pinInput) {
    if (typeof StorageReadyPromise !== 'undefined') await StorageReadyPromise;
    const user = findActiveUser(operatorName);
    if (!user) return { ok: false, error: 'Operador inválido ou inativo.' };

    const lock = getLockState(operatorName);
    if (lock.locked) {
      return {
        ok: false,
        locked: true,
        remainingSec: lock.remainingSec,
        error: `Muitas tentativas incorretas. Aguarde ${lock.remainingSec}s para tentar novamente.`
      };
    }

    if (!user.hasPin && !user.pinHash) {
      return {
        ok: false,
        needsSetup: true,
        error: 'Este operador ainda não possui PIN configurado. Defina um PIN de primeiro acesso.'
      };
    }

    const res = await CryptoService.verifyPin(pinInput, user);
    if (!res.ok) {
      const info = registerFailedAttempt(operatorName);
      return {
        ok: false,
        error: info.cooldownSec
          ? `PIN incorreto. Bloqueio temporário de ${info.cooldownSec}s ativado.`
          : `PIN incorreto (${info.failures} tentativa(s) falha(s)).`
      };
    }

    clearThrottle(operatorName);
    if (res.upgraded) {
      await CryptoService.upgradeUserRecord(user);
      try { saveDb({ silentSync: true }); } catch {}
    }
    return { ok: true, user };
  }

  async function loginWithPin(operatorName, pinInput) {
    const result = await verifyCredential(operatorName, pinInput);
    if (!result.ok) return result;

    const user = result.user;
    db.activeOperator = user.name;
    addAudit('Login na plataforma', `Sessão iniciada por ${user.name} (${user.role})`, user.name);
    try { saveDb({ silentSync: true }); } catch {}

    const now = Date.now();
    const session = {
      authenticated: true,
      operatorName: user.name,
      role: user.role,
      stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
      tabId: typeof PersistenceService !== 'undefined' ? PersistenceService.tabId : 'tab',
      authenticatedAt: now,
      lastActivityAt: now
    };
    writeSession(session);
    return { ok: true, user, session };
  }

  async function setupFirstPinAndLogin(operatorName, pin, confirmPin) {
    if (typeof StorageReadyPromise !== 'undefined') await StorageReadyPromise;
    const user = findActiveUser(operatorName);
    if (!user) return { ok: false, error: 'Operador inválido ou inativo.' };
    if (user.hasPin && user.pinHash) {
      return { ok: false, error: 'Este operador já possui PIN configurado.' };
    }
    const cleanPin = String(pin || '').trim();
    const cleanConfirm = String(confirmPin || '').trim();
    if (!/^\d{4,6}$/.test(cleanPin)) {
      return { ok: false, error: 'O PIN deve conter de 4 a 6 números.' };
    }
    if (cleanPin !== cleanConfirm) {
      return { ok: false, error: 'Os PINs digitados não conferem.' };
    }

    const cred = await CryptoService.createPinCredential(cleanPin);
    Object.assign(user, cred, { factorySeed: false });
    delete user.pin;
    db.activeOperator = user.name;
    addAudit('Configuração de PIN inicial', `Operador ${user.name} definiu PIN pessoal no primeiro acesso.`, user.name);
    saveDb({ silentSync: true });

    const now = Date.now();
    const session = {
      authenticated: true,
      operatorName: user.name,
      role: user.role,
      stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
      tabId: typeof PersistenceService !== 'undefined' ? PersistenceService.tabId : 'tab',
      authenticatedAt: now,
      lastActivityAt: now
    };
    writeSession(session);
    return { ok: true, user, session };
  }

  async function resetOperatorPinBySupervisor(targetOperatorName, supervisorName, supervisorPin, newPin, confirmPin) {
    if (typeof StorageReadyPromise !== 'undefined') await StorageReadyPromise;

    const target = findActiveUser(targetOperatorName);
    if (!target) return { ok: false, error: 'Operador selecionado inválido ou inativo.' };
    if (!target.hasPin && !target.pinHash && !target.pin) {
      return { ok: false, error: 'Esta conta ainda está no primeiro acesso. Selecione-a na tela de login e defina o PIN inicial.' };
    }
    if (target.name === supervisorName) {
      return { ok: false, error: 'O Supervisor autorizador precisa ser diferente do operador que terá o PIN redefinido.' };
    }

    const cleanPin = String(newPin || '').trim();
    const cleanConfirm = String(confirmPin || '').trim();
    if (!/^\\d{4,6}$/.test(cleanPin)) {
      return { ok: false, error: 'O novo PIN deve conter de 4 a 6 números.' };
    }
    if (cleanPin !== cleanConfirm) {
      return { ok: false, error: 'Os novos PINs digitados não conferem.' };
    }

    const supervisor = findActiveUser(supervisorName);
    if (!supervisor || supervisor.role !== 'Supervisor' || !hasPermission(supervisor.role, 'user:manage')) {
      return { ok: false, error: 'Somente um Supervisor ativo pode autorizar esta redefinição.' };
    }

    const authorization = await verifyCredential(supervisorName, supervisorPin);
    if (!authorization.ok) return authorization;
    if (authorization.user.role !== 'Supervisor' || !hasPermission(authorization.user.role, 'user:manage')) {
      return { ok: false, error: 'O perfil informado não possui permissão para redefinir PINs.' };
    }

    const previousUser = { ...target };
    const previousAudit = Array.isArray(db.auditLog) ? db.auditLog.slice() : [];
    const previousMeta = {
      revision: db.revision,
      schemaVersion: db.schemaVersion,
      stationId: db.stationId,
      lastModifiedAt: db.lastModifiedAt,
      lastModifiedBy: db.lastModifiedBy
    };

    try {
      const credential = await CryptoService.createPinCredential(cleanPin);
      Object.assign(target, credential, { hasPin: true, factorySeed: false });
      delete target.pin;

      addAudit(
        'Redefinição de PIN',
        `PIN de ${target.name} redefinido mediante autorização do Supervisor ${authorization.user.name}.`,
        authorization.user.name
      );
      saveDb({ silentSync: true });
      clearThrottle(target.name);

      return { ok: true, user: target };
    } catch (error) {
      Object.keys(target).forEach(key => delete target[key]);
      Object.assign(target, previousUser);
      db.auditLog = previousAudit;
      Object.assign(db, previousMeta);
      return {
        ok: false,
        error: 'Não foi possível salvar a redefinição no navegador. Nenhum PIN foi confirmado como alterado.'
      };
    }
  }

  function logout(reason = 'Saída manual do operador') {
    const prev = readSession();
    writeSession(null);
    if (prev?.operatorName && typeof addAudit === 'function') {
      addAudit('Sessão encerrada', `${prev.operatorName}: ${reason}`, prev.operatorName);
      try { saveDb({ silentSync: true, keepRevision: true }); } catch {}
    }
  }

  function switchSessionOperator(confirmedName, verifiedUser) {
    const now = Date.now();
    const session = readSession() || {};
    writeSession({
      ...session,
      authenticated: true,
      operatorName: confirmedName,
      role: verifiedUser?.role || 'Almoxarife',
      stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
      tabId: typeof PersistenceService !== 'undefined' ? PersistenceService.tabId : 'tab',
      authenticatedAt: session.authenticatedAt || now,
      lastActivityAt: now
    });
  }

  return {
    SECURITY_NOTICE,
    ROLE_PERMISSIONS,
    PERMISSION_LABELS,
    INACTIVITY_LIMIT_MS,
    isAuthenticated,
    getSession,
    switchSessionOperator,
    touchActivity,
    hasPermission,
    assertAuthorized,
    getLockState,
    verifyCredential,
    loginWithPin,
    setupFirstPinAndLogin,
    resetOperatorPinBySupervisor,
    logout
  };
})();
