const { renderOverview } = (() => {
  let chartWindowDays = 7;
  let selectedChartDay = null;
  let activePendencyFilter = 'all';
  let pinnedOpsIdx = null;
  let timelineInitialized = false;
  let revealAllMode = true;
  try {
    const savedReveal = localStorage.getItem('almox_ov_reveal_all');
    revealAllMode = savedReveal === null ? true : savedReveal === '1';
  } catch {}
  const seenActivityKeys = new Set();
  const expandedPendencyIds = new Set();

  function applyVisibilityMode(reveal) {
    revealAllMode = Boolean(reveal);
    const root = document.getElementById('overview');
    const btn = document.getElementById('ovVisibilityToggleBtn');
    const lbl = document.getElementById('ovVisibilityToggleLabel');
    if (root) {
      root.classList.toggle('is-reveal-all', revealAllMode);
      if (!revealAllMode) {
        root.querySelectorAll('.tv-panel.is-pinned').forEach(p => p.classList.remove('is-pinned'));
      }
    }
    if (btn) {
      btn.classList.toggle('is-active', revealAllMode);
      btn.setAttribute('aria-pressed', String(revealAllMode));
      btn.setAttribute('aria-label', revealAllMode ? 'Ativar Modo Painel TV (limpo)' : 'Exibir detalhes dos cards');
      btn.title = revealAllMode ? 'Ativar Modo Painel TV (limpo)' : 'Exibir detalhes dos cards';
      const eyeOpen = btn.querySelector('.ov-eye-open');
      const eyeClosed = btn.querySelector('.ov-eye-closed');
      if (eyeOpen) eyeOpen.hidden = !revealAllMode;
      if (eyeClosed) eyeClosed.hidden = revealAllMode;
    }
    if (lbl) {
      lbl.textContent = revealAllMode ? 'Modo TV' : 'Exibir tudo';
    }
    try {
      localStorage.setItem('almox_ov_reveal_all', revealAllMode ? '1' : '0');
    } catch {}
  }

  function timeGreeting() {
    const h = new Date().getHours();
    if (h < 12) return 'Bom dia';
    if (h < 18) return 'Boa tarde';
    return 'Boa noite';
  }

  function toTitleWord(word) {
    const clean = String(word || '').trim();
    if (!clean) return '';
    return clean.charAt(0).toLocaleUpperCase('pt-BR') + clean.slice(1).toLocaleLowerCase('pt-BR');
  }

  function firstNameOf(fullName) {
    const first = String(fullName || '').trim().split(/\s+/).filter(Boolean)[0];
    return first ? toTitleWord(first) : 'Operador';
  }

  function formatTimeOnly(tsOrRaw) {
    const ts = typeof tsOrRaw === 'number' ? tsOrRaw : parseBrOrIsoDate(tsOrRaw);
    if (!ts) return '';
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function updateHeroLivePill() {
    const clockEl = document.getElementById('ovHeroClock');
    const now = new Date();
    const h = now.getHours();
    if (clockEl) {
      clockEl.textContent = `${String(h).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    }
  }

  function formatCurrentDateBadge() {
    try {
      const now = new Date();
      const weekday = toTitleWord(now.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', ''));
      const dayMonth = now.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
      return `${weekday}, ${dayMonth}`;
    } catch {
      return '';
    }
  }

  function formatShortTimestamp(raw) {
    const str = String(raw || '').trim();
    if (!str) return '-';
    const ts = typeof parseBrOrIsoDate === 'function' ? parseBrOrIsoDate(str) : 0;
    if (ts) {
      const d = new Date(ts);
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const hh = String(d.getHours()).padStart(2, '0');
      const min = String(d.getMinutes()).padStart(2, '0');
      return `${dd}/${mm} ${hh}:${min}`;
    }
    return str.split(',')[0];
  }

  function buildTemporalSeries(daysCount) {
    const days = [];
    const now = new Date();
    const map = new Map();
    for (let i = daysCount - 1; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`;
      const entry = { key, label, isToday: i === 0, value: 0, ret: 0, emp: 0, ent: 0, est: 0 };
      days.push(entry);
      map.set(key, entry);
    }

    const addRecord = (rawTs, kindKey) => {
      const ts = parseBrOrIsoDate(rawTs);
      if (!ts) return;
      const d = new Date(ts);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bucket = map.get(key);
      if (bucket) {
        bucket.value += 1;
        bucket[kindKey] += 1;
      }
    };

    (db.withdrawals || []).forEach(r => addRecord(r.createdAt, 'ret'));
    (db.loansOut || []).forEach(r => addRecord(r.createdAt, 'emp'));
    (db.loansIn || []).forEach(r => addRecord(r.createdAt, 'ent'));
    (db.stockMovements || []).filter(AlmoxCore.isOperationalStockMovement).forEach(r => addRecord(r.createdAt || r.date, 'est'));

    days.forEach(pt => {
      const parts = [
        pt.ret ? `${pt.ret} retiradas` : '',
        pt.emp ? `${pt.emp} empréstimos` : '',
        pt.ent ? `${pt.ent} devoluções` : '',
        pt.est ? `${pt.est} estoque` : ''
      ].filter(Boolean);
      const head = `${pt.label}${pt.isToday ? ' (Hoje)' : ''}: ${pt.value}`;
      pt.tooltip = parts.length ? `${head} · ${parts.join(', ')}` : `${head} · Sem movimentações`;
    });
    return days;
  }

  function activeOperatorRole() {
    if (typeof AuthService !== 'undefined' && typeof AuthService.getSession === 'function') {
      const session = AuthService.getSession();
      if (session?.role) return session.role;
    }
    const op = (db.users || []).find(u => u && u.name === db.activeOperator);
    return op?.role || 'Almoxarife';
  }

  function hasUiPermission(perm) {
    if (!perm) return true;
    const role = activeOperatorRole();
    if (typeof AuthService !== 'undefined' && typeof AuthService.hasPermission === 'function') {
      return AuthService.hasPermission(role, perm);
    }
    return true;
  }

  function requiredRoleLabel(perm) {
    if (perm === 'handover:validate' || perm === 'backup:import' || perm === 'user:manage' || perm === 'record:delete') {
      return 'Supervisor';
    }
    if (perm === 'withdrawal:status' || perm === 'stock:move' || perm === 'stock:admin') {
      return 'Almoxarife';
    }
    return 'Autorizado';
  }

  function syncOverviewRbacControls() {
    document.querySelectorAll('#overview [data-required-permission]').forEach(btn => {
      const perm = btn.dataset.requiredPermission;
      const allowed = hasUiPermission(perm);
      btn.disabled = !allowed;
      btn.setAttribute('aria-disabled', String(!allowed));
      btn.classList.toggle('is-rbac-locked', !allowed);
      if (!allowed) {
        btn.title = `Disponível apenas para perfil ${requiredRoleLabel(perm)}`;
      } else if (btn.id === 'ovManageSystemBtn') {
        btn.title = 'Abrir backups e sincronização';
      } else if (!btn.title || btn.title.startsWith('Disponível apenas')) {
        btn.removeAttribute('title');
      }
    });
  }

  function renderMiniSparklineSvg(values) {
    const pts = (values && values.length) ? values : [0, 0, 0, 0, 0, 0, 0];
    const w = 62;
    const h = 22;
    const pad = 2.5;
    const maxV = Math.max(1, ...pts);
    const stepX = pts.length > 1 ? (w - pad * 2) / (pts.length - 1) : 0;
    const coords = pts.map((v, idx) => {
      const x = (pad + idx * stepX).toFixed(1);
      const y = (h - pad - (v / maxV) * (h - pad * 2)).toFixed(1);
      return [x, y];
    });
    const polyPts = coords.map(c => `${c[0]},${c[1]}`).join(' ');
    const last = coords[coords.length - 1];
    return `
      <svg class="kpi-spark-svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true">
        <polyline fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" points="${polyPts}" />
        <circle cx="${last[0]}" cy="${last[1]}" r="2.3" fill="currentColor" />
      </svg>
    `;
  }

  function renderKpiContext(snapshot, series7) {
    const sparkHost = document.getElementById('ovWithdrawalsSparkline');
    if (sparkHost) {
      sparkHost.innerHTML = renderMiniSparklineSvg(series7.map(pt => pt.ret || 0));
    }

    const wSub = document.getElementById('ovWithdrawalsSub');
    if (wSub) {
      const latestW = [...(snapshot.withdrawals || [])]
        .sort((a, b) => parseBrOrIsoDate(b.createdAt) - parseBrOrIsoDate(a.createdAt))[0];
      wSub.textContent = latestW ? `Última ${formatShortTimestamp(latestW.createdAt)}` : 'Sem registros';
    }

    const pSub = document.getElementById('ovPendingSub');
    const pPill = document.getElementById('ovErpPill');
    const pCount = snapshot.pendingErp.length;
    if (pSub) {
      if (pCount > 0) {
        const firstP = snapshot.pendingErp[0];
        pSub.textContent = `${formatShortProtocol(firstP.protocol || 'ERP')} · ${summarizeUnitName(firstP.sector)}`;
      } else {
        pSub.textContent = 'Todas lançadas';
      }
    }
    if (pPill) {
      pPill.textContent = pCount > 0 ? 'Sincronizar' : 'Em dia';
      pPill.className = `tag ${pCount > 0 ? 'pending' : 'done'}`;
    }

    const lSub = document.getElementById('ovLoansSub');
    const lPill = document.getElementById('ovLoansPill');
    const openCount = snapshot.openLoans.length;
    const overdueCount = snapshot.overdueLoans.length;
    const todayKey = typeof AlmoxCore?.todayIso === 'function' ? AlmoxCore.todayIso() : '';
    const returnedToday = (snapshot.loansIn || []).filter(e => {
      const ts = parseBrOrIsoDate(e.createdAt);
      if (!ts || !todayKey) return false;
      const d = new Date(ts);
      const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      return iso === todayKey;
    }).length;

    if (lSub) {
      if (overdueCount > 0) {
        lSub.textContent = `${overdueCount} em atraso`;
      } else if (openCount > 0) {
        lSub.textContent = `${openCount} aguardando retorno`;
      } else if (returnedToday > 0) {
        lSub.textContent = `${returnedToday} devolução(ões) hoje`;
      } else {
        lSub.textContent = snapshot.loansIn.length ? `${snapshot.loansIn.length} devolvido(s)` : 'Nenhum aberto';
      }
    }
    if (lPill) {
      lPill.textContent = overdueCount > 0 ? 'Atrasado' : openCount > 0 ? 'Em aberto' : 'Quitados';
      lPill.className = `tag ${overdueCount > 0 ? 'exp-err' : openCount > 0 ? 'pending' : 'done'}`;
    }

    const sSub = document.getElementById('ovStockSub');
    const sPill = document.getElementById('ovStockPill');
    const outCount = snapshot.outStock.length;
    const lowCount = snapshot.lowStock.length;
    if (sSub) {
      if (outCount > 0 || lowCount > 0) {
        sSub.textContent = [outCount ? `${outCount} zerado(s)` : '', lowCount ? `${lowCount} baixo(s)` : ''].filter(Boolean).join(' · ');
      } else {
        sSub.textContent = 'Mínimos abastecidos';
      }
    }
    if (sPill) {
      sPill.textContent = outCount > 0 ? 'Crítico' : lowCount > 0 ? 'Atenção' : 'Tudo em dia';
      sPill.className = `tag ${outCount > 0 ? 'exp-err' : lowCount > 0 ? 'pending' : 'done'}`;
    }
  }

  function applyOpsHighlight(idx = pinnedOpsIdx) {
    const host = document.getElementById('overviewDistributionBars');
    if (!host) return;
    const segs = host.querySelectorAll('.ops-seg');
    const items = host.querySelectorAll('.ops-legend-item');
    if (idx === null || idx === undefined || idx === '') {
      segs.forEach(s => s.classList.remove('is-hovered', 'is-dimmed'));
      items.forEach(i => i.classList.remove('is-hovered', 'is-dimmed'));
      return;
    }
    segs.forEach(s => {
      const match = s.dataset.opsIdx === String(idx);
      s.classList.toggle('is-hovered', match);
      s.classList.toggle('is-dimmed', !match);
    });
    items.forEach(i => {
      const match = i.dataset.opsIdx === String(idx);
      i.classList.toggle('is-hovered', match);
      i.classList.toggle('is-dimmed', !match);
    });
  }

  function renderDistributionBars(snapshot) {
    const wCount = snapshot.withdrawals.length;
    const lOutCount = snapshot.loansOut.length;
    const lInCount = snapshot.loansIn.length;
    const stCount = snapshot.stockMovements.length;
    const total = snapshot.totalOperations;

    const compSummary = document.getElementById('ovCompletionSummary');
    if (compSummary) {
      if (total > 0) {
        const donePct = Math.round((snapshot.completedOps / total) * 100);
        compSummary.innerHTML = `${total} operações no total · <strong class="ov-comp-pct ${donePct >= 75 ? 'is-ok' : 'is-warn'}">${donePct}% concluídas</strong>`;
      } else {
        compSummary.textContent = 'Sem operações registradas';
      }
    }

    const el = document.getElementById('overviewDistributionBars');
    if (!el) return;

    const slices = [
      { label: 'Retiradas', value: wCount, cls: 'seg-ret' },
      { label: 'Empréstimos', value: lOutCount, cls: 'seg-emp' },
      { label: 'Devoluções', value: lInCount, cls: 'seg-ent' },
      { label: 'Estoque', value: stCount, cls: 'seg-est' }
    ];

    if (!total) {
      el.innerHTML = '';
      el.hidden = true;
      return;
    }
    el.hidden = false;

    const barSegs = slices
      .map((s, idx) => ({ ...s, idx }))
      .filter(s => s.value > 0)
      .map(s => {
        const pct = Math.max(4, Math.round((s.value / total) * 100));
        return `<span class="ops-seg ${s.cls}" data-ops-idx="${s.idx}" style="flex:${s.value} 1 0%" title="${escapeHtml(s.label)}: ${s.value} (${pct}%)" tabindex="0"></span>`;
      }).join('');

    const legendItems = slices.map((s, idx) => {
      const pct = total ? Math.round((s.value / total) * 100) : 0;
      return `
        <button type="button" class="ops-legend-item${s.value === 0 ? ' is-zero' : ''}" data-ops-idx="${idx}" title="${escapeHtml(s.label)}: ${s.value} (${pct}%)">
          <span class="chart-legend-dot ${s.cls}" aria-hidden="true"></span>
          <span>${escapeHtml(s.label)}</span>
          <b>${s.value}</b>
        </button>
      `;
    }).join('');

    el.innerHTML = `
      <div class="ops-bar-track" role="img" aria-label="Distribuição das ${total} operações">${barSegs}</div>
      <div class="ops-legend-row">${legendItems}</div>
    `;
    applyOpsHighlight(pinnedOpsIdx);
  }

  function attentionIconFor(item) {
    const id = String(item?.id || '');
    if (id.startsWith('batch_exp:')) return 'calendar-x';
    if (id.startsWith('stock_zero:')) return 'package-x';
    if (id.startsWith('stock_low:')) return 'alert-triangle';
    if (id.startsWith('loan_overdue:') || id.startsWith('loan_due:')) return 'clock';
    if (id.startsWith('loan_')) return 'repeat';
    if (id.startsWith('erp_pending:')) return 'clipboard-list';
    return 'clipboard-check';
  }

  function shortCategoryLabel(rawCategory) {
    const c = String(rawCategory || '').trim();
    if (c === 'Pendência de requisição ERP') return 'Pendência ERP';
    if (c === 'Empréstimo vencido') return 'Empréstimo em atraso';
    return c;
  }

  function attentionTypeClass(item) {
    const id = String(item?.id || '');
    if (id.startsWith('batch_exp:')) return 'type-expiry';
    if (id.startsWith('stock_')) return 'type-stock';
    if (id.startsWith('loan_')) return 'type-loan';
    return '';
  }

  function summarizeUnitName(raw) {
    const str = String(raw || '').trim();
    if (!str) return '-';
    const dashMatch = str.match(/^([A-ZÀ-Ú0-9]{2,12})\s*[-–]\s+/);
    if (dashMatch) return dashMatch[1];
    if (str.length <= 24) return str;
    return `${str.slice(0, 22).trim()}…`;
  }

  function matchesPendencyFilter(item, filterKey) {
    if (!filterKey || filterKey === 'all') return true;
    if (filterKey === 'priority') return item.priority === 'critica' || item.priority === 'alta';
    if (filterKey === 'erp') return String(item.id || '').startsWith('erp_pending:');
    if (filterKey === 'validade') return String(item.id || '').startsWith('batch_exp:');
    return item.priority === filterKey;
  }

  function renderAttentionCenter(operationalQueue) {
    const el = document.getElementById('overviewAttentionCenter');
    const idleEl = document.getElementById('ovPendIdle');
    const card = document.getElementById('overviewPendencyCard');
    const badge = document.getElementById('ovAlertCountBadge');
    const foot = document.getElementById('ovPendencyFooter');
    if (!el) return;

    const queue = (operationalQueue || []).filter(it => it.domain !== 'system');
    const filtered = queue.filter(it => matchesPendencyFilter(it, activePendencyFilter));
    const criticalCount = queue.filter(it => it.priority === 'critica').length;
    const highOrCritical = queue.filter(it => it.priority === 'critica' || it.priority === 'alta').length;

    if (card) {
      card.classList.toggle('has-pendencies', queue.length > 0 && criticalCount === 0);
      card.classList.toggle('is-critical', criticalCount > 0);
    }

    if (badge) {
      badge.textContent = queue.length === 0 ? 'Em dia' : String(queue.length);
      badge.className = 'tag bento-head-pill';
    }

    if (idleEl) {
      if (!queue.length) {
        idleEl.innerHTML = `
          <div class="tv-droplet-aura">
            <span class="tv-droplet-ring" aria-hidden="true"></span>
            <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
            <strong class="tv-hero-num is-ok">0</strong>
          </div>
          <span class="tv-hero-caption">tudo em dia</span>
          <div class="tv-droplets" aria-hidden="true">
            <span class="tv-drop"></span>
            <span class="tv-drop"></span>
            <span class="tv-drop"></span>
          </div>
        `;
      } else {
        const dropCls = criticalCount > 0 ? ' is-err' : ' is-warn';
        const dropCount = Math.min(3, Math.max(1, queue.length));
        const drops = Array.from({ length: dropCount }, () =>
          `<span class="tv-drop${dropCls}" aria-hidden="true"></span>`
        ).join('');
        idleEl.innerHTML = `
          <div class="tv-droplet-aura">
            <span class="tv-droplet-ring" aria-hidden="true"></span>
            <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
            <strong class="tv-hero-num ${criticalCount > 0 ? 'is-err' : 'is-warn'}">${queue.length}</strong>
          </div>
          <span class="tv-hero-caption">${queue.length === 1 ? 'pendência ativa' : 'pendências ativas'}</span>
          <div class="tv-droplets" aria-hidden="true">${drops}</div>
        `;
      }
    }

    if (!filtered.length) {
      el.innerHTML = renderEmptyState(
        queue.length ? 'Nada neste filtro.' : 'Operação em dia',
        queue.length ? 'Selecione "Todas" para ver os demais avisos.' : '',
        { compact: true }
      );
      if (foot) foot.hidden = true;
      return;
    }

    const iconFn = typeof renderLucideIcon === 'function' ? renderLucideIcon : () => '';
    const lockIco = iconFn('lock', { size: 11 });
    const chevIco = iconFn('chevron-right', { size: 14, className: 'alert-chevron' });

    el.innerHTML = filtered.slice(0, 7).map(item => {
      const toneCls = item.priority === 'critica' ? 'tone-err' : item.priority === 'alta' ? 'tone-warn' : '';
      const allowed = hasUiPermission(item.requiredPermission);
      const lockRole = requiredRoleLabel(item.requiredPermission);
      const showPriority = item.priority === 'critica' || item.priority === 'alta';
      const isOpen = expandedPendencyIds.has(item.id);
      const title = shortCategoryLabel(item.category);

      return `
        <div class="pendency-item ${toneCls}${isOpen ? ' is-open' : ''}" data-pendency-id="${escapeHtml(item.id)}">
          <button type="button" class="pendency-trigger" aria-expanded="${isOpen ? 'true' : 'false'}">
            <span class="alert-row-ico ${attentionTypeClass(item)}" aria-hidden="true">${iconFn(attentionIconFor(item), { size: 14 })}</span>
            <div class="alert-row-body">
              <span class="alert-row-title">${escapeHtml(title)}</span>
              <div class="alert-row-context">${escapeHtml(item.context)}</div>
            </div>
            <div class="alert-row-meta">
              ${showPriority ? `<span class="tag ${escapeHtml(item.priorityTagCls)}">${escapeHtml(item.priorityLabel)}</span>` : ''}
              ${chevIco}
            </div>
          </button>
          <div class="pendency-detail"${isOpen ? '' : ' hidden'}>
            <span class="pendency-action-text">${escapeHtml(item.recommendedAction || 'Abrir módulo para verificação.')}</span>
            ${allowed
              ? `<button type="button" class="secondary sm pendency-open-btn" data-action="${escapeHtml(item.action)}" data-value="${escapeHtml(item.actionValue || '')}" data-required-permission="${escapeHtml(item.requiredPermission || '')}">Abrir</button>`
              : `<span class="rbac-lock-chip">${lockIco}${escapeHtml(lockRole)}</span>`
            }
          </div>
        </div>
      `;
    }).join('') + (filtered.length > 7 ? `<div class="muted alert-overflow-note">+ ${filtered.length - 7} no módulo</div>` : '');

    if (foot) {
      foot.hidden = false;
      foot.innerHTML = `<span>Clique em um aviso para expandir e agir</span><span>${filtered.length} exibido(s)</span>`;
    }
  }

  function renderRecentTimeline() {
    const el = document.getElementById('overviewActivityTimeline');
    if (!el) return;
    const events = [];

    (db.withdrawals || []).slice(0, 6).forEach(w => {
      const unitShort = summarizeUnitName(w.sector);
      const shortP = formatShortProtocol(w.protocol);
      events.push({
        key: `withdrawal:${w.id}`,
        kind: 'withdrawal',
        id: w.id,
        ts: parseBrOrIsoDate(w.createdAt),
        icon: 'arrow-up-right',
        title: `Retirada · ${shortP}`,
        detail: `${unitShort} · ${(w.items || []).length} item(ns)`,
        tooltip: `Retirada ${shortP} · ${w.sector || '-'} · ${firstNameOf(w.requester)}`,
        time: formatShortTimestamp(w.createdAt),
        tone: w.status === 'done' ? '' : 'warn'
      });
    });
    (db.loansOut || []).slice(0, 6).forEach(l => {
      const unitShort = summarizeUnitName(l.sector);
      const shortP = formatShortProtocol(l.protocol);
      events.push({
        key: `loan_out:${l.id}`,
        kind: 'loan_out',
        id: l.id,
        ts: parseBrOrIsoDate(l.createdAt),
        icon: 'repeat',
        title: `Empréstimo · ${shortP}`,
        detail: `${unitShort} · ${AlmoxCore.getLoanLifecycleState(l).label}`,
        tooltip: `Empréstimo ${shortP} · ${l.sector || '-'} · ${AlmoxCore.getLoanLifecycleState(l).label}`,
        time: formatShortTimestamp(l.createdAt),
        tone: l.status === 'returned' ? '' : 'info'
      });
    });
    (db.loansIn || []).slice(0, 6).forEach(e => {
      const unitShort = summarizeUnitName(e.sector);
      const shortP = formatShortProtocol(e.protocol);
      const shortRef = formatShortProtocol(e.refProtocol || '');
      events.push({
        key: `loan_in:${e.id}`,
        kind: 'loan_in',
        id: e.id,
        ts: parseBrOrIsoDate(e.createdAt),
        icon: 'rotate-ccw',
        title: `Devolução · ${shortP}`,
        detail: shortRef ? `${unitShort} · Ref. ${shortRef}` : `${unitShort} · ${(e.items || []).length} item(ns)`,
        tooltip: `Devolução ${shortP} · ${e.sector || '-'}${shortRef ? ` · Ref. ${shortRef}` : ''}`,
        time: formatShortTimestamp(e.createdAt),
        tone: ''
      });
    });
    (db.stockMovements || []).filter(AlmoxCore.isOperationalStockMovement).slice(0, 6).forEach(m => {
      const shortP = formatShortProtocol(m.protocol || 'EST');
      events.push({
        key: `stock:${m.id}`,
        kind: 'stock',
        id: m.id,
        ts: parseBrOrIsoDate(m.createdAt || m.date),
        icon: 'layers',
        title: `${m.type === 'entry' ? 'Entrada' : 'Saída'} · ${shortP}`,
        detail: `${summarizeUnitName(m.itemName)} (${AlmoxCore.fmt(m.quantity)} ${m.unit})`,
        tooltip: `${m.type === 'entry' ? 'Entrada' : 'Saída'} ${shortP} · ${m.itemName} (${AlmoxCore.fmt(m.quantity)} ${m.unit})`,
        time: formatShortTimestamp(m.createdAt || m.date),
        tone: m.type === 'exit' ? 'warn' : ''
      });
    });

    const sorted = events.sort((a, b) => b.ts - a.ts);
    const latest = sorted.slice(0, 4);
    latest.forEach(ev => {
      ev.isNew = timelineInitialized && !seenActivityKeys.has(ev.key);
      seenActivityKeys.add(ev.key);
    });
    timelineInitialized = true;
    el.innerHTML = renderActivityTimeline(latest, 'Sem atividade recente.');

    const actIdle = document.getElementById('ovActIdle');
    if (actIdle) {
      const now = new Date();
      const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      const allOps = [
        ...(db.withdrawals || []).map(r => parseBrOrIsoDate(r.createdAt)),
        ...(db.loansOut || []).map(r => parseBrOrIsoDate(r.createdAt)),
        ...(db.loansIn || []).map(r => parseBrOrIsoDate(r.createdAt)),
        ...(db.stockMovements || []).filter(AlmoxCore.isOperationalStockMovement).map(r => parseBrOrIsoDate(r.createdAt || r.date))
      ].filter(ts => Number.isFinite(ts) && ts > 0);
      const todayCount = allOps.filter(ts => ts >= startOfToday).length;
      const totalCount = allOps.length;
      const newestTs = sorted[0]?.ts || (allOps.length ? Math.max(...allOps) : 0);

      if (!totalCount) {
        actIdle.innerHTML = `
          <div class="tv-droplet-aura">
            <span class="tv-droplet-ring" aria-hidden="true"></span>
            <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
            <strong class="tv-hero-num is-teal">0</strong>
          </div>
          <span class="tv-hero-caption">movimentações hoje</span>
          <span class="tv-hero-sub">Nenhum registro até o momento</span>
          <div class="tv-droplets" aria-hidden="true">
            <span class="tv-drop is-teal"></span>
            <span class="tv-drop is-teal"></span>
            <span class="tv-drop is-teal"></span>
          </div>
        `;
      } else {
        const displayNum = todayCount > 0 ? todayCount : totalCount;
        const caption = todayCount > 0
          ? (todayCount === 1 ? 'movimentação hoje' : 'movimentações hoje')
          : (totalCount === 1 ? 'movimentação registrada' : 'movimentações registradas');
        let timeLabel = '';
        if (newestTs) {
          const hhmm = formatTimeOnly(newestTs);
          if (newestTs >= startOfToday) {
            timeLabel = `Mais recente às ${hhmm}`;
          } else {
            const nd = new Date(newestTs);
            const ddmm = `${String(nd.getDate()).padStart(2, '0')}/${String(nd.getMonth() + 1).padStart(2, '0')}`;
            timeLabel = `Mais recente em ${ddmm} às ${hhmm}`;
          }
        }
        actIdle.innerHTML = `
          <div class="tv-droplet-aura">
            <span class="tv-droplet-ring" aria-hidden="true"></span>
            <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
            <strong class="tv-hero-num is-teal">${displayNum}</strong>
          </div>
          <span class="tv-hero-caption">${caption}</span>
          ${timeLabel ? `<span class="tv-hero-sub">${escapeHtml(timeLabel)}</span>` : ''}
          <div class="tv-droplets" aria-hidden="true">
            <span class="tv-drop is-teal"></span>
            <span class="tv-drop is-teal"></span>
            <span class="tv-drop is-teal"></span>
          </div>
        `;
      }
    }
  }

  function renderIntegrityPanel(snapshot, systemQueue = []) {
    const el = document.getElementById('overviewIntegrityBox');
    const card = document.getElementById('overviewSystemHealthCard');
    const healthBadge = document.getElementById('ovSystemHealthBadge');
    const healthLabel = document.getElementById('ovSystemHealthLabel');
    if (!el) return;

    const authBadge = document.getElementById('backupFolderAuthorized');
    const bkpsAuthorized = Boolean(authBadge && !authBadge.hidden);
    const receiptStatusText = document.getElementById('receiptArchiveStatus')?.textContent || '';
    const receiptOk = receiptStatusText.includes('Pasta pronta') || receiptStatusText.includes('Pasta autorizada') || receiptStatusText.includes('Último comprovante');

    const h = snapshot.latestHandover;
    const hValidated = h && (h.supervisorValidated === true || h.status === 'validated');
    const handoverLabel = h
      ? `${h.protocol} (${hValidated ? 'Validado' : 'Pendente'})`
      : 'Sem registro';

    const syncErr = (systemQueue || []).find(i => i.id === 'backup_sync_error');
    const backupNeeded = (systemQueue || []).find(i => i.id === 'backup_needed');
    const hasOps = snapshot.totalOperations > 0;

    let dotState = { label: 'Sistema íntegro', cls: 'is-ok' };
    if (syncErr) {
      dotState = { label: 'Falha de sincronização', cls: 'is-err' };
    } else if (backupNeeded || !bkpsAuthorized || (hasOps && !bkpsAuthorized) || (h && !hValidated)) {
      dotState = { label: 'Atenção pendente', cls: 'is-warn' };
    }

    if (card) card.classList.toggle('is-sync-error', Boolean(syncErr));
    if (healthBadge) {
      healthBadge.className = `system-status-dot ${dotState.cls}`;
      healthBadge.title = dotState.label;
      healthBadge.setAttribute('aria-label', dotState.label);
    }
    if (healthLabel) {
      healthLabel.textContent = dotState.short;
      healthLabel.className = `sys-head-label ${dotState.cls}`;
    }

    const syncText = syncErr ? 'Falha' : bkpsAuthorized ? (snapshot.bkpsReceipt ? 'Em dia' : 'Pronta') : 'Pendente';
    const syncCls = syncErr ? 'is-err' : bkpsAuthorized ? 'is-ok' : 'is-warn';
    const totalOps = snapshot.totalOperations || 0;
    const doneOps = snapshot.completedOps || 0;
    const donePct = totalOps > 0 ? Math.round((doneOps / totalOps) * 100) : 0;

    el.innerHTML = `
      <div class="sys-mini-tile">
        <span class="sys-mini-lbl">Sincronização</span>
        <strong id="ovSyncStateVal" class="sys-mini-val ${syncCls}">${escapeHtml(syncText)}</strong>
      </div>
      <div class="sys-mini-tile">
        <span class="sys-mini-lbl">Plantão atual</span>
        <strong class="sys-mini-val ${!h ? '' : hValidated ? 'is-ok' : 'is-warn'}">${escapeHtml(handoverLabel)}</strong>
      </div>
      <div class="sys-mini-tile" title="Comprovantes em PDF: ${receiptOk ? 'Pasta autorizada' : 'Exportação opcional'}">
        <span class="sys-mini-lbl">Comprovante PDF</span>
        <strong class="sys-mini-val ${receiptOk ? 'is-ok' : ''}">${receiptOk ? 'Pronto' : 'Opcional'}</strong>
      </div>
      <div class="sys-mini-tile">
        <span class="sys-mini-lbl">Taxa de conclusão</span>
        <strong id="ovLocalStateVal" class="sys-mini-val ${totalOps > 0 && donePct >= 75 ? 'is-ok' : ''}">${totalOps > 0 ? `${donePct}% (${doneOps} de ${totalOps})` : 'Sem registros'}</strong>
      </div>
    `;

    const sysIdle = document.getElementById('ovSysIdle');
    if (sysIdle) {
      const handoverShort = h ? (hValidated ? 'Plantão validado' : 'Plantão aguardando validação') : 'Plantão sem registro';
      const sysDropCls = syncErr ? ' is-err' : !bkpsAuthorized ? ' is-warn' : '';
      sysIdle.innerHTML = `
        <div class="tv-droplet-aura">
          <span class="tv-droplet-ring" aria-hidden="true"></span>
          <span class="tv-droplet-ring ring-2" aria-hidden="true"></span>
          <strong class="tv-hero-num ${totalOps > 0 && donePct >= 75 ? 'is-ok' : ''}">${totalOps > 0 ? `${donePct}%` : 'Ativo'}</strong>
        </div>
        <span class="tv-hero-caption">${totalOps > 0 ? 'operações concluídas' : 'sistema operacional'}</span>
        <span class="tv-hero-sub">${escapeHtml(handoverShort)} · ${escapeHtml(syncText)}</span>
        <div class="tv-droplets" aria-hidden="true">
          <span class="tv-drop${sysDropCls}"></span>
          <span class="tv-drop${sysDropCls}"></span>
          <span class="tv-drop${sysDropCls}"></span>
        </div>
      `;
    }
  }

  let lastChartW = 0;
  let lastChartH = 0;

  function renderOverviewChartOnly(series = null) {
    const chartEl = document.getElementById('overviewTemporalChart');
    if (!chartEl) return;
    const data = series || buildTemporalSeries(chartWindowDays);
    const cw = chartEl.clientWidth || 0;
    const ch = chartEl.clientHeight || 0;
    if (cw > 120 && ch > 80) {
      lastChartW = cw;
      lastChartH = ch;
    }
    const availH = Math.max(80, ch);
    const ratio = (cw > 120 && ch > 80) ? Math.min(6.4, Math.max(2.6, cw / availH)) : 4.2;
    const svgHeight = 148;
    const svgWidth = Math.round(svgHeight * ratio);
    chartEl.innerHTML = renderTemporalSvgChart(data, `Sem dados nos últimos ${chartWindowDays}d.`, {
      compact: true,
      hideLegend: true,
      ghostTracks: true,
      viewWidth: svgWidth,
      viewHeight: svgHeight
    });
    applyChartSelection(selectedChartDay);
  }

  function renderOverview() {
    const snapshot = AlmoxCore.getSnapshot();
    const operationalQueue = snapshot.operationalAttentionQueue || (snapshot.attentionQueue || []).filter(i => i.domain !== 'system');
    const systemQueue = snapshot.systemAttentionQueue || (snapshot.attentionQueue || []).filter(i => i.domain === 'system');

    const greetingEl = document.getElementById('overviewGreeting');
    const datePillEl = document.getElementById('ovCurrentDatePill');
    if (greetingEl) greetingEl.textContent = `${timeGreeting()}, ${firstNameOf(db.activeOperator)}`;
    if (datePillEl) datePillEl.textContent = formatCurrentDateBadge();
    updateHeroLivePill();

    animateMetricValue(document.getElementById('ovTotalWithdrawals'), snapshot.withdrawals.length);
    animateMetricValue(document.getElementById('ovPendingErp'), snapshot.pendingErp.length);
    animateMetricValue(document.getElementById('ovOpenLoans'), snapshot.openLoans.length);
    animateMetricValue(document.getElementById('ovStockAlerts'), snapshot.lowStock.length + snapshot.outStock.length);

    document.getElementById('ovPendingCard')?.classList.toggle('has-warn', snapshot.pendingErp.length > 0);
    document.getElementById('ovLoansCard')?.classList.toggle('has-warn', snapshot.openLoans.length > 0 && snapshot.overdueLoans.length === 0);
    document.getElementById('ovLoansCard')?.classList.toggle('has-err', snapshot.overdueLoans.length > 0);
    document.getElementById('ovStockCard')?.classList.toggle('has-err', snapshot.outStock.length > 0);
    document.getElementById('ovStockCard')?.classList.toggle('has-warn', snapshot.outStock.length === 0 && snapshot.lowStock.length > 0);

    const series = buildTemporalSeries(chartWindowDays);
    const series7 = chartWindowDays === 7 ? series : buildTemporalSeries(7);
    renderKpiContext(snapshot, series7);

    const windowSum = series.reduce((acc, pt) => acc + pt.value, 0);
    const movBadge = document.getElementById('ovTotalMovsBadge');
    if (movBadge) {
      movBadge.textContent = `${windowSum} em ${chartWindowDays}d`;
    }

    renderOverviewChartOnly(series);
    syncOverviewRbacControls();
    renderDistributionBars(snapshot);
    renderAttentionCenter(operationalQueue);
    renderRecentTimeline();
    renderIntegrityPanel(snapshot, systemQueue);
    applyVisibilityMode(revealAllMode);
  }

  document.getElementById('ovVisibilityToggleBtn')?.addEventListener('click', () => {
    applyVisibilityMode(!revealAllMode);
  });

  const overviewRoot = document.getElementById('overview');
  if (overviewRoot) {
    overviewRoot.querySelectorAll('.tv-panel').forEach(panel => {
      panel.addEventListener('mouseleave', () => {
        panel.classList.remove('is-pinned');
        if (document.activeElement && panel.contains(document.activeElement)) {
          document.activeElement.blur?.();
        }
      });
    });
    overviewRoot.addEventListener('click', event => {
      const panel = event.target.closest?.('.tv-panel');
      if (!panel) {
        overviewRoot.querySelectorAll('.tv-panel.is-pinned').forEach(p => p.classList.remove('is-pinned'));
        return;
      }
      const isTouch = typeof window.matchMedia === 'function' && window.matchMedia('(hover: none)').matches;
      if (isTouch && !event.target.closest?.('button, a, select, input')) {
        overviewRoot.querySelectorAll('.tv-panel.is-pinned').forEach(p => {
          if (p !== panel) p.classList.remove('is-pinned');
        });
        panel.classList.toggle('is-pinned');
      }
    });
  }
  document.addEventListener('click', event => {
    if (!overviewRoot?.contains(event.target)) {
      overviewRoot?.querySelectorAll('.tv-panel.is-pinned').forEach(p => p.classList.remove('is-pinned'));
    }
  });
  applyVisibilityMode(revealAllMode);

  document.getElementById('ovPriorityFilterGroup')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-filter]');
    if (!btn) return;
    activePendencyFilter = btn.dataset.filter || 'all';
    document.querySelectorAll('#ovPriorityFilterGroup button[data-filter]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    btn.blur?.();
    if (typeof AlmoxCore !== 'undefined') {
      const q = AlmoxCore.buildAttentionQueue().filter(it => it.domain !== 'system');
      renderAttentionCenter(q);
    }
  });

  document.getElementById('ovChartPeriodGroup')?.addEventListener('click', event => {
    const btn = event.target.closest('button[data-period]');
    if (!btn) return;
    chartWindowDays = Number(btn.dataset.period) || 7;
    selectedChartDay = null;
    document.querySelectorAll('#ovChartPeriodGroup button[data-period]').forEach(b => {
      const active = b === btn;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    });
    renderOverview();
  });

  document.getElementById('overviewAttentionCenter')?.addEventListener('click', event => {
    if (event.target.closest('.pendency-open-btn')) return;
    const trigger = event.target.closest('.pendency-trigger');
    const itemEl = trigger?.closest('.pendency-item');
    if (!itemEl) return;
    const id = itemEl.dataset.pendencyId || '';
    const detail = itemEl.querySelector('.pendency-detail');
    const nowOpen = itemEl.classList.toggle('is-open');
    trigger.setAttribute('aria-expanded', String(nowOpen));
    if (detail) detail.hidden = !nowOpen;
    if (id) {
      if (nowOpen) expandedPendencyIds.add(id);
      else expandedPendencyIds.delete(id);
    }
    if (event.detail > 0) trigger.blur?.();
  });

  function applyChartSelection(dayKey = selectedChartDay) {
    const host = document.getElementById('overviewTemporalChart');
    if (!host) return;
    const svg = host.querySelector('.chart-svg');
    const cols = host.querySelectorAll('.chart-col');
    if (svg) svg.classList.toggle('has-selection', Boolean(dayKey));
    cols.forEach(col => {
      const match = Boolean(dayKey && col.dataset.dayKey === dayKey);
      col.classList.toggle('is-selected', match);
    });
  }

  const movChartHost = document.getElementById('overviewTemporalChart');
  if (movChartHost) {
    let lastHoveredKey = null;
    movChartHost.addEventListener('mouseover', event => {
      const col = event.target.closest('.chart-col');
      const nextKey = col ? col.dataset.dayKey : selectedChartDay;
      if (nextKey === lastHoveredKey) return;
      lastHoveredKey = nextKey;
      applyChartSelection(nextKey);
    });
    movChartHost.addEventListener('mouseleave', () => {
      lastHoveredKey = selectedChartDay;
      applyChartSelection(selectedChartDay);
    });
    movChartHost.addEventListener('click', event => {
      const col = event.target.closest('.chart-col');
      if (!col) return;
      selectedChartDay = selectedChartDay === col.dataset.dayKey ? null : col.dataset.dayKey;
      lastHoveredKey = selectedChartDay;
      applyChartSelection(selectedChartDay);
    });
    if (typeof ResizeObserver === 'function') {
      let chartResizeRaf = null;
      const chartObserver = new ResizeObserver(entries => {
        const rect = entries[0]?.contentRect;
        if (!rect || rect.width < 120 || rect.height < 80) return;
        if (Math.abs(rect.width - lastChartW) < 20 && Math.abs(rect.height - lastChartH) < 16) return;
        if (chartResizeRaf) cancelAnimationFrame(chartResizeRaf);
        chartResizeRaf = requestAnimationFrame(() => renderOverviewChartOnly());
      });
      chartObserver.observe(movChartHost);
    }
  }
  updateHeroLivePill();
  setInterval(updateHeroLivePill, 15000);

  const opsHost = document.getElementById('overviewDistributionBars');
  if (opsHost) {
    opsHost.addEventListener('mouseover', event => {
      const target = event.target.closest('[data-ops-idx]');
      applyOpsHighlight(target ? target.dataset.opsIdx : pinnedOpsIdx);
    });
    opsHost.addEventListener('mouseleave', () => applyOpsHighlight(pinnedOpsIdx));
    opsHost.addEventListener('click', event => {
      const target = event.target.closest('[data-ops-idx]');
      if (!target) return;
      pinnedOpsIdx = pinnedOpsIdx === target.dataset.opsIdx ? null : target.dataset.opsIdx;
      applyOpsHighlight(pinnedOpsIdx);
    });
    opsHost.addEventListener('focusin', event => {
      const target = event.target.closest('[data-ops-idx]');
      if (target) applyOpsHighlight(target.dataset.opsIdx);
    });
    opsHost.addEventListener('focusout', event => {
      if (!opsHost.contains(event.relatedTarget)) applyOpsHighlight(pinnedOpsIdx);
    });
  }

  const timelineHost = document.getElementById('overviewActivityTimeline');
  if (timelineHost) {
    const openTimelineRecord = target => {
      const item = target?.closest?.('[data-activity-kind][data-activity-id]');
      if (!item || typeof openHistoryDetail !== 'function') return;
      openHistoryDetail(item.dataset.activityKind, item.dataset.activityId);
    };
    timelineHost.addEventListener('click', event => openTimelineRecord(event.target));
    timelineHost.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openTimelineRecord(event.target);
      }
    });
  }

  return { renderOverview };
})();
