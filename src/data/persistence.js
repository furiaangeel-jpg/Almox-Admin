const PersistenceService = (() => {
  const SCHEMA_VERSION = 4;
  const IDB_NAME = 'almox_resilient_store_v1';
  const IDB_VERSION = 1;
  const SNAPSHOT_STORE = 'snapshots';
  const AUDIT_ARCHIVE_STORE = 'audit_archive';
  const STATION_ID_KEY = 'almox_station_id_v1';
  const CHANNEL_NAME = 'almox_sync_channel_v1';
  const MAX_RETAINED_SNAPSHOTS = 15;

  const tabId = typeof CryptoService !== 'undefined'
    ? CryptoService.randomId('tab')
    : ('tab_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));

  function getStationId() {
    try {
      let existing = localStorage.getItem(STATION_ID_KEY);
      if (!existing) {
        existing = typeof CryptoService !== 'undefined'
          ? CryptoService.randomId('estacao')
          : ('estacao_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7));
        localStorage.setItem(STATION_ID_KEY, existing);
      }
      return existing;
    } catch {
      return 'estacao_temporaria';
    }
  }

  const stationId = getStationId();
  let channel = null;
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel(CHANNEL_NAME);
    }
  } catch {}

  function openIdb() {
    if (typeof indexedDB === 'undefined') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const database = req.result;
        if (!database.objectStoreNames.contains(SNAPSHOT_STORE)) {
          database.createObjectStore(SNAPSHOT_STORE, { keyPath: 'key' });
        }
        if (!database.objectStoreNames.contains(AUDIT_ARCHIVE_STORE)) {
          database.createObjectStore(AUDIT_ARCHIVE_STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }).catch(() => null);
  }

  async function idbPut(storeName, value) {
    const database = await openIdb();
    if (!database) return false;
    try {
      await new Promise((resolve, reject) => {
        const tx = database.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(value);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    } finally {
      database.close();
    }
  }

  async function idbGet(storeName, key) {
    const database = await openIdb();
    if (!database) return null;
    try {
      return await new Promise((resolve, reject) => {
        const tx = database.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    } finally {
      database.close();
    }
  }

  async function idbGetAll(storeName) {
    const database = await openIdb();
    if (!database) return [];
    try {
      return await new Promise((resolve, reject) => {
        const tx = database.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).getAll();
        req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return [];
    } finally {
      database.close();
    }
  }

  async function idbDelete(storeName, key) {
    const database = await openIdb();
    if (!database) return false;
    try {
      await new Promise((resolve, reject) => {
        const tx = database.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch {
      return false;
    } finally {
      database.close();
    }
  }

  async function mirrorCurrentSnapshot(data) {
    if (!data || typeof data !== 'object') return false;
    return idbPut(SNAPSHOT_STORE, {
      key: 'current',
      savedAt: new Date().toISOString(),
      stationId,
      tabId,
      revision: Number(data.revision || 0),
      schemaVersion: Number(data.schemaVersion || SCHEMA_VERSION),
      payload: JSON.parse(JSON.stringify(data))
    });
  }

  async function savePreMigrationBackup(rawObj, reason = 'schema_upgrade') {
    return idbPut(SNAPSHOT_STORE, {
      key: 'pre_migration_latest',
      reason,
      savedAt: new Date().toISOString(),
      stationId,
      schemaVersion: Number(rawObj?.schemaVersion || 3),
      payload: JSON.parse(JSON.stringify(rawObj))
    });
  }

  async function loadPreMigrationBackup() {
    const rec = await idbGet(SNAPSHOT_STORE, 'pre_migration_latest');
    return rec?.payload || null;
  }

  async function recordRecoverySnapshot(data, label = 'Snapshot automático', kind = 'auto') {
    const clone = JSON.parse(JSON.stringify(data));
    if (Array.isArray(clone.users)) {
      clone.users = clone.users.map(u => (typeof CryptoService !== 'undefined' ? CryptoService.sanitizeUserForExport(u) : u));
    }
    let checksumSha256 = '';
    if (typeof CryptoService !== 'undefined') {
      checksumSha256 = await CryptoService.sha256Hex(CryptoService.canonicalJson(clone));
    }
    const id = 'snap_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    const entry = {
      key: 'history:' + id,
      id,
      kind,
      label,
      createdAt: new Date().toISOString(),
      stationId,
      schemaVersion: Number(clone.schemaVersion || SCHEMA_VERSION),
      revision: Number(clone.revision || 0),
      checksumSha256,
      counts: {
        withdrawals: (clone.withdrawals || []).length,
        loansOut: (clone.loansOut || []).length,
        loansIn: (clone.loansIn || []).length,
        stockItems: (clone.stockItems || []).length,
        shiftHandovers: (clone.shiftHandovers || []).length
      },
      payload: clone
    };
    await idbPut(SNAPSHOT_STORE, entry);

    // Política de retenção local: mantém os últimos 15 snapshots históricos.
    const all = await idbGetAll(SNAPSHOT_STORE);
    const histories = all
      .filter(r => String(r.key || '').startsWith('history:'))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    for (const stale of histories.slice(MAX_RETAINED_SNAPSHOTS)) {
      await idbDelete(SNAPSHOT_STORE, stale.key);
    }
    return entry;
  }

  async function listRecoverySnapshots() {
    const all = await idbGetAll(SNAPSHOT_STORE);
    return all
      .filter(r => String(r.key || '').startsWith('history:'))
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  async function loadRecoverySnapshot(key) {
    return idbGet(SNAPSHOT_STORE, key);
  }

  async function recoverCurrentFromIdb() {
    const rec = await idbGet(SNAPSHOT_STORE, 'current');
    return rec?.payload || null;
  }

  async function archiveAuditOverflow(entries) {
    if (!Array.isArray(entries) || !entries.length) return;
    for (const entry of entries) {
      if (!entry) continue;
      const id = entry.id || ('aud_' + (entry.isoTs || Date.now()) + '_' + Math.random().toString(36).slice(2, 6));
      await idbPut(AUDIT_ARCHIVE_STORE, { ...entry, id });
    }
  }

  function broadcastUpdate(meta = {}) {
    if (!channel) return;
    try {
      channel.postMessage({
        type: 'db-updated',
        tabId,
        stationId,
        revision: Number(meta.revision || 0),
        action: meta.action || 'save',
        at: Date.now()
      });
    } catch {}
  }

  function onExternalUpdate(handler) {
    if (channel && typeof handler === 'function') {
      channel.addEventListener('message', ev => {
        if (ev?.data?.type === 'db-updated' && ev.data.tabId !== tabId) {
          handler(ev.data);
        }
      });
    }
  }

  return {
    SCHEMA_VERSION,
    IDB_NAME,
    STATION_ID_KEY,
    stationId,
    tabId,
    mirrorCurrentSnapshot,
    savePreMigrationBackup,
    loadPreMigrationBackup,
    recordRecoverySnapshot,
    listRecoverySnapshots,
    loadRecoverySnapshot,
    recoverCurrentFromIdb,
    archiveAuditOverflow,
    broadcastUpdate,
    onExternalUpdate
  };
})();
