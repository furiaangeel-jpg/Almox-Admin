const DEFAULT_CONFIG = {
  estoqueId: '143',
  pageParam: 'auto',
  kanbanUrlHint: 'compras',
  autoSyncOnOpen: false,
  concurrency: 4
};

const almoxTabs = new Set();
let activeSyncPromise = null;

async function getConfig() {
  const data = await chrome.storage.local.get(['almoxConfig', 'lastSync']);
  return {
    config: { ...DEFAULT_CONFIG, ...(data.almoxConfig || {}) },
    lastSync: data.lastSync || null
  };
}

async function saveConfig(partial) {
  const { config } = await getConfig();
  const next = { ...config, ...(partial || {}) };
  await chrome.storage.local.set({ almoxConfig: next });
  return next;
}

async function findKanbanTab(config) {
  const tabs = await chrome.tabs.query({});
  const hint = String(config.kanbanUrlHint || 'compras').trim().toLowerCase();
  const est = String(config.estoqueId || '143').trim();

  const scoreTab = tab => {
    const url = String(tab.url || '').toLowerCase();
    if (!url || url.startsWith('chrome://') || url.startsWith('edge://') || url.startsWith('chrome-extension://')) return -1;
    let score = 0;
    if (est && url.includes(`estoque=${est.toLowerCase()}`)) score += 10;
    if (hint && url.includes(hint)) score += 6;
    if (url.includes('kanban')) score += 4;
    if (String(tab.title || '').toLowerCase().includes('kanban')) score += 3;
    if (tab.active) score += 1;
    return score;
  };

  let best = null;
  let bestScore = 0;
  for (const tab of tabs) {
    const sc = scoreTab(tab);
    if (sc > bestScore) {
      best = tab;
      bestScore = sc;
    }
  }
  return best;
}

/**
 * Executed inside the authenticated Kanban tab so browser cookies (including HttpOnly)
 * and same-origin headers are sent automatically without prompting the user.
 */
async function collectKanbanInTab(opts) {
  const estoqueId = String(opts?.estoqueId || '143').trim();
  const requestedParam = String(opts?.pageParam || 'auto').trim();
  const concurrency = Math.max(1, Math.min(8, Number(opts?.concurrency) || 4));

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function detectEndpointFromResources() {
    try {
      const entries = performance.getEntriesByType('resource') || [];
      for (let i = entries.length - 1; i >= 0; i--) {
        const name = String(entries[i]?.name || '');
        if (!name.includes('compras') && !name.includes(`estoque=${estoqueId}`)) continue;
        const parsed = new URL(name, location.origin);
        if (estoqueId && !parsed.searchParams.has('estoque')) continue;
        let detectedParam = '';
        for (const key of parsed.searchParams.keys()) {
          if (/^pagin/i.test(key) || key === 'page') {
            detectedParam = key;
            break;
          }
        }
        return {
          pathname: parsed.pathname,
          params: parsed.searchParams,
          detectedParam
        };
      }
    } catch {}
    return null;
  }

  const discovered = detectEndpointFromResources();
  const basePath = discovered?.pathname || (location.pathname.includes('compras') ? location.pathname : '/compras');
  const baseParams = new URLSearchParams(discovered ? discovered.params.toString() : location.search);
  if (estoqueId && !baseParams.get('estoque')) baseParams.set('estoque', estoqueId);

  const pageParam = requestedParam && requestedParam !== 'auto'
    ? requestedParam
    : (discovered?.detectedParam || 'pagina');

  let inertiaVer = '';
  try {
    const rawPage = document.querySelector('[data-page]')?.dataset?.page;
    if (rawPage) inertiaVer = JSON.parse(rawPage).version || '';
  } catch {}

  const headers = {
    'X-Inertia': 'true',
    'X-Requested-With': 'XMLHttpRequest',
    'Accept': 'application/json'
  };
  if (inertiaVer) headers['X-Inertia-Version'] = inertiaVer;

  const buildPageUrl = pageNum => {
    const p = new URLSearchParams(baseParams.toString());
    p.set(pageParam, String(pageNum));
    return `${basePath}?${p.toString()}`;
  };

  const fetchPage = async pageNum => {
    const res = await fetch(buildPageUrl(pageNum), {
      method: 'GET',
      headers,
      credentials: 'include'
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} na página ${pageNum}`);
    }
    const contentType = String(res.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('json')) {
      return { authRequired: true };
    }
    const data = await res.json();
    if (!data || !data.props || !Array.isArray(data.props.colunas)) {
      return { invalidFormat: true, raw: data };
    }
    return { data };
  };

  const first = await fetchPage(1);
  if (first.authRequired) {
    return { ok: false, code: 'AUTH_REQUIRED', error: 'Sessão do Kanban expirada ou não autenticada. Faça login na aba do Kanban.' };
  }
  if (first.invalidFormat) {
    return { ok: false, code: 'INVALID_PAYLOAD', error: 'A página encontrada não retornou props.colunas no padrão Inertia.' };
  }

  const maxPage = Math.max(
    1,
    ...(first.data.props.colunas || []).map(c => Number(c?.totalPaginas) || 1)
  );

  const reportProgress = (done, total) => {
    try {
      chrome.runtime.sendMessage({ type: 'KANBAN_PROGRESS', done, total }).catch(() => {});
    } catch {}
  };

  const pagePayloads = new Array(maxPage);
  pagePayloads[0] = first.data;
  let completed = 1;
  reportProgress(completed, maxPage);

  for (let start = 2; start <= maxPage; start += concurrency) {
    const batch = [];
    const end = Math.min(maxPage, start + concurrency - 1);
    for (let p = start; p <= end; p++) {
      batch.push(
        fetchPage(p).then(result => {
          if (result.authRequired) throw new Error('AUTH_REQUIRED');
          if (result.data) pagePayloads[p - 1] = result.data;
          completed += 1;
          reportProgress(completed, maxPage);
        })
      );
    }
    await Promise.all(batch);
    if (end < maxPage) await sleep(60);
  }

  const mergedProducts = [];
  const seen = new Set();
  for (const pageData of pagePayloads) {
    const cols = pageData?.props?.colunas || [];
    for (const col of cols) {
      const produtos = Array.isArray(col?.produtos) ? col.produtos : [];
      for (const prod of produtos) {
        if (!prod || typeof prod !== 'object') continue;
        const code = String(prod.codigo || prod.id || '').trim().toLowerCase();
        const name = String(prod.nome || prod.name || '').trim().toLowerCase();
        if (!name) continue;
        const key = `${code}::${name}`;
        if (seen.has(key)) continue;
        seen.add(key);
        mergedProducts.push({
          ...prod,
          statusTone: prod.statusTone || col.tone || '',
          statusLabel: prod.statusLabel || col.titulo || ''
        });
      }
    }
  }

  return {
    ok: true,
    meta: {
      totalPages: maxPage,
      totalProducts: mergedProducts.length,
      estoqueId,
      pageParam,
      sourceUrl: location.href,
      syncedAt: new Date().toISOString()
    },
    payload: {
      component: 'Compras/Kanban/Index',
      props: {
        errors: {},
        colunas: [
          {
            tone: 'green',
            titulo: 'Kanban Consolidado',
            pagina: 1,
            totalPaginas: 1,
            produtos: mergedProducts
          }
        ]
      }
    }
  };
}

async function broadcastToAlmoxTabs(message) {
  const tabs = await chrome.tabs.query({});
  let delivered = 0;
  for (const tab of tabs) {
    const isKnown = almoxTabs.has(tab.id);
    const title = String(tab.title || '').toLowerCase();
    const url = String(tab.url || '').toLowerCase();
    if (!isKnown && !title.includes('almox') && !url.includes('almox')) continue;
    try {
      await chrome.tabs.sendMessage(tab.id, message);
      delivered += 1;
    } catch {
      almoxTabs.delete(tab.id);
    }
  }
  return delivered;
}

async function runKanbanSync(originTabId = null) {
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const { config } = await getConfig();
    const kanbanTab = await findKanbanTab(config);
    if (!kanbanTab) {
      return {
        ok: false,
        code: 'KANBAN_TAB_NOT_FOUND',
        error: `Nenhuma aba aberta do Kanban encontrada (procurando "${config.kanbanUrlHint}" / estoque=${config.estoqueId}). Abra e faça login no Kanban primeiro.`
      };
    }

    let execResults;
    try {
      execResults = await chrome.scripting.executeScript({
        target: { tabId: kanbanTab.id },
        func: collectKanbanInTab,
        args: [config]
      });
    } catch (err) {
      return {
        ok: false,
        code: 'SCRIPT_INJECT_FAILED',
        error: err?.message || 'Não foi possível acessar a aba do Kanban. Recarregue a aba e tente novamente.'
      };
    }

    const result = execResults?.[0]?.result;
    if (!result || !result.ok) {
      return result || { ok: false, error: 'Falha desconhecida ao coletar páginas do Kanban.' };
    }

    const summary = {
      ...result.meta,
      kanbanTabTitle: kanbanTab.title || kanbanTab.url || ''
    };
    await chrome.storage.local.set({ lastSync: summary, lastPayload: result.payload });

    const deliveredTabs = await broadcastToAlmoxTabs({
      type: 'APPLY_KANBAN_PAYLOAD',
      payload: result.payload,
      meta: summary,
      requestedByTabId: originTabId
    });

    return {
      ok: true,
      meta: summary,
      payload: result.payload,
      deliveredTabs
    };
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    if (!message || typeof message !== 'object') {
      sendResponse({ ok: false });
      return;
    }

    if (message.type === 'ALMOX_HELLO') {
      if (sender?.tab?.id != null) almoxTabs.add(sender.tab.id);
      const { config, lastSync } = await getConfig();
      const kanbanTab = await findKanbanTab(config);
      if (config.autoSyncOnOpen && kanbanTab && sender?.tab?.id != null) {
        runKanbanSync(sender.tab.id).catch(() => {});
      }
      sendResponse({ ok: true, config, hasKanbanTab: Boolean(kanbanTab), lastSync });
      return;
    }

    if (message.type === 'KANBAN_PROGRESS') {
      broadcastToAlmoxTabs({
        type: 'KANBAN_PROGRESS',
        done: message.done,
        total: message.total
      }).catch(() => {});
      sendResponse({ ok: true });
      return;
    }

    if (message.type === 'SYNC_NOW') {
      const originTabId = sender?.tab?.id ?? null;
      const res = await runKanbanSync(originTabId);
      sendResponse(res);
      return;
    }

    if (message.type === 'GET_STATE') {
      const stored = await chrome.storage.local.get(['almoxConfig', 'lastSync', 'lastPayload']);
      const config = { ...DEFAULT_CONFIG, ...(stored.almoxConfig || {}) };
      const kanbanTab = await findKanbanTab(config);
      sendResponse({
        ok: true,
        config,
        lastSync: stored.lastSync || null,
        hasLastPayload: Boolean(stored.lastPayload),
        kanbanTab: kanbanTab ? { id: kanbanTab.id, title: kanbanTab.title, url: kanbanTab.url } : null,
        almoxTabsCount: almoxTabs.size
      });
      return;
    }

    if (message.type === 'GET_LAST_PAYLOAD') {
      const stored = await chrome.storage.local.get(['lastPayload', 'lastSync']);
      sendResponse({
        ok: Boolean(stored.lastPayload),
        payload: stored.lastPayload || null,
        lastSync: stored.lastSync || null
      });
      return;
    }

    if (message.type === 'SAVE_CONFIG') {
      const next = await saveConfig(message.config);
      sendResponse({ ok: true, config: next });
      return;
    }

    sendResponse({ ok: false, error: 'Ação desconhecida.' });
  })().catch(err => {
    sendResponse({ ok: false, error: err?.message || 'Erro interno na extensão.' });
  });

  return true;
});

chrome.tabs.onRemoved.addListener(tabId => {
  almoxTabs.delete(tabId);
});
