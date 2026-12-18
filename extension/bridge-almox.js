(() => {
  const isAlmoxPage = () => Boolean(document.getElementById('stockKanbanBtn') || document.getElementById('loginGate'));
  if (!isAlmoxPage()) return;

  const notifyPageReady = (info = {}) => {
    window.postMessage({
      source: 'ALMOX_KANBAN_EXTENSION',
      type: 'EXTENSION_READY',
      version: chrome.runtime.getManifest?.().version || '1.0.0',
      hasKanbanTab: Boolean(info.hasKanbanTab),
      lastSync: info.lastSync || null
    }, '*');
  };

  chrome.runtime.sendMessage({ type: 'ALMOX_HELLO' })
    .then(res => notifyPageReady(res || {}))
    .catch(() => {});

  window.addEventListener('message', event => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== 'ALMOX_ADMIN') return;

    if (msg.type === 'ALMOX_KANBAN_PING') {
      chrome.runtime.sendMessage({ type: 'ALMOX_HELLO' })
        .then(res => notifyPageReady(res || {}))
        .catch(() => {});
      return;
    }

    if (msg.type === 'ALMOX_KANBAN_SYNC_REQUEST') {
      chrome.runtime.sendMessage({ type: 'SYNC_NOW', estoqueId: msg.estoqueId || null })
        .then(res => {
          window.postMessage({
            source: 'ALMOX_KANBAN_EXTENSION',
            type: 'ALMOX_KANBAN_SYNC_RESULT',
            ok: Boolean(res?.ok),
            code: res?.code || '',
            error: res?.error || '',
            meta: res?.meta || null,
            payload: res?.payload || null
          }, '*');
        })
        .catch(err => {
          window.postMessage({
            source: 'ALMOX_KANBAN_EXTENSION',
            type: 'ALMOX_KANBAN_SYNC_RESULT',
            ok: false,
            error: err?.message || 'Falha de comunicação com a extensão.'
          }, '*');
        });
    }
  });

  chrome.runtime.onMessage.addListener(msg => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'KANBAN_PROGRESS') {
      window.postMessage({
        source: 'ALMOX_KANBAN_EXTENSION',
        type: 'ALMOX_KANBAN_PROGRESS',
        done: msg.done,
        total: msg.total
      }, '*');
      return;
    }
    if (msg.type === 'APPLY_KANBAN_PAYLOAD' && msg.payload) {
      window.postMessage({
        source: 'ALMOX_KANBAN_EXTENSION',
        type: 'ALMOX_KANBAN_SYNC_RESULT',
        ok: true,
        autoDelivered: true,
        meta: msg.meta || null,
        payload: msg.payload
      }, '*');
    }
  });
})();
