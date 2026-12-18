(() => {
  const SHARED_BACKUP_FILE = 'almox_backup.json';
  const SYNC_BASELINE_KEY = 'almox_backup_sync_baseline_v1';
  const TOMBSTONE_TTL_MS = 90 * 24 * 60 * 60 * 1000;
  const COLLECTIONS = ['withdrawals', 'loansOut', 'loansIn', 'stockItems', 'stockMovements', 'shiftHandovers'];
  const writeAccess = { mode: 'readwrite' };

  const status = document.getElementById('autoBackupStatus');
  const configure = document.getElementById('configureBackupFolder');
  const authorized = document.getElementById('backupFolderAuthorized');
  const forceBackup = document.getElementById('forceBackupBtn');
  const headerSyncBtn = document.getElementById('headerBackupSyncBtn');
  const syncModal = document.getElementById('backupSyncModal');
  const syncModalTitle = document.getElementById('backupSyncModalTitle');
  const syncModalDesc = document.getElementById('backupSyncModalDesc');
  const syncModalError = document.getElementById('backupSyncModalError');
  const syncModalAccept = document.getElementById('backupSyncModalAccept');
  const syncModalDismiss = document.getElementById('backupSyncModalDismiss');
  const supported = typeof window.showDirectoryPicker === 'function' && !!navigator.locks;

  let folder;
  let syncTimer = null;
  let lastSyncNote = '';
  let lastSyncFailed = false;
  let pendingRestoreInspection = null;
  let pendingRestoreFileName = '';

  function setSyncModalError(message = '') {
    if (!syncModalError) return;
    syncModalError.textContent = message;
    syncModalError.className = message ? 'status-msg err' : 'status-msg';
  }

  function showBackupStatus(message, failure = false) {
    let lastSaved;
    try { lastSaved = localStorage.getItem(BACKUP_RECEIPT_KEY); } catch {}
    const suffix = lastSaved ? ' Última sincronização: ' + new Date(lastSaved).toLocaleString('pt-BR') + '.' : '';
    if (!status) return;
    status.hidden = false;
    status.classList.toggle('backup-status-error', failure);
    const full = message + suffix;
    if (status.textContent !== full) status.textContent = full;
    if (failure && syncModal && !syncModal.classList.contains('hidden')) {
      setSyncModalError(message);
    }
  }

  function closeSyncPromptModal() {
    if (!syncModal) return;
    syncModal.classList.add('hidden');
    setSyncModalError('');
  }

  function openSyncPromptModal(needsRenewal) {
    if (!supported || !syncModal) return;
    if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) return;
    setSyncModalError('');
    if (syncModalTitle) {
      syncModalTitle.textContent = needsRenewal
        ? 'Renovar sincronização compartilhada'
        : 'Ativar sincronização automática';
    }
    if (syncModalDesc) {
      syncModalDesc.textContent = needsRenewal
        ? 'Autorize esta sessão para ler e gravar automaticamente na base compartilhada com os demais operadores.'
        : 'Selecione a pasta "bkps" ao lado do index.html para manter seus registros sincronizados com as demais máquinas.';
    }
    if (syncModalAccept) {
      syncModalAccept.textContent = needsRenewal
        ? 'Aceitar e sincronizar'
        : 'Selecionar pasta bkps';
    }
    syncModal.classList.remove('hidden');
    setTimeout(() => syncModalAccept?.focus?.(), 40);
  }

  function updateSidebarSyncIndicator(state, label) {
    const pill = document.getElementById('sidebarSyncBadge');
    const txt = document.getElementById('sidebarSyncLabel');
    if (!pill || !txt) return;
    pill.dataset.syncState = state;
    txt.textContent = label;
  }

  function hideBackupSetup() {
    if (configure) configure.hidden = true;
    if (authorized) authorized.hidden = false;
    if (forceBackup) forceBackup.hidden = false;
    if (headerSyncBtn) headerSyncBtn.hidden = true;
    closeSyncPromptModal();
    updateSidebarSyncIndicator('ok', 'bkps sincronizado');
    if (lastSyncNote && status) {
      showBackupStatus(lastSyncNote, false);
    } else if (status) {
      status.hidden = true;
      status.textContent = '';
    }
  }

  function showPendingAuthorization(needsRenewal) {
    if (configure) {
      configure.hidden = false;
      configure.textContent = needsRenewal ? 'Renovar permissão da pasta bkps' : 'Autorizar pasta de backup';
    }
    if (authorized) authorized.hidden = true;
    if (forceBackup) forceBackup.hidden = true;
    if (headerSyncBtn) {
      headerSyncBtn.hidden = false;
      headerSyncBtn.textContent = needsRenewal ? 'Renovar bkps' : 'Autorizar bkps';
    }
    updateSidebarSyncIndicator(lastSyncFailed ? 'err' : 'warn', lastSyncFailed ? 'Falha em bkps' : (needsRenewal ? 'Renovar bkps' : 'Local (offline)'));
  }

  async function folderPreference(value) {
    const database = await new Promise((resolve, reject) => {
      const request = indexedDB.open('almox-backup-settings', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('settings');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise((resolve, reject) => {
        const transaction = database.transaction('settings', value ? 'readwrite' : 'readonly');
        const store = transaction.objectStore('settings');
        const request = value ? store.put(value, 'project-backup-folder') : store.get('project-backup-folder');
        transaction.oncomplete = () => resolve(request.result);
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
    } finally {
      database.close();
    }
  }

  function stableSortValue(value) {
    if (Array.isArray(value)) return value.map(stableSortValue);
    if (value && typeof value === 'object') {
      const sorted = {};
      for (const key of Object.keys(value).sort()) {
        if (value[key] !== undefined) sorted[key] = stableSortValue(value[key]);
      }
      return sorted;
    }
    return value;
  }

  function stableStringify(value) {
    return JSON.stringify(stableSortValue(value));
  }

  function stripSyncFields(item) {
    if (!item || typeof item !== 'object') return item;
    const copy = { ...item };
    delete copy._updatedAt;
    delete copy.pin;
    return copy;
  }

  function recordKey(collection, item) {
    if (collection === 'users') {
      return String(item?.name || '').trim().toLocaleLowerCase('pt-BR');
    }
    return String(item?.id || '');
  }

  function recordFingerprint(item) {
    return stableStringify(stripSyncFields(item));
  }

  function parseFlexibleDate(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const str = String(value || '').trim();
    if (!str) return 0;
    const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:,\s*(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(str);
    if (br) {
      const [, dd, mm, yyyy, hh = '0', mi = '0', ss = '0'] = br;
      return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss)).getTime() || 0;
    }
    const iso = Date.parse(str);
    return Number.isFinite(iso) ? iso : 0;
  }

  function effectiveTimestamp(item) {
    const explicit = Number(item?._updatedAt);
    if (Number.isFinite(explicit) && explicit > 0) return explicit;
    return Math.max(
      parseFlexibleDate(item?.updatedAt),
      parseFlexibleDate(item?.validatedAt),
      parseFlexibleDate(item?.returnedAt),
      parseFlexibleDate(item?.createdAt)
    );
  }

  function isFreshDefaultDb(data) {
    const normalized = normalizeDb(data);
    const hasOps = COLLECTIONS.some(col => normalized[col].length > 0) ||
      normalized.auditLog.length > 0 ||
      normalized.deletedRecords.length > 0;
    if (hasOps) return false;
    const defaults = cloneDefaultDb().users.map(u => String(u.name || '').toLowerCase());
    const current = normalized.users.map(u => String(u.name || '').toLowerCase());
    return stableStringify(defaults) === stableStringify(current) && !normalized.users.some(u => u.hasPin && !u.factorySeed);
  }

  function loadBaseline() {
    try {
      const raw = localStorage.getItem(SYNC_BASELINE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  function buildBaseline(data) {
    const normalized = normalizeDb(data);
    const baseline = {
      generationId: normalized.generationId,
      revision: Number(normalized.revision || 0),
      collections: {}
    };
    for (const col of ['users', ...COLLECTIONS]) {
      const map = {};
      for (const item of normalized[col]) {
        const key = recordKey(col, item);
        if (!key) continue;
        map[key] = {
          fp: recordFingerprint(item),
          updatedAt: Number(item?._updatedAt || effectiveTimestamp(item) || 0)
        };
      }
      baseline.collections[col] = map;
    }
    return baseline;
  }

  function saveBaseline(data) {
    try {
      localStorage.setItem(SYNC_BASELINE_KEY, JSON.stringify(buildBaseline(data)));
    } catch {}
  }

  function prepareLocalChanges(localData, baseline, now) {
    const local = normalizeDb(JSON.parse(JSON.stringify(localData)));
    const sameGen = baseline && baseline.generationId === local.generationId;
    const fresh = isFreshDefaultDb(local);

    if (sameGen && baseline.collections) {
      for (const col of ['users', ...COLLECTIONS]) {
        const prevMap = baseline.collections[col] || {};
        const seenKeys = new Set();
        for (const item of local[col]) {
          const key = recordKey(col, item);
          if (!key) continue;
          seenKeys.add(key);
          const prev = prevMap[key];
          const fp = recordFingerprint(item);
          if (!prev || prev.fp !== fp) {
            item._updatedAt = Math.max(now, Number(prev?.updatedAt || 0) + 1, Number(item._updatedAt || 0));
          } else {
            item._updatedAt = Number(item._updatedAt || prev.updatedAt || 0);
          }
        }
        if (col !== 'users') {
          for (const prevKey of Object.keys(prevMap)) {
            if (!seenKeys.has(prevKey)) {
              const existingTomb = local.deletedRecords.find(t => t.collection === col && t.id === prevKey);
              if (existingTomb) {
                existingTomb.deletedAt = Math.max(Number(existingTomb.deletedAt || 0), now);
              } else {
                local.deletedRecords.push({ collection: col, id: prevKey, deletedAt: now });
              }
            }
          }
        }
      }
    } else if (!fresh) {
      for (const col of ['users', ...COLLECTIONS]) {
        for (const item of local[col]) {
          if (!Number(item._updatedAt)) {
            item._updatedAt = effectiveTimestamp(item) || now;
          }
        }
      }
    }
    return local;
  }

  function mergeStockItemConcurrentQty(winner, localItem, remoteItem, localData, remoteData, baseline) {
    if (!localItem || !remoteItem || !baseline?.collections?.stockItems) return winner;
    const id = winner.id;
    const baseEntry = baseline.collections.stockItems[id];
    if (!baseEntry) return winner;
    const localChanged = recordFingerprint(localItem) !== baseEntry.fp;
    const remoteChanged = recordFingerprint(remoteItem) !== baseEntry.fp;
    if (!localChanged || !remoteChanged) return winner;

    const winnerIsLocal = winner === localItem;
    const otherMovements = winnerIsLocal ? remoteData.stockMovements : localData.stockMovements;
    const winnerMovements = winnerIsLocal ? localData.stockMovements : remoteData.stockMovements;
    const winnerMovementIds = new Set(winnerMovements.map(m => m.id));

    let extraDelta = 0;
    for (const move of otherMovements) {
      if (move.itemId !== id || winnerMovementIds.has(move.id)) continue;
      if (baseline.collections.stockMovements?.[move.id]) continue;
      const qty = Number(move.quantity || 0);
      if (!Number.isFinite(qty)) continue;
      extraDelta += move.type === 'entry' ? qty : -qty;
    }
    if (extraDelta !== 0) {
      return {
        ...winner,
        quantity: Number(winner.quantity || 0) + extraDelta,
        _updatedAt: Math.max(Number(localItem._updatedAt || 0), Number(remoteItem._updatedAt || 0), Date.now())
      };
    }
    return winner;
  }

  function pickActiveOperator(preferredName, users) {
    const activeUsers = users.filter(u => u.active !== false);
    const match = activeUsers.find(u => u.name === preferredName);
    return match ? match.name : (activeUsers[0]?.name || 'Operador Padrão');
  }

  function mergeDatabases(localPrepared, remoteRaw, baseline, now) {
    const conflicts = [];
    const local = normalizeDb(localPrepared);
    if (!remoteRaw) {
      return { merged: local, conflicts };
    }
    const remote = normalizeDb(remoteRaw);

    if (remote.generationId !== local.generationId) {
      if (remote.restoredAt > local.restoredAt || (isFreshDefaultDb(local) && remote.restoredAt > 0)) {
        const adopted = normalizeDb(JSON.parse(JSON.stringify(remote)));
        adopted.activeOperator = pickActiveOperator(local.activeOperator, adopted.users);
        return { merged: adopted, conflicts };
      }
      if (local.restoredAt > remote.restoredAt) {
        return { merged: local, conflicts };
      }
    }

    const tombstones = new Map();
    for (const entry of [...remote.deletedRecords, ...local.deletedRecords]) {
      if (!entry || !entry.collection || !entry.id) continue;
      const deletedAt = Number(entry.deletedAt || 0);
      if (!Number.isFinite(deletedAt) || now - deletedAt > TOMBSTONE_TTL_MS) continue;
      const k = `${entry.collection}:${entry.id}`;
      const prev = tombstones.get(k);
      if (!prev || deletedAt > prev.deletedAt) {
        tombstones.set(k, { collection: entry.collection, id: String(entry.id), deletedAt });
      }
    }

    let mergedUsers;
    if (isFreshDefaultDb(local) && remote.users.length) {
      mergedUsers = remote.users.map(u => ({ ...u }));
    } else {
      const userMap = new Map();
      const applyUsers = (list, isLocalSide) => {
        for (const u of list) {
          const key = recordKey('users', u);
          if (!key) continue;
          const ts = Number(u?._updatedAt || 0);
          const existing = userMap.get(key);
          if (!existing) {
            userMap.set(key, { user: { ...u }, ts, isLocalSide });
          } else if (ts > existing.ts || (ts === existing.ts && !isLocalSide && existing.isLocalSide && !Number(existing.user?._updatedAt))) {
            userMap.set(key, { user: { ...u }, ts, isLocalSide });
          }
        }
      };
      applyUsers(remote.users, false);
      applyUsers(local.users, true);
      mergedUsers = [...userMap.values()].map(entry => entry.user);
    }

    const merged = {
      ...cloneDefaultDb(),
      schemaVersion: Math.max(Number(local.schemaVersion || 4), Number(remote.schemaVersion || 4)),
      revision: Math.max(Number(local.revision || 0), Number(remote.revision || 0)),
      users: mergedUsers,
      activeOperator: pickActiveOperator(local.activeOperator, mergedUsers),
      generationId: local.generationId || remote.generationId || 'default',
      restoredAt: Math.max(Number(local.restoredAt || 0), Number(remote.restoredAt || 0)),
      deletedRecords: [...tombstones.values()],
      lastBackupAt: parseFlexibleDate(remote.lastBackupAt) > parseFlexibleDate(local.lastBackupAt)
        ? remote.lastBackupAt
        : (local.lastBackupAt || remote.lastBackupAt || null)
    };

    for (const col of COLLECTIONS) {
      const map = new Map();
      for (const item of remote[col]) {
        const key = recordKey(col, item);
        if (!key) continue;
        map.set(key, { remoteItem: item, localItem: null });
      }
      for (const item of local[col]) {
        const key = recordKey(col, item);
        if (!key) continue;
        const entry = map.get(key);
        if (entry) entry.localItem = item;
        else map.set(key, { remoteItem: null, localItem: item });
      }

      const result = [];
      for (const [id, { remoteItem, localItem }] of map.entries()) {
        const tomb = tombstones.get(`${col}:${id}`);
        let winner = null;
        if (localItem && remoteItem) {
          const localTs = effectiveTimestamp(localItem);
          const remoteTs = effectiveTimestamp(remoteItem);
          const baseFp = baseline?.collections?.[col]?.[id]?.fp;
          const localChanged = !baseFp || recordFingerprint(localItem) !== baseFp;
          const remoteChanged = !baseFp || recordFingerprint(remoteItem) !== baseFp;

          if (localChanged && remoteChanged && recordFingerprint(localItem) !== recordFingerprint(remoteItem)) {
            conflicts.push({
              collection: col,
              id,
              protocol: localItem.protocol || remoteItem.protocol || id,
              kept: localTs > remoteTs ? 'local' : 'remoto'
            });
          }

          winner = localTs > remoteTs ? localItem : remoteItem;
          if (col === 'stockItems') {
            winner = mergeStockItemConcurrentQty(winner, localItem, remoteItem, local, remote, baseline);
          }
        } else {
          winner = localItem || remoteItem;
        }
        if (!winner) continue;
        const winnerTs = effectiveTimestamp(winner);
        if (tomb && tomb.deletedAt > winnerTs) continue;
        result.push({ ...winner });
      }

      if (col !== 'stockItems') {
        result.sort((a, b) => {
          const diff = parseFlexibleDate(b.createdAt) - parseFlexibleDate(a.createdAt);
          if (diff !== 0) return diff;
          return effectiveTimestamp(b) - effectiveTimestamp(a);
        });
      }
      merged[col] = result;
    }

    const auditMap = new Map();
    for (const entry of [...local.auditLog, ...remote.auditLog]) {
      if (!entry || typeof entry !== 'object') continue;
      const key = `${entry.ts || ''}|${entry.operator || ''}|${entry.action || ''}|${entry.details || ''}`;
      if (!auditMap.has(key)) auditMap.set(key, entry);
    }
    merged.auditLog = [...auditMap.values()]
      .sort((a, b) => parseFlexibleDate(b.ts) - parseFlexibleDate(a.ts))
      .slice(0, 1000);

    return { merged, conflicts };
  }

  function sanitizeShareData(data) {
    const clean = normalizeDb(data);
    delete clean.activeOperator;
    delete clean._backupMeta;
    clean.users = clean.users.map(u => (typeof CryptoService !== 'undefined' ? CryptoService.sanitizeUserForExport(u) : u));
    return clean;
  }

  function canonicalForLocal(data) {
    const normalized = normalizeDb(data);
    return stableStringify(normalized);
  }

  function canonicalForShare(data) {
    return stableStringify(sanitizeShareData(data));
  }

  function isValidSnapshot(snapshot) {
    return snapshot && typeof snapshot === 'object' &&
      ['users', 'withdrawals', 'loansOut', 'loansIn', 'auditLog'].every(key => Array.isArray(snapshot[key]));
  }

  async function buildBackupEnvelope(sourceDb, reasonLabel = 'Exportação manual', options = {}) {
    const clean = normalizeDb(JSON.parse(JSON.stringify(sourceDb)));
    clean.users = clean.users.map(u => (typeof CryptoService !== 'undefined' ? CryptoService.sanitizeUserForExport(u) : u));
    delete clean._backupMeta;
    if (options.excludeActiveOperator) {
      delete clean.activeOperator;
    }

    let checksumSha256 = '';
    if (typeof CryptoService !== 'undefined') {
      checksumSha256 = await CryptoService.sha256Hex(CryptoService.canonicalJson(clean));
    }

    return {
      ...clean,
      _backupMeta: {
        formatVersion: '4.0',
        schemaVersion: Number(clean.schemaVersion || 4),
        reason: reasonLabel,
        exportedAt: new Date().toISOString(),
        exportedBy: db?.activeOperator || '',
        stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
        revision: Number(clean.revision || 0),
        generationId: clean.generationId || 'default',
        checksumSha256,
        counts: {
          users: clean.users.length,
          withdrawals: clean.withdrawals.length,
          loansOut: clean.loansOut.length,
          loansIn: clean.loansIn.length,
          stockItems: clean.stockItems.length,
          stockMovements: clean.stockMovements.length,
          shiftHandovers: clean.shiftHandovers.length
        }
      }
    };
  }

  async function readLegacyBackups(destination) {
    const legacyEntries = [];
    const pattern = /^(\d{4}-\d{2}-\d{2}T\d{2})-(\d{2})-(\d{2})-(\d{3})Z_[a-f0-9-]{36}_(auto|restore|manual)\.json$/;
    for await (const [name, operator] of destination.entries()) {
      if (!name.startsWith('op-') || operator.kind !== 'directory') continue;
      for await (const [, station] of operator.entries()) {
        if (station.kind !== 'directory') continue;
        for await (const [fileName, file] of station.entries()) {
          const match = pattern.exec(fileName);
          if (file.kind !== 'file' || !match) continue;
          const [, date, minutes, seconds, millis] = match;
          const time = Date.parse(`${date}:${minutes}:${seconds}.${millis}Z`);
          if (Number.isFinite(time)) legacyEntries.push({ file, time });
        }
      }
    }
    legacyEntries.sort((a, b) => a.time - b.time);
    let combined = null;
    for (const entry of legacyEntries) {
      try {
        const raw = await (await entry.file.getFile()).text();
        const parsed = JSON.parse(raw);
        if (!isValidSnapshot(parsed)) continue;
        combined = combined ? mergeDatabases(parsed, combined, null, entry.time).merged : normalizeDb(parsed);
      } catch {}
    }
    return combined;
  }

  async function readSharedBackupFile(destination) {
    let fileHandle;
    try {
      fileHandle = await destination.getFileHandle(SHARED_BACKUP_FILE);
    } catch (error) {
      if (error.name === 'NotFoundError') {
        return { exists: false, data: null, fileHandle: null, lastModified: 0, size: 0 };
      }
      throw error;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const file = await fileHandle.getFile();
      const raw = await file.text();
      if (raw.trim()) {
        try {
          const parsed = JSON.parse(raw);
          if (isValidSnapshot(parsed)) {
            return {
              exists: true,
              data: parsed,
              fileHandle,
              lastModified: Number(file.lastModified || 0),
              size: Number(file.size || raw.length)
            };
          }
        } catch (error) {
          if (!(error instanceof SyntaxError)) throw error;
        }
      }
      if (attempt === 0) await new Promise(resolve => setTimeout(resolve, 300));
    }
    throw new Error('O arquivo compartilhado está temporariamente ilegível ou em gravação por outra máquina.');
  }

  async function writeSharedBackupFile(destination, data) {
    const shareSafe = sanitizeShareData(data);
    const payload = await buildBackupEnvelope(shareSafe, 'Sincronização compartilhada bkps', { excludeActiveOperator: true });
    const fileHandle = await destination.getFileHandle(SHARED_BACKUP_FILE, { create: true });
    const writable = await fileHandle.createWritable();
    try {
      await writable.write(JSON.stringify(payload, null, 2));
      await writable.close();
    } catch (error) {
      await writable.abort().catch(() => {});
      throw error;
    }
    return [destination.name, SHARED_BACKUP_FILE].join('/');
  }

  function refreshAllViews() {
    if (typeof renderOperatorHeader === 'function') renderOperatorHeader();
    if (typeof refreshCatalogs === 'function') refreshCatalogs();
    if (typeof renderHistory === 'function') renderHistory();
    if (typeof renderLoansOut === 'function') renderLoansOut();
    if (typeof renderLoansInTab === 'function') renderLoansInTab();
    if (typeof renderReports === 'function') renderReports();
    if (typeof renderUsersAndAudit === 'function') renderUsersAndAudit();
    if (typeof renderStock === 'function') renderStock();
    if (typeof renderHandover === 'function') renderHandover();
    if (typeof renderOverview === 'function') renderOverview();
    renderRetentionHistory();
  }

  function syncWithSharedFolder(kind = 'auto') {
    return navigator.locks.request('almox-backup-folder', async () => {
      const destination = folder;
      if (!destination || await destination.queryPermission(writeAccess) !== 'granted') {
        throw new Error('Autorize novamente a pasta de backup.');
      }

      const now = Date.now();
      const baseline = loadBaseline();
      const currentRaw = localStorage.getItem(DB_KEY);
      const localSource = currentRaw ? JSON.parse(currentRaw) : db;
      const localPrepared = prepareLocalChanges(localSource, baseline, now);

      let remoteResult = await readSharedBackupFile(destination);
      let remoteData = remoteResult.data;
      const remoteExists = remoteResult.exists;

      if (!remoteExists) {
        remoteData = await readLegacyBackups(destination);
      }

      // Verifica integridade caso arquivo remoto possua envelope SHA-256.
      if (remoteData?._backupMeta?.checksumSha256 && typeof ValidationService !== 'undefined') {
        const inspect = await ValidationService.inspectBackupPayload(remoteData);
        if (inspect.checksumStatus === 'mismatch') {
          throw new Error('O arquivo almox_backup.json em bkps apresentou divergência SHA-256 (possível corrupção). Sincronização abortada para proteger seus dados.');
        }
      }

      let mergeOut = mergeDatabases(localPrepared, remoteData, baseline, now);
      let merged = mergeOut.merged;
      let conflicts = mergeOut.conflicts;
      let remoteChanged = !remoteExists || !remoteData || canonicalForShare(merged) !== canonicalForShare(remoteData);

      let path = [destination.name, SHARED_BACKUP_FILE].join('/');
      if (remoteChanged || kind === 'manual') {
        if (remoteExists && remoteResult.fileHandle) {
          const latestFile = await remoteResult.fileHandle.getFile().catch(() => null);
          if (latestFile && (Number(latestFile.lastModified || 0) !== remoteResult.lastModified || Number(latestFile.size || 0) !== remoteResult.size)) {
            remoteResult = await readSharedBackupFile(destination);
            remoteData = remoteResult.data;
            mergeOut = mergeDatabases(localPrepared, remoteData, baseline, Date.now());
            merged = mergeOut.merged;
            conflicts = mergeOut.conflicts;
            remoteChanged = !remoteData || canonicalForShare(merged) !== canonicalForShare(remoteData);
          }
        }
        if (remoteChanged || kind === 'manual') {
          path = await writeSharedBackupFile(destination, merged);
        }
      }

      const localChanged = canonicalForLocal(merged) !== canonicalForLocal(localSource);
      if (conflicts.length) {
        merged.auditLog.unshift({
          id: typeof CryptoService !== 'undefined' ? CryptoService.randomId('aud') : ('aud_' + now),
          isoTs: new Date(now).toISOString(),
          ts: new Date(now).toLocaleString('pt-BR'),
          operator: db.activeOperator,
          stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
          action: 'Conflito de sincronização resolvido',
          details: `${conflicts.length} conflito(s) concorrente(s) resolvido(s): ${conflicts.slice(0, 4).map(c => `${c.protocol} (${c.kept})`).join(', ')}`
        });
      }

      if (localChanged || conflicts.length) {
        db = merged;
        saveDb({ silentSync: true, keepRevision: true });
        refreshAllViews();
      } else {
        db = merged;
      }

      saveBaseline(merged);
      localStorage.setItem(BACKUP_RECEIPT_KEY, new Date(now).toISOString());
      lastSyncNote = conflicts.length
        ? `Sincronizado em ${path} com ${conflicts.length} conflito(s) concorrente(s) registrado(s) na auditoria.`
        : `Sincronizado em ${path}.`;
      return { path, localChanged, remoteChanged, conflicts };
    });
  }

  async function checkAutomaticBackup() {
    if (!folder) return false;
    try {
      if (await folder.queryPermission(writeAccess) !== 'granted') {
        lastSyncFailed = false;
        showPendingAuthorization(true);
        showBackupStatus('Clique em "Renovar bkps" no topo ou em "Renovar permissão da pasta bkps" para sincronizar com almox_backup.json.', true);
        return false;
      }
      await syncWithSharedFolder('auto');
      lastSyncFailed = false;
      hideBackupSetup();
      return true;
    } catch (error) {
      lastSyncFailed = true;
      showPendingAuthorization(true);
      const detail = error?.message || error?.name || '';
      showBackupStatus('Falha na sincronização com o arquivo compartilhado em bkps' + (detail ? ' (' + detail + ')' : '') + '. Verifique a pasta e suas permissões.', true);
      return false;
    }
  }

  let activeSyncPromise = null;
  function syncSharedBackupNow() {
    if (!folder) return Promise.resolve(false);
    if (syncTimer) {
      clearTimeout(syncTimer);
      syncTimer = null;
    }
    if (!activeSyncPromise) {
      activeSyncPromise = checkAutomaticBackup().finally(() => {
        activeSyncPromise = null;
      });
    }
    return activeSyncPromise;
  }
  window.syncSharedBackupNow = syncSharedBackupNow;

  function scheduleImmediateSync() {
    if (!folder) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = null;
      syncSharedBackupNow();
    }, 200);
  }

  window.addEventListener('almox:db-saved', scheduleImmediateSync);

  if (supported) {
    showPendingAuthorization(false);
  } else {
    if (configure) configure.hidden = true;
    if (headerSyncBtn) headerSyncBtn.hidden = true;
  }
  showBackupStatus(supported ?
    'Para ativar o backup único compartilhado, selecione a pasta bkps ao lado do index.html.' :
    'O navegador não oferece acesso a pastas nesta página. A exportação manual está disponível.');

  async function authorizeBackupFolder(options = {}) {
    const forcePicker = Boolean(options?.forcePicker);
    if (folder && !forcePicker && !lastSyncFailed) {
      try {
        if (await folder.queryPermission(writeAccess) === 'granted' ||
            await folder.requestPermission(writeAccess) === 'granted') {
          const ok = await checkAutomaticBackup();
          if (ok) return;
        }
      } catch {}
    }

    let selected;
    try {
      selected = await window.showDirectoryPicker({ ...writeAccess, id: 'almoxBackup' });
    } catch (error) {
      if (error.name === 'AbortError') {
        showBackupStatus('O seletor não liberou acesso. Abra-o novamente, selecione a pasta bkps e confirme a permissão de escrita.', true);
      } else {
        showBackupStatus('Não foi possível abrir o seletor de pastas (' + error.name + ').', true);
      }
      return;
    }

    try {
      let destination = selected;
      if (selected.name.toLowerCase() !== 'bkps') {
        try {
          await selected.getFileHandle('index.html');
        } catch (error) {
          if (error.name !== 'NotFoundError' && error.name !== 'TypeMismatchError') throw error;
          showBackupStatus('Selecione a pasta bkps ou a pasta do almoxarifado que contém o index.html.', true);
          return;
        }
        destination = await selected.getDirectoryHandle('bkps', { create: true });
      }
      if (await destination.queryPermission(writeAccess) !== 'granted' &&
          await destination.requestPermission(writeAccess) !== 'granted') {
        showBackupStatus('A pasta foi selecionada, mas o navegador não concedeu permissão de escrita.', true);
        return;
      }
      folder = destination;
      lastSyncFailed = false;
      await folderPreference(destination).catch(() => {});
      await checkAutomaticBackup();
    } catch (error) {
      if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
        showBackupStatus('O navegador ou a rede bloqueou o acesso. Confira a permissão de gravação da pasta do projeto.', true);
      } else if (error.name === 'TypeMismatchError') {
        showBackupStatus('Já existe um arquivo chamado bkps. O destino precisa ser uma pasta.', true);
      } else {
        showBackupStatus('Não foi possível abrir ou criar a pasta bkps (' + error.name + ').', true);
      }
    }
  }

  function startFolderSyncFlowAfterLogin() {
    if (!supported) return;
    if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) return;
    folderPreference().then(async saved => {
      folder ??= saved;
      if (!folder) {
        openSyncPromptModal(false);
        return;
      }
      const permission = await folder.queryPermission(writeAccess);
      const ok = await checkAutomaticBackup();
      if (permission !== 'granted' || !ok) openSyncPromptModal(permission !== 'granted');
    }).catch(() => {
      folder = null;
      showPendingAuthorization(false);
      showBackupStatus('Não foi possível recuperar a autorização anterior. Autorize a pasta de backup novamente.', true);
      openSyncPromptModal(false);
    });
  }
  window.startFolderSyncFlowAfterLogin = startFolderSyncFlowAfterLogin;

  if (supported) {
    configure?.addEventListener('click', () => authorizeBackupFolder({ forcePicker: true }));
    if (headerSyncBtn) headerSyncBtn.addEventListener('click', () => authorizeBackupFolder({ forcePicker: lastSyncFailed }));
    if (syncModalAccept) {
      syncModalAccept.addEventListener('click', async () => {
        setSyncModalError('');
        syncModalAccept.disabled = true;
        try {
          await authorizeBackupFolder({ forcePicker: lastSyncFailed });
        } finally {
          syncModalAccept.disabled = false;
        }
      });
    }
    if (syncModalDismiss) syncModalDismiss.addEventListener('click', closeSyncPromptModal);
    if (syncModal) {
      syncModal.addEventListener('click', event => {
        if (event.target === syncModal) closeSyncPromptModal();
      });
    }
    startFolderSyncFlowAfterLogin();
  }

  forceBackup?.addEventListener('click', async () => {
    forceBackup.disabled = true;
    try {
      const result = await syncWithSharedFolder('manual');
      lastSyncFailed = false;
      const conflictNote = result.conflicts?.length
        ? ` (${result.conflicts.length} conflito(s) registrado(s) em Auditoria)`
        : '';
      showBackupStatus('Arquivo compartilhado atualizado em ' + result.path + conflictNote + '.');
    } catch (error) {
      const detail = error?.message || error?.name || '';
      showBackupStatus('Não foi possível sincronizar o backup' + (detail ? ' (' + detail + ')' : '') + '. Verifique a pasta bkps e a permissão de escrita.', true);
    } finally {
      forceBackup.disabled = false;
    }
  });

  async function downloadJsonEnvelope(envelope, fileName) {
    const blob = new Blob([JSON.stringify(envelope, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function exportBackup(reasonLabel = 'Exportação manual') {
    try {
      if (typeof AuthService !== 'undefined') AuthService.assertAuthorized('backup:export');
    } catch (err) {
      showToast(err.message, 'warn');
      return;
    }

    db.lastBackupAt = new Date().toLocaleString('pt-BR');
    addAudit('Backup JSON', `${reasonLabel} exportado com verificação SHA-256 por ${db.activeOperator}`);
    saveDb();

    const envelope = await buildBackupEnvelope(db, reasonLabel);
    if (typeof PersistenceService !== 'undefined') {
      await PersistenceService.recordRecoverySnapshot(db, reasonLabel, 'manual').catch(() => {});
      renderRetentionHistory();
    }
    const rev = Number(db.revision || 0);
    await downloadJsonEnvelope(envelope, `almox_v4_backup_${new Date().toISOString().slice(0, 10)}_rev${rev}.json`);
    showToast('Backup JSON com checksum SHA-256 exportado.');
  }

  async function renderRetentionHistory() {
    const listEl = document.getElementById('backupHistoryList');
    if (!listEl || typeof PersistenceService === 'undefined') return;
    const items = await PersistenceService.listRecoverySnapshots().catch(() => []);
    if (!items.length) {
      listEl.innerHTML = '<div class="muted">Nenhum ponto de restauração salvo nesta estação ainda. Exportações e pré-restaurações aparecerão aqui (retenção dos últimos 15).</div>';
      return;
    }
    listEl.innerHTML = items.map(snap => `
      <div class="alert-row">
        <div style="min-width:0">
          <div style="font-weight:700">${escapeHtml(snap.label || 'Snapshot local')} <span class="tag role-tag">Rev. ${Number(snap.revision || 0)}</span></div>
          <div class="muted">${escapeHtml(new Date(snap.createdAt).toLocaleString('pt-BR'))} · ${Number(snap.counts?.withdrawals || 0)} ret., ${Number(snap.counts?.loansOut || 0)} emp., ${Number(snap.counts?.stockItems || 0)} mat.</div>
        </div>
        <button type="button" class="secondary sm" data-restore-snap-key="${escapeHtml(snap.key)}">Inspecionar</button>
      </div>
    `).join('');
  }
  window.renderRetentionHistory = renderRetentionHistory;

  async function refreshBackupChecksumDiag(showNotify = false) {
    const el = document.getElementById('backupLiveChecksum');
    if (!el || typeof buildBackupEnvelope !== 'function') return '';
    try {
      const env = await buildBackupEnvelope(db, 'diagnostico-sha256', { excludeActiveOperator: true });
      const hash = String(env?._backupMeta?.checksumSha256 || '');
      const short = hash ? `${hash.slice(0, 12)}…${hash.slice(-8)}` : 'Indisponível';
      el.textContent = `Rev. #${Number(db.revision || 0)} · ${short}`;
      el.title = hash ? `SHA-256 completo: ${hash}` : '';
      if (showNotify && typeof showToast === 'function') {
        showToast(`Checksum SHA-256 verificado (Rev. #${Number(db.revision || 0)}).`);
      }
      return hash;
    } catch {
      el.textContent = 'Erro ao calcular';
      return '';
    }
  }
  window.refreshBackupChecksumDiag = refreshBackupChecksumDiag;
  document.getElementById('verifyShaNowBtn')?.addEventListener('click', () => {
    refreshBackupChecksumDiag(true);
  });

  function closeRestoreModal() {
    document.getElementById('backupRestoreModalBackdrop')?.classList.add('hidden');
    pendingRestoreInspection = null;
    pendingRestoreFileName = '';
  }

  async function openGuidedRestoreModal(parsed, sourceName) {
    const modal = document.getElementById('backupRestoreModalBackdrop');
    if (!modal || typeof ValidationService === 'undefined') return;

    const inspection = await ValidationService.inspectBackupPayload(parsed);
    pendingRestoreInspection = inspection;
    pendingRestoreFileName = sourceName;

    const metaEl = document.getElementById('backupRestoreMeta');
    const compEl = document.getElementById('backupRestoreCompare');
    const msgEl = document.getElementById('backupRestoreError');
    const confirmBtn = document.getElementById('backupRestoreConfirmBtn');
    const preventCheck = document.getElementById('backupPreventiveCheck');
    clearMsg(msgEl);

    const curCounts = {
      withdrawals: (db.withdrawals || []).length,
      loansOut: (db.loansOut || []).length,
      loansIn: (db.loansIn || []).length,
      stockItems: (db.stockItems || []).length,
      shiftHandovers: (db.shiftHandovers || []).length
    };

    const shaBadge = inspection.checksumStatus === 'verified'
      ? '<span class="tag done">SHA-256 verificado (íntegro)</span>'
      : inspection.checksumStatus === 'mismatch'
        ? '<span class="tag exp-err">ALERTA: SHA-256 divergente (arquivo alterado/corrompido)</span>'
        : '<span class="tag pending">Arquivo legado sem checksum SHA-256</span>';

    const curRev = Number(db.revision || 0);
    const bakRev = Number(inspection.meta?.revision ?? inspection.data?.revision ?? 0);
    const totalCur = curCounts.withdrawals + curCounts.loansOut + curCounts.stockItems;
    const totalBak = inspection.counts.withdrawals + inspection.counts.loansOut + inspection.counts.stockItems;
    const isOlderOrSmaller = (bakRev > 0 && curRev > 0 && bakRev < curRev) || totalBak < totalCur;

    if (metaEl) {
      metaEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
          <strong>${escapeHtml(sourceName)}</strong>
          ${shaBadge}
        </div>
        <div class="muted" style="margin-top:4px">
          Estação de origem: <b>${escapeHtml(inspection.meta?.stationId || inspection.data?.stationId || 'Desconhecida')}</b> ·
          Schema v${escapeHtml(String(inspection.meta?.schemaVersion || inspection.data?.schemaVersion || '?'))} ·
          Revisão <b>${bakRev}</b>
          ${inspection.meta?.exportedAt ? ` · Exportado em ${escapeHtml(new Date(inspection.meta.exportedAt).toLocaleString('pt-BR'))}` : ''}
        </div>
      `;
    }

    if (compEl) {
      compEl.innerHTML = `
        <table class="data-grid" aria-label="Comparação antes e depois da restauração">
          <thead><tr><th>Coleção</th><th>Base atual (Rev. ${curRev})</th><th>Backup selecionado (Rev. ${bakRev})</th></tr></thead>
          <tbody>
            <tr><td>Retiradas avulsas</td><td>${curCounts.withdrawals}</td><td><b>${inspection.counts.withdrawals}</b></td></tr>
            <tr><td>Empréstimos saída</td><td>${curCounts.loansOut}</td><td><b>${inspection.counts.loansOut}</b></td></tr>
            <tr><td>Devoluções entrada</td><td>${curCounts.loansIn}</td><td><b>${inspection.counts.loansIn}</b></td></tr>
            <tr><td>Materiais em estoque</td><td>${curCounts.stockItems}</td><td><b>${inspection.counts.stockItems}</b></td></tr>
            <tr><td>Passagens de plantão</td><td>${curCounts.shiftHandovers}</td><td><b>${inspection.counts.shiftHandovers}</b></td></tr>
          </tbody>
        </table>
        ${isOlderOrSmaller ? `
          <div class="status-msg err" style="display:block;margin-top:8px">
            Atenção: o backup selecionado possui revisão ou volume menor que a base atual. Será criado um snapshot preventivo automático antes da substituição.
          </div>
        ` : ''}
        <div class="muted" style="margin-top:6px">
          Nota: Checksum SHA-256 local detecta corrupção ou alteração acidental; não substitui assinatura digital em servidor.
        </div>
      `;
    }

    if (!inspection.valid) {
      showMsg(msgEl, inspection.error || 'Backup inválido para restauração.', 'err');
    }
    if (confirmBtn) confirmBtn.disabled = !inspection.valid;
    if (preventCheck) preventCheck.checked = true;
    modal.classList.remove('hidden');
  }

  document.getElementById('backupRestoreCancelBtn')?.addEventListener('click', closeRestoreModal);
  document.getElementById('backupRestorePreExportBtn')?.addEventListener('click', async () => {
    await exportBackup('Preventivo pré-restauração');
  });

  document.getElementById('backupRestoreConfirmBtn')?.addEventListener('click', () => {
    const inspect = pendingRestoreInspection;
    const fileName = pendingRestoreFileName;
    if (!inspect || !inspect.valid) return;

    const alsoDownload = Boolean(document.getElementById('backupRestorePreventiveDownload')?.checked);

    runWithPin('Autorização obrigatória de Supervisor para restaurar este backup.', async (confirmedOp) => {
      const sup = (db.users || []).find(u => u.name === confirmedOp && u.active !== false);
      if (!sup || sup.role !== 'Supervisor') {
        alert('Restauração permitida somente para operador com perfil Supervisor.');
        return;
      }

      // Etapa 5 obrigatória: Cria backup preventivo automático em IndexedDB antes de substituir a base.
      const preventiveEntry = typeof PersistenceService !== 'undefined'
        ? await PersistenceService.recordRecoverySnapshot(db, `Preventivo pré-restauração (${fileName})`, 'pre_restore')
        : null;

      if (alsoDownload) {
        const preEnv = await buildBackupEnvelope(db, 'Preventivo pré-restauração');
        await downloadJsonEnvelope(preEnv, `almox_preventivo_${new Date().toISOString().slice(0, 10)}.json`);
      }

      const restoredAt = Date.now();
      const generationId = crypto.randomUUID ? crypto.randomUUID() : `gen_${restoredAt}`;
      const activeBefore = db.activeOperator;

      const txRes = await Repository.transact('Restauração guiada de backup', async (working) => {
        const restored = normalizeDb({
          ...inspect.data,
          generationId,
          restoredAt,
          schemaVersion: typeof PersistenceService !== 'undefined' ? PersistenceService.SCHEMA_VERSION : 4,
          revision: Math.max(Number(working.revision || 0), Number(inspect.data.revision || 0))
        });

        // Garante que senhas legadas de backups importados virem PBKDF2-SHA256 antes de gravar.
        if (typeof CryptoService !== 'undefined') {
          for (const u of restored.users) {
            await CryptoService.upgradeUserRecord(u);
          }
        }

        restored.activeOperator = pickActiveOperator(activeBefore, restored.users);
        restored.auditLog.unshift({
          id: typeof CryptoService !== 'undefined' ? CryptoService.randomId('aud') : ('aud_' + restoredAt),
          isoTs: new Date(restoredAt).toISOString(),
          ts: new Date(restoredAt).toLocaleString('pt-BR'),
          operator: confirmedOp,
          stationId: typeof PersistenceService !== 'undefined' ? PersistenceService.stationId : 'local',
          action: 'Restauração guiada de backup',
          details: `Backup "${fileName}" restaurado por ${confirmedOp} (${inspect.checksumStatus}).`
        });

        // Substitui chaves da cópia transacional.
        Object.keys(working).forEach(k => delete working[k]);
        Object.assign(working, restored);
        return { restored };
      }, { silentSync: true });

      if (!txRes.ok) {
        if (preventiveEntry?.payload) {
          db = normalizeDb(preventiveEntry.payload);
          saveDb({ silentSync: true });
        }
        alert('Falha ao restaurar o backup (' + txRes.error + '). A base foi mantida intacta.');
        return;
      }

      closeRestoreModal();
      saveBaseline(db);
      refreshAllViews();

      if (folder && await folder.queryPermission(writeAccess) === 'granted') {
        try {
          const path = await writeSharedBackupFile(folder, db);
          localStorage.setItem(BACKUP_RECEIPT_KEY, new Date(restoredAt).toISOString());
          lastSyncNote = 'Sincronizado em ' + path + '.';
          showBackupStatus('Backup restaurado, validado e sincronizado em ' + path + '.');
        } catch {
          showBackupStatus('Backup restaurado localmente, mas falhou ao atualizar o arquivo compartilhado em bkps.', true);
        }
      } else {
        showBackupStatus('Backup restaurado e validado localmente (snapshot preventivo salvo no navegador).', false);
      }
      showToast('Backup restaurado com verificação de integridade!');
    }, null, { requiredPermission: 'backup:import' });
  });

  document.getElementById('backupHistoryList')?.addEventListener('click', async event => {
    const btn = event.target.closest?.('[data-restore-snap-key]');
    if (!btn || typeof PersistenceService === 'undefined') return;
    const snap = await PersistenceService.loadRecoverySnapshot(btn.dataset.restoreSnapKey);
    if (!snap?.payload) {
      showToast('Snapshot não encontrado no IndexedDB.', 'warn');
      return;
    }
    await openGuidedRestoreModal(
      {
        ...snap.payload,
        _backupMeta: {
          schemaVersion: snap.schemaVersion,
          exportedAt: snap.createdAt,
          stationId: snap.stationId,
          revision: snap.revision,
          checksumSha256: snap.checksumSha256
        }
      },
      `${snap.label} (${new Date(snap.createdAt).toLocaleString('pt-BR')})`
    );
  });

  document.getElementById('quickBackupBtn')?.addEventListener('click', () => exportBackup('Exportação manual'));
  document.getElementById('backupAlertBtn')?.addEventListener('click', () => exportBackup('Backup de alerta'));

  const importInputEl = document.getElementById('importBackupInput');
  document.getElementById('importBackupBtn')?.addEventListener('click', () => {
    if (importInputEl) importInputEl.click();
  });

  importInputEl?.addEventListener('change', (ev) => {
    const file = ev.target.files && ev.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (e) => {
      try {
        const parsed = JSON.parse(String(e.target.result || '{}'));
        await openGuidedRestoreModal(parsed, file.name);
      } catch {
        alert('Não foi possível interpretar o arquivo JSON selecionado.');
      } finally {
        ev.target.value = '';
      }
    };
    reader.readAsText(file, 'utf-8');
  });

  // Ouve sincronizações feitas por outras abas do mesmo navegador e atualiza telas sem sobrescrever.
  if (typeof PersistenceService !== 'undefined') {
    PersistenceService.onExternalUpdate(() => {
      try {
        const raw = localStorage.getItem(DB_KEY);
        if (!raw) return;
        const disk = normalizeDb(JSON.parse(raw));
        if (Number(disk.revision || 0) > Number(db.revision || 0)) {
          const curOp = db.activeOperator;
          db = disk;
          db.activeOperator = pickActiveOperator(curOp, db.users);
          refreshAllViews();
          if (typeof updateBadgesAndAlerts === 'function') updateBadgesAndAlerts();
          showToast('Base atualizada por outra aba aberta neste navegador.');
        }
      } catch {}
    });
  }

  renderRetentionHistory();
})();
