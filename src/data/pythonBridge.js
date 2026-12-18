(() => {
  'use strict';

  const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
  const isPythonOrigin =
    window.location.protocol === 'http:' &&
    LOOPBACK_HOSTS.has(window.location.hostname) &&
    window.location.port === '8765';

  let active = false;
  let serverVersion = 0;
  let saveQueue = Promise.resolve();
  let blocked = false;

  function dispatch(type, detail) {
    try { window.dispatchEvent(new CustomEvent(type, { detail })); } catch {}
  }

  function showStorageError(message) {
    const banner = document.getElementById('globalErrorBanner');
    if (banner) {
      banner.textContent = message;
      banner.className = 'status-msg err no-print';
    }
    dispatch('almox:python-storage', { ok: false, message });
  }

  function countRecords(data) {
    const keys = [
      'withdrawals', 'loansOut', 'loansIn', 'stockItems', 'stockMovements',
      'shiftHandovers', 'auditLog', 'deletedRecords', 'dismissedBatches'
    ];
    return keys.reduce((sum, key) => sum + (Array.isArray(data?.[key]) ? data[key].length : 0), 0);
  }

  function sameJson(a, b) {
    const sort = value => Array.isArray(value)
      ? value.map(sort)
      : value && typeof value === 'object'
        ? Object.keys(value).sort().reduce((out, key) => {
            out[key] = sort(value[key]);
            return out;
          }, {})
        : value;
    try { return JSON.stringify(sort(a)) === JSON.stringify(sort(b)); }
    catch { return false; }
  }

  async function request(path, options = {}) {
    const response = await fetch(path, {
      cache: 'no-store',
      credentials: 'same-origin',
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {})
      }
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(result.error || ('Falha HTTP ' + response.status + '.'));
      error.status = response.status;
      error.currentVersion = result.current_version;
      throw error;
    }
    return result;
  }

  async function saveSnapshot(data, label, kind = 'recovery') {
    return request('/api/snapshots', {
      method: 'POST',
      body: JSON.stringify({ data, label, kind })
    });
  }

  async function writeState(data, expectedVersion, label) {
    return request('/api/state', {
      method: 'PUT',
      body: JSON.stringify({
        data,
        expected_version: expectedVersion,
        label
      })
    });
  }

  async function initialize(localData, hasLocalData) {
    if (!isPythonOrigin) return { enabled: false, data: localData };

    try {
      const health = await request('/api/health');
      if (!health.ok) throw new Error('Servidor Python não confirmou a inicialização.');

      const remote = await request('/api/state');
      if (!remote.exists) {
        const created = await writeState(localData, null, 'Primeira inicialização Python');
        serverVersion = created.version;
        active = true;
        dispatch('almox:python-storage', { ok: true, message: 'Banco SQLite inicializado.' });
        return { enabled: true, data: localData };
      }

      const remoteData = remote.data;
      const localRevision = Number(localData?.revision || 0);
      const remoteRevision = Number(remoteData?.revision || 0);
      const localHasRecords = countRecords(localData) > 0;
      const remoteHasRecords = countRecords(remoteData) > 0;
      const sameGeneration = String(localData?.generationId || 'default') ===
        String(remoteData?.generationId || 'default');
      const localChangedAt = Date.parse(localData?.lastModifiedAt || '') || 0;
      const remoteChangedAt = Date.parse(remoteData?.lastModifiedAt || '') || 0;
      const localIsNewer = localRevision > remoteRevision ||
        (localRevision === remoteRevision && sameGeneration && localChangedAt > remoteChangedAt);
      const identical = sameJson(localData, remoteData);

      if (hasLocalData && !identical) {
        await saveSnapshot(
          localData,
          'Cópia do navegador antes da sincronização Python',
          'migration-safety'
        );
      }

      if (hasLocalData && !identical && sameGeneration && localIsNewer) {
        const saved = await writeState(localData, remote.version, 'Recuperação de dados locais mais recentes');
        serverVersion = saved.version;
        active = true;
        dispatch('almox:python-storage', {
          ok: true,
          message: 'Base local mais recente preservada no SQLite.',
          snapshotCreated: true
        });
        return { enabled: true, data: localData };
      }

      if (hasLocalData && !identical && sameGeneration && localRevision === remoteRevision &&
          localHasRecords && (!remoteHasRecords || countRecords(localData) > countRecords(remoteData))) {
        const saved = await writeState(localData, remote.version, 'Reconciliação de cópia local com mais registros');
        serverVersion = saved.version;
        active = true;
        dispatch('almox:python-storage', {
          ok: true,
          message: 'Cópia local com mais registros preservada no SQLite.',
          snapshotCreated: true
        });
        return { enabled: true, data: localData };
      }

      serverVersion = remote.version;
      active = true;
      dispatch('almox:python-storage', {
        ok: true,
        message: 'Base SQLite carregada.',
        snapshotCreated: hasLocalData && !identical
      });
      return { enabled: true, data: remoteData };
    } catch (error) {
      showStorageError(
        'Banco Python indisponível: ' + error.message +
        '. A cópia local do navegador foi mantida; evite registrar movimentações até restabelecer o SQLite.'
      );
      throw error;
    }
  }

  function persist(data) {
    if (!active) return Promise.resolve(false);
    if (blocked) {
      return Promise.reject(new Error(
        'Gravação SQLite bloqueada após conflito. Reabra o aplicativo para reconciliar a base.'
      ));
    }

    const snapshot = JSON.parse(JSON.stringify(data));
    saveQueue = saveQueue.catch(() => {}).then(async () => {
      try {
        const result = await writeState(snapshot, serverVersion, 'Gravação automática do aplicativo');
        serverVersion = result.version;
        dispatch('almox:python-storage', {
          ok: true,
          message: 'Dados gravados no SQLite.',
          version: serverVersion,
          revision: result.revision
        });
        return true;
      } catch (error) {
        if (error.status === 409) blocked = true;
        showStorageError(
          error.status === 409
            ? 'Conflito no SQLite: a base foi alterada em outra aba. Os dados deste navegador permanecem no cache local; exporte um backup antes de fechar.'
            : 'Falha ao gravar no SQLite: ' + error.message +
              '. Os dados permanecem no cache local do navegador.'
        );
        throw error;
      }
    });
    return saveQueue;
  }

  window.PythonStorageBridge = Object.freeze({
    isPythonOrigin: () => isPythonOrigin,
    isEnabled: () => active,
    initialize,
    persist
  });
})();
