const {
  openDrawer,
  closeDrawer,
  openRowMenu,
  closeRowMenu,
  animateMetricValue,
  computeAdaptivePageSize,
  renderEmptyState,
  renderActivityTimeline,
  renderTemporalSvgChart,
  renderOperationDonutSvg,
  attachStockPicker,
} = (() => {
  let lastFocusedEl = null;
  let activeMenuEl = null;

  function computeAdaptivePageSize(mode = 'grid') {
    const h = Number(window.innerHeight) || 768;
    if (mode === 'compact') {
      if (h >= 1000) return 11;
      if (h >= 860) return 8;
      if (h >= 740) return 6;
      return 5;
    }
    if (h >= 1000) return 11;
    if (h >= 860) return 8;
    if (h >= 740) return 7;
    return 5;
  }

  function animateMetricValue(el, targetValue, formatter = v => String(v)) {
    if (!el) return;
    const numeric = Number(targetValue);
    if (!Number.isFinite(numeric)) {
      el.textContent = String(targetValue ?? '0');
      return;
    }
    const reduced = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || typeof window.requestAnimationFrame !== 'function') {
      el.dataset.metricVal = String(numeric);
      el.textContent = formatter(numeric);
      return;
    }
    const prev = el.dataset.metricVal !== undefined ? Number(el.dataset.metricVal) : 0;
    el.dataset.metricVal = String(numeric);
    if (prev === numeric) {
      el.textContent = formatter(numeric);
      return;
    }
    const start = performance.now();
    const duration = 620;
    el.classList.add('is-updating');
    const step = now => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 3);
      const current = Math.round(prev + (numeric - prev) * eased);
      el.textContent = formatter(current);
      if (t < 1) window.requestAnimationFrame(step);
      else {
        el.textContent = formatter(numeric);
        el.classList.remove('is-updating');
      }
    };
    window.requestAnimationFrame(step);
  }

  function openDrawer({ title, subtitleHtml = '', bodyHtml = '', actionsHtml = '' }) {
    const backdrop = document.getElementById('detailDrawerBackdrop');
    const titleEl = document.getElementById('detailDrawerTitle');
    const subEl = document.getElementById('detailDrawerSub');
    const bodyEl = document.getElementById('detailDrawerBody');
    const footEl = document.getElementById('detailDrawerFoot');
    if (!backdrop || !titleEl || !bodyEl) return;

    closeRowMenu();
    lastFocusedEl = document.activeElement;
    titleEl.textContent = title || 'Detalhes';
    if (subEl) subEl.innerHTML = subtitleHtml;
    bodyEl.innerHTML = bodyHtml;
    if (footEl) {
      footEl.innerHTML = actionsHtml;
      footEl.hidden = !String(actionsHtml || '').trim();
    }
    backdrop.hidden = false;
    backdrop.setAttribute('aria-hidden', 'false');
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => backdrop.classList.add('is-open'));
    } else {
      backdrop.classList.add('is-open');
    }
    document.getElementById('detailDrawerCloseBtn')?.focus?.();
  }

  function closeDrawer() {
    const backdrop = document.getElementById('detailDrawerBackdrop');
    if (!backdrop || backdrop.hidden) return;
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
    setTimeout(() => {
      if (!backdrop.classList.contains('is-open')) backdrop.hidden = true;
    }, 260);
    if (lastFocusedEl && typeof lastFocusedEl.focus === 'function') {
      lastFocusedEl.focus();
      lastFocusedEl = null;
    }
  }

  function closeRowMenu() {
    if (activeMenuEl) {
      activeMenuEl.remove();
      activeMenuEl = null;
    }
  }

  function openRowMenu(anchorBtn, items) {
    closeRowMenu();
    if (!anchorBtn || !items?.length) return;
    const menu = document.createElement('div');
    menu.className = 'row-menu-popover no-print';
    menu.setAttribute('role', 'menu');
    menu.innerHTML = items.map(item => `
      <button type="button" role="menuitem" class="${item.danger ? 'is-danger' : ''}" data-action="${escapeHtml(item.action)}" data-value="${escapeHtml(item.value || '')}">
        ${escapeHtml(item.label)}
      </button>
    `).join('');

    document.body.appendChild(menu);
    const rect = anchorBtn.getBoundingClientRect ? anchorBtn.getBoundingClientRect() : { right: 200, bottom: 200, top: 180 };
    const w = menu.offsetWidth || 190;
    const h = menu.offsetHeight || items.length * 36;
    const vw = window.innerWidth || 1200;
    const vh = window.innerHeight || 768;
    const left = Math.max(8, Math.min(rect.right - w, vw - w - 10));
    const top = rect.bottom + h + 8 > vh ? Math.max(8, rect.top - h - 4) : rect.bottom + 4;
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    menu.addEventListener('click', event => {
      const btn = event.target.closest?.('button[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      const value = btn.dataset.value;
      closeRowMenu();
      if (typeof window.dispatchRecordAction === 'function') {
        window.dispatchRecordAction(action, value);
      }
    });

    activeMenuEl = menu;
  }

  if (typeof document.addEventListener === 'function') {
    document.addEventListener('click', event => {
      if (activeMenuEl && !activeMenuEl.contains(event.target) && !event.target.closest?.('[data-row-menu-btn]')) {
        closeRowMenu();
      }
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') {
        closeRowMenu();
        closeDrawer();
      }
    });
  }
  document.getElementById('detailDrawerBackdrop')?.addEventListener('click', event => {
    if (event.target.id === 'detailDrawerBackdrop') closeDrawer();
  });
  document.getElementById('detailDrawerCloseBtn')?.addEventListener('click', closeDrawer);

  function renderEmptyState(message, subtitle = '', { compact = false } = {}) {
    return `<div class="empty-state${compact ? ' is-compact' : ''}"><strong>${escapeHtml(message)}</strong>${subtitle ? `<p class="muted mt-xs">${escapeHtml(subtitle)}</p>` : ''}</div>`;
  }

  function renderActivityTimeline(items, emptyText = 'Sem movimentações recentes.') {
    if (!items || !items.length) return renderEmptyState(emptyText, '', { compact: true });
    return `
      <ul class="activity-timeline">
        ${items.map(it => {
          const ico = typeof renderLucideIcon === 'function'
            ? renderLucideIcon(it.icon || 'activity', { size: 14 })
            : '';
          const clickable = Boolean(it.kind && it.id);
          const clickAttrs = clickable
            ? ` data-activity-kind="${escapeHtml(it.kind)}" data-activity-id="${escapeHtml(it.id)}" tabindex="0" role="button"`
            : '';
          const titleAttr = it.tooltip ? ` title="${escapeHtml(it.tooltip)}"` : '';
          const newCls = it.isNew ? ' is-new-entry' : '';
          return `
            <li class="timeline-item${clickable ? ' is-clickable' : ''}${newCls}"${clickAttrs}${titleAttr}>
              <span class="timeline-icon-pill ${escapeHtml(it.tone || '')}" aria-hidden="true">${ico}</span>
              <div style="min-width:0">
                <div class="timeline-title">${escapeHtml(it.title)}</div>
                <div class="timeline-sub">${escapeHtml(it.detail)}</div>
              </div>
              <span class="timeline-time">${escapeHtml(it.time)}</span>
            </li>
          `;
        }).join('')}
      </ul>
    `;
  }

  function renderTemporalSvgChart(series, emptyText = 'Sem dados no período.', { compact = false, hideLegend = false, ghostTracks = false, viewWidth = 0, viewHeight = 0 } = {}) {
    if (!series || !series.length || series.every(d => d.value === 0)) {
      return renderEmptyState(emptyText, 'As movimentações registradas aparecerão aqui.', { compact: true });
    }
    const maxVal = Math.max(1, ...series.map(d => d.value));
    const width = Number(viewWidth) || 520;
    const height = Number(viewHeight) || (compact ? 140 : 148);
    const padX = 28;
    const padRight = 14;
    const padTop = compact ? 18 : 20;
    const baseBottom = height - 26;
    const plotH = Math.max(40, baseBottom - padTop);
    const step = (width - padX - padRight) / series.length;
    const barW = Math.min(compact ? 42 : 34, Math.max(8, step * 0.44));

    const midVal = Math.ceil(maxVal / 2);
    const midY = Math.round(baseBottom - (midVal / maxVal) * plotH);
    const topY = padTop;

    const uid = `mclip-${Math.random().toString(36).slice(2, 8)}`;
    const sliceDefs = [
      { key: 'ret', label: 'Retiradas', cls: 'seg-ret', top: '#0D3025', bot: '#18513E' },
      { key: 'emp', label: 'Empréstimos', cls: 'seg-emp', top: '#176B50', bot: '#258767' },
      { key: 'ent', label: 'Devoluções', cls: 'seg-ent', top: '#79AA93', bot: '#9AC3AF' },
      { key: 'est', label: 'Estoque', cls: 'seg-est', top: '#A47539', bot: '#C59A5D' }
    ];
    const totals = { ret: 0, emp: 0, ent: 0, est: 0 };
    const hasTypedSlices = series.some(pt => (pt.ret || pt.emp || pt.ent || pt.est));
    const clipPaths = [];

    const gradDefs = hasTypedSlices ? sliceDefs.map(s => `
      <linearGradient id="${uid}-${s.cls}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${s.top}" />
        <stop offset="100%" stop-color="${s.bot}" />
      </linearGradient>
    `).join('') : '';

    const bars = series.map((pt, idx) => {
      const h = pt.value > 0 ? Math.max(10, Math.round((pt.value / maxVal) * plotH)) : 5;
      const colX = Math.round(padX + idx * step);
      const colW = Math.max(10, Math.round(step));
      const x = Math.round(padX + idx * step + (step - barW) / 2);
      const y = baseBottom - h;
      const centerX = x + barW / 2;
      const xPct = ((centerX / width) * 100).toFixed(2);
      const dayCls = pt.isToday ? 'chart-day-label is-today' : 'chart-day-label';
      const showDayLbl = series.length <= 14 || pt.isToday || idx === 0 || idx === series.length - 1 || idx % 4 === 0;
      const tip = pt.tooltip || `${pt.label}: ${pt.value}`;
      const haloPad = Math.min(10, Math.max(3, Math.round(step * 0.14)));

      sliceDefs.forEach(s => { totals[s.key] += Number(pt[s.key] || 0); });

      let barVisual = '';
      let calloutVisual = '';
      if (pt.value <= 0) {
        barVisual = ghostTracks
          ? `<rect class="chart-bar-tick" x="${x}" y="${baseBottom - 5}" width="${barW}" height="5" rx="2.5" />`
          : `<rect class="chart-bar-rect is-empty" style="--bar-idx:${idx}" x="${x}" y="${y}" width="${barW}" height="${h}" rx="3" />`;
        const pillW = 122;
        const pillX = Math.max(padX + 4, Math.min(width - padRight - pillW - 4, centerX - pillW / 2));
        const pillY = baseBottom - 46;
        calloutVisual = `
          <g class="chart-col-callouts" aria-hidden="true">
            <line class="chart-callout-dash" x1="${centerX}" y1="${baseBottom - 6}" x2="${centerX}" y2="${pillY + 18}" />
            <circle class="chart-callout-anchor" cx="${centerX}" cy="${baseBottom - 6}" r="2.2" />
            <g class="chart-callout-tag">
              <rect class="chart-callout-box" x="${pillX}" y="${pillY}" width="${pillW}" height="19" rx="5" />
              <text class="chart-callout-txt" x="${pillX + pillW / 2}" y="${pillY + 12.5}" text-anchor="middle">${escapeHtml(pt.isToday ? 'Hoje' : pt.label)} · Sem movs.</text>
            </g>
          </g>
        `;
      } else if (hasTypedSlices) {
        const clipId = `${uid}-${idx}`;
        clipPaths.push(`<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${barW}" height="${h}" rx="6" /></clipPath>`);
        let curBottom = baseBottom;
        const activeSlices = sliceDefs.filter(s => Number(pt[s.key] || 0) > 0);
        const segMeta = [];
        const segRects = activeSlices.map((s, sIdx) => {
          const val = Number(pt[s.key] || 0);
          const segH = sIdx === activeSlices.length - 1
            ? Math.max(2, curBottom - y)
            : Math.max(2, Math.round((val / pt.value) * h));
          const segY = curBottom - segH;
          curBottom = segY;
          segMeta.push({ ...s, val, segY, segH, segMidY: segY + segH / 2 });
          return `<rect class="chart-bar-seg ${s.cls}" style="fill:url(#${uid}-${s.cls})" x="${x}" y="${segY}" width="${barW}" height="${segH}" />`;
        }).join('');
        barVisual = `<g class="chart-bar-group" clip-path="url(#${clipId})">${segRects}</g>`;

        const dir = centerX > width * 0.54 ? -1 : 1;
        const lineStartX = dir > 0 ? x + barW + 3 : x - 3;
        const elbowX = lineStartX + dir * 16;
        const lineEndX = lineStartX + dir * 36;
        const topToBottom = [...segMeta].reverse();
        const gapY = 21;
        const totalCalloutH = (topToBottom.length - 1) * gapY;
        const startCalloutY = Math.max(padTop + 10, Math.min(baseBottom - 12 - totalCalloutH, y + 6));

        const calloutNodes = topToBottom.map((s, cIdx) => {
          const calloutY = startCalloutY + cIdx * gapY;
          const labelTxt = `${s.label}: ${s.val}`;
          const boxW = Math.max(88, Math.round(labelTxt.length * 5.8 + 26));
          const boxX = dir > 0 ? lineEndX + 4 : lineEndX - boxW - 4;
          const boxY = calloutY - 9.5;
          const pathD = `M ${lineStartX} ${s.segMidY.toFixed(1)} L ${elbowX} ${s.segMidY.toFixed(1)} L ${lineEndX} ${calloutY.toFixed(1)}`;
          return `
            <path class="chart-callout-dash" style="--c-idx:${cIdx}" d="${pathD}" stroke="${s.top}" />
            <circle class="chart-callout-anchor" cx="${lineStartX}" cy="${s.segMidY.toFixed(1)}" r="2.3" fill="${s.top}" />
            <g class="chart-callout-tag" style="--c-idx:${cIdx}">
              <rect class="chart-callout-box" x="${boxX}" y="${boxY}" width="${boxW}" height="19" rx="5" />
              <rect x="${boxX + 7}" y="${boxY + 5.5}" width="7" height="7" rx="2" fill="${s.top}" />
              <text class="chart-callout-txt" x="${boxX + 18}" y="${boxY + 12.8}">${escapeHtml(labelTxt)}</text>
            </g>
          `;
        }).join('');

        calloutVisual = `<g class="chart-col-callouts" aria-hidden="true">${calloutNodes}</g>`;
      } else {
        const tone = pt.isToday || idx === series.length - 1 ? 'is-today' : 'is-active';
        barVisual = `<rect class="chart-bar-rect ${tone}" style="--bar-idx:${idx}" x="${x}" y="${y}" width="${barW}" height="${h}" rx="6" />`;
      }

      return `
        <g class="chart-col${pt.isToday ? ' is-today' : ''}${pt.value > 0 ? ' has-value' : ''}" data-day-key="${escapeHtml(pt.key || pt.label)}" data-day-label="${escapeHtml(pt.isToday ? `${pt.label} (Hoje)` : pt.label)}" data-day-tip="${escapeHtml(tip)}" data-day-val="${pt.value}" data-day-ret="${Number(pt.ret || 0)}" data-day-emp="${Number(pt.emp || 0)}" data-day-ent="${Number(pt.ent || 0)}" data-day-est="${Number(pt.est || 0)}" data-day-xpct="${xPct}" tabindex="0">
          <rect class="chart-hit-zone" x="${colX}" y="${padTop - 10}" width="${colW}" height="${plotH + 34}" fill="transparent" />
          <rect class="chart-col-halo" x="${x - haloPad}" y="${padTop - 4}" width="${barW + haloPad * 2}" height="${plotH + 6}" rx="10" />
          ${barVisual}
          ${pt.value > 0 && series.length <= 16 ? `<text class="chart-val-label" x="${centerX}" y="${y - 6}" text-anchor="middle">${pt.value}</text>` : ''}
          ${showDayLbl ? `<text class="${dayCls}" x="${centerX}" y="${height - 8}" text-anchor="middle">${pt.isToday ? 'Hoje' : escapeHtml(pt.label)}</text>` : ''}
          ${calloutVisual}
        </g>
      `;
    }).join('');

    const legendHtml = hideLegend ? '' : (hasTypedSlices ? `
      <div class="chart-meta-bar">
        <div class="chart-type-legend" aria-label="Composição das movimentações no período">
          ${sliceDefs.map(s => `
            <span class="chart-legend-item${totals[s.key] === 0 ? ' is-zero' : ''}">
              <span class="chart-legend-dot ${s.cls}" aria-hidden="true"></span>
              <span>${escapeHtml(s.label)}</span>
              <b>${totals[s.key]}</b>
            </span>
          `).join('')}
        </div>
        <span class="chart-hover-readout" aria-live="polite"></span>
      </div>
    ` : '');

    return `
      <div class="chart-svg-wrap">
        <div class="chart-floating-tooltip" role="status" aria-live="polite"></div>
        <svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Movimentações por dia">
          ${clipPaths.length || gradDefs ? `<defs>${gradDefs}${clipPaths.join('')}</defs>` : ''}
          <line class="chart-grid-line" x1="${padX}" y1="${topY}" x2="${width - padRight}" y2="${topY}" stroke-width="1" />
          <line class="chart-grid-line" x1="${padX}" y1="${midY}" x2="${width - padRight}" y2="${midY}" stroke-width="1" />
          <text class="chart-scale-lbl" x="2" y="${topY + 3}">${maxVal}</text>
          ${midVal < maxVal ? `<text class="chart-scale-lbl" x="2" y="${midY + 3}">${midVal}</text>` : ''}
          <line class="chart-axis-line" x1="${padX}" y1="${baseBottom}" x2="${width - padRight}" y2="${baseBottom}" stroke-width="1" />
          ${bars}
        </svg>
        ${legendHtml}
      </div>
    `;
  }

  function renderOperationDonutSvg(segments, totalCount, emptyText = 'Sem operações registradas.', { compact = false } = {}) {
    const valid = (segments || []).filter(s => Number(s.value) > 0);
    const total = Number(totalCount || valid.reduce((acc, s) => acc + Number(s.value || 0), 0));
    if (!total || !valid.length) {
      return renderEmptyState(emptyText, 'As proporções aparecem aqui quando houver registros.', { compact });
    }

    const r = 42;
    const c = 2 * Math.PI * r;
    const gapAllowance = valid.length > 1 ? 17 : 0;
    let offset = 0;

    const indexed = (segments || []).map((seg, idx) => ({ seg, idx }));
    const arcs = indexed.filter(({ seg }) => Number(seg.value) > 0).map(({ seg, idx }) => {
      const val = Number(seg.value);
      const frac = val / total;
      const rawLen = frac * c;
      const drawLen = valid.length > 1 ? Math.max(2, rawLen - gapAllowance) : rawLen;
      const inset = valid.length > 1 ? (rawLen - drawLen) / 2 : 0;
      const dashArray = `${drawLen.toFixed(2)} ${(c - drawLen).toFixed(2)}`;
      const dashOffset = (-(offset + inset)).toFixed(2);
      offset += rawLen;
      const pct = Math.round(frac * 100);
      return `<circle class="donut-seg ${escapeHtml(seg.toneCls || 'tone-sai')}" data-seg-idx="${idx}" data-seg-label="${escapeHtml(seg.label)}" data-seg-val="${val}" data-seg-pct="${pct}" tabindex="0" cx="60" cy="60" r="${r}" stroke-dasharray="${dashArray}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 60 60)"><title>${escapeHtml(seg.label)}: ${val} (${pct}%)</title></circle>`;
    }).join('');

    const legend = indexed.map(({ seg, idx }) => {
      const val = Number(seg.value || 0);
      const pct = total ? Math.round((val / total) * 100) : 0;
      const valueText = compact ? String(val) : `${val} (${pct}%)`;
      return `
        <div class="donut-legend-row is-interactive" data-seg-idx="${idx}" data-seg-label="${escapeHtml(seg.label)}" data-seg-val="${val}" data-seg-pct="${pct}" tabindex="0" title="${escapeHtml(seg.label)}: ${val} (${pct}%)">
          <span class="donut-legend-name">
            <span class="donut-swatch ${escapeHtml(seg.toneCls || 'tone-sai')}" aria-hidden="true"></span>
            <span>${escapeHtml(seg.label)}</span>
          </span>
          <b>${valueText}</b>
        </div>
      `;
    }).join('');

    return `
      <div class="donut-wrap${compact ? ' is-compact' : ''}">
        <svg class="donut-svg" viewBox="0 0 120 120" role="img" aria-label="Distribuição das operações">
          <circle class="donut-track" cx="60" cy="60" r="${r}" />
          ${arcs}
          <text class="donut-center-num" data-default-num="${total}" x="60" y="59" text-anchor="middle">${total}</text>
          <text class="donut-center-lbl" data-default-lbl="operações" x="60" y="72" text-anchor="middle">operações</text>
        </svg>
        <div class="donut-legend">${legend}</div>
      </div>
    `;
  }

  function attachStockPicker({ inputId, onSelect } = {}) {
    const input = document.getElementById(inputId);
    if (!input || !input.parentElement) return () => {};
    input.removeAttribute('list');
    input.setAttribute('autocomplete', 'off');
    input.parentElement.classList.add('stock-picker-anchor');

    const pop = document.createElement('div');
    pop.className = 'stock-picker-popover no-print';
    pop.hidden = true;
    pop.setAttribute('role', 'listbox');
    input.parentElement.appendChild(pop);

    let activeIdx = 0;
    let matches = [];

    const close = () => {
      pop.hidden = true;
      pop.innerHTML = '';
      matches = [];
      activeIdx = 0;
    };

    const scoreItem = (item, q) => {
      const code = AlmoxCore.norm(item.code || '');
      const name = AlmoxCore.norm(item.name || '');
      const cat = AlmoxCore.norm(item.category || '');
      if (!q) return 10;
      if (code && code === q) return 100;
      if (code && code.startsWith(q)) return 85;
      if (name.startsWith(q)) return 70;
      if (name.includes(q)) return 50;
      if (code && code.includes(q)) return 45;
      if (cat.includes(q)) return 25;
      return 0;
    };

    const selectItem = item => {
      if (!item) return;
      input.value = item.name;
      close();
      if (typeof onSelect === 'function') onSelect(item);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    };

    const renderList = () => {
      const items = (typeof db !== 'undefined' && Array.isArray(db.stockItems) ? db.stockItems : [])
        .filter(x => x && x.active !== false && x.name);
      const q = AlmoxCore.norm(input.value);
      matches = items
        .map(item => ({ item, score: scoreItem(item, q) }))
        .filter(entry => entry.score > 0)
        .sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name, 'pt-BR'))
        .slice(0, 12)
        .map(entry => entry.item);

      if (!matches.length) {
        close();
        return;
      }
      if (activeIdx >= matches.length) activeIdx = 0;

      pop.innerHTML = matches.map((item, idx) => {
        const sit = AlmoxCore.getStockSituation(item);
        const isActive = idx === activeIdx;
        return `
          <button type="button" class="stock-picker-option${isActive ? ' is-active' : ''}" data-picker-idx="${idx}" role="option" aria-selected="${isActive}">
            <span class="stock-picker-main">
              <span class="stock-picker-title">
                ${item.code ? `<span class="stock-picker-code">#${escapeHtml(item.code)}</span>` : ''}
                <span>${escapeHtml(item.name)}</span>
              </span>
              ${item.category ? `<div class="stock-picker-cat">${escapeHtml(item.category)}</div>` : ''}
            </span>
            <span class="tag ${sit.tagCls}">${AlmoxCore.fmt(item.quantity)} ${escapeHtml(item.unit)}</span>
          </button>
        `;
      }).join('');
      pop.hidden = false;
    };

    input.addEventListener('focus', () => {
      activeIdx = 0;
      renderList();
    });
    input.addEventListener('input', () => {
      activeIdx = 0;
      renderList();
    });
    input.addEventListener('keydown', event => {
      if (pop.hidden || !matches.length) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        activeIdx = (activeIdx + 1) % matches.length;
        renderList();
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        activeIdx = (activeIdx - 1 + matches.length) % matches.length;
        renderList();
      } else if (event.key === 'Enter' && matches[activeIdx]) {
        const exact = AlmoxCore.norm(input.value) === AlmoxCore.norm(matches[activeIdx].name);
        if (!exact) {
          event.preventDefault();
          selectItem(matches[activeIdx]);
        } else {
          close();
        }
      } else if (event.key === 'Escape') {
        close();
      }
    });
    pop.addEventListener('mousedown', event => {
      const optBtn = event.target.closest?.('[data-picker-idx]');
      if (!optBtn) return;
      event.preventDefault();
      const idx = Number(optBtn.dataset.pickerIdx);
      if (matches[idx]) selectItem(matches[idx]);
    });
    input.addEventListener('blur', () => {
      setTimeout(close, 140);
    });

    return close;
  }

  return {
    openDrawer,
    closeDrawer,
    openRowMenu,
    closeRowMenu,
    animateMetricValue,
    computeAdaptivePageSize,
    renderEmptyState,
    renderActivityTimeline,
    renderTemporalSvgChart,
    renderOperationDonutSvg,
    attachStockPicker,
  };
})();
