const $ = id => document.getElementById(id);

function setMsg(text, tone = '') {
  const el = $('statusMsg');
  if (!el) return;
  el.textContent = text || '';
  el.className = 'msg' + (tone ? ` ${tone}` : '');
}

function setProgress(active, done = 0, total = 1) {
  const wrap = $('progressWrap');
  const fill = $('progressFill');
  const txt = $('progressText');
  if (!wrap || !fill || !txt) return;
  wrap.classList.toggle('active', Boolean(active));
  const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
  fill.style.width = `${pct}%`;
  txt.textContent = `Coletando páginas em paralelo: ${done} / ${total} (${pct}%)`;
}

async function refreshState() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
  if (!res?.ok) return;
  const { config, lastSync, kanbanTab } = res;
  $('estoqueIdInput').value = config.estoqueId || '143';
  $('pageParamInput').value = config.pageParam || 'auto';
  $('urlHintInput').value = config.kanbanUrlHint || 'compras';
  $('autoSyncCheck').checked = Boolean(config.autoSyncOnOpen);

  const badge = $('kanbanTabBadge');
  if (kanbanTab) {
    badge.className = 'pill ok';
    badge.textContent = 'Detectada';
    badge.title = kanbanTab.url || kanbanTab.title || '';
  } else {
    badge.className = 'pill warn';
    badge.textContent = 'Não aberta';
    badge.title = '';
  }

  const lastEl = $('lastSyncInfo');
  if (lastSync?.syncedAt) {
    const dt = new Date(lastSync.syncedAt).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    lastEl.textContent = `${lastSync.totalProducts} itens (${lastSync.totalPages} pág.) · ${dt}`;
  } else {
    lastEl.textContent = 'Nenhuma coleta ainda';
  }
}

async function saveCurrentConfig() {
  await chrome.runtime.sendMessage({
    type: 'SAVE_CONFIG',
    config: {
      estoqueId: $('estoqueIdInput').value.trim() || '143',
      pageParam: $('pageParamInput').value.trim() || 'auto',
      kanbanUrlHint: $('urlHintInput').value.trim() || 'compras',
      autoSyncOnOpen: Boolean($('autoSyncCheck').checked)
    }
  });
}

chrome.runtime.onMessage.addListener(msg => {
  if (msg?.type === 'KANBAN_PROGRESS') {
    setProgress(true, msg.done, msg.total);
  }
});

$('autoSyncCheck').addEventListener('change', saveCurrentConfig);
$('estoqueIdInput').addEventListener('change', saveCurrentConfig);
$('pageParamInput').addEventListener('change', saveCurrentConfig);
$('urlHintInput').addEventListener('change', saveCurrentConfig);

$('syncBtn').addEventListener('click', async () => {
  const btn = $('syncBtn');
  btn.disabled = true;
  setMsg('');
  setProgress(true, 0, 1);
  try {
    await saveCurrentConfig();
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_NOW' });
    setProgress(false);
    if (!res?.ok) {
      setMsg(res?.error || 'Falha na sincronização.', 'err');
    } else {
      const m = res.meta;
      const deliveredInfo = res.deliveredTabs > 0
        ? `Enviado para ${res.deliveredTabs} aba(s) do Almox-Admin.`
        : 'Coleta salva! Abra o Almox-Admin ou baixe o JSON abaixo.';
      setMsg(`${m.totalProducts} produtos coletados em ${m.totalPages} página(s). ${deliveredInfo}`, 'ok');
      await refreshState();
    }
  } catch (err) {
    setProgress(false);
    setMsg(err?.message || 'Erro ao sincronizar.', 'err');
  } finally {
    btn.disabled = false;
  }
});

$('downloadBtn').addEventListener('click', async () => {
  let res = await chrome.runtime.sendMessage({ type: 'GET_LAST_PAYLOAD' });
  if (!res?.ok || !res.payload) {
    $('syncBtn').click();
    return;
  }
  const blob = new Blob([JSON.stringify(res.payload)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), {
    href: url,
    download: 'kanban_estoque.json'
  });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setMsg('Arquivo kanban_estoque.json baixado com sucesso.', 'ok');
});

refreshState().catch(() => {});
