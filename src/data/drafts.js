const DraftStore = (() => {
  const STORAGE_KEY = 'almox_drafts_v1';

  function operatorKey(name) {
    return String(name || db?.activeOperator || 'default').trim().toLocaleLowerCase('pt-BR');
  }

  function readAll() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : {};
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }

  function writeAll(store) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
    } catch {}
  }

  function hasMeaningfulData(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (Array.isArray(payload.items) && payload.items.length > 0) return true;
    return Object.entries(payload).some(([key, val]) => {
      if (key === 'items' || key === 'storekeeper' || key === 'outgoing' || key === 'shift' || key === 'date' || key === 'savedAt' || key === 'step') return false;
      if (key === 'notesReceived') return Number(val) > 0;
      if (key === 'reason' || key === 'priority') return false;
      return String(val || '').trim().length > 0;
    });
  }

  function save(moduleKey, payload, opName = null) {
    const op = operatorKey(opName);
    const all = readAll();
    if (!all[op] || typeof all[op] !== 'object') all[op] = {};
    if (!hasMeaningfulData(payload)) {
      delete all[op][moduleKey];
    } else {
      all[op][moduleKey] = {
        ...payload,
        savedAt: new Date().toLocaleTimeString('pt-BR')
      };
    }
    writeAll(all);
  }

  function load(moduleKey, opName = null) {
    const op = operatorKey(opName);
    const all = readAll();
    const draft = all[op]?.[moduleKey] || null;
    return draft && hasMeaningfulData(draft) ? draft : null;
  }

  function clear(moduleKey, opName = null) {
    const op = operatorKey(opName);
    const all = readAll();
    if (all[op]) {
      delete all[op][moduleKey];
      writeAll(all);
    }
  }

  return { save, load, clear, hasMeaningfulData };
})();
