const {
  showMsg,
  clearMsg,
  showToast,
  escapeHtml,
  refreshCatalogs,
  parseBrOrIsoDate,
  debounce,
  createListPager,
  matchesDatePeriod,
  initWizard,
  initSubTabs,
  formatShortProtocol,
} = (() => {
  let toastTimer = null;

  function showToast(message, tone = 'ok', duration = 3200) {
    const el = document.getElementById('appToast');
    if (!el || !message) return;
    el.textContent = message;
    el.className = `app-toast is-visible${tone === 'warn' ? ' is-warn' : ''}`;
    el.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
      el.classList.remove('is-visible');
    }, duration);
  }

  function showMsg(el, text, type = 'ok') {
    if (!el) return;
    el.textContent = text;
    el.className = `status-msg ${type}`;
  }

  function clearMsg(el) {
    if (!el) return;
    el.textContent = '';
    el.className = 'status-msg';
  }

  function formatShortProtocol(protocol) {
    const raw = String(protocol || '').trim();
    if (!raw) return '';
    return raw.replace(/^([A-Za-z]+)-0*(\d+)$/, (_, prefix, digits) => `${prefix.toUpperCase()}-${digits.padStart(2, '0')}`);
  }

  function parseBrOrIsoDate(value) {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const str = String(value || '').trim();
    if (!str) return 0;
    const br = /^(\d{2})\/(\d{2})\/(\d{4})(?:[,\s]+(\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(str);
    if (br) {
      const [, dd, mm, yyyy, hh = '0', mi = '0', ss = '0'] = br;
      return new Date(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss)).getTime() || 0;
    }
    const iso = Date.parse(str);
    return Number.isFinite(iso) ? iso : 0;
  }

  function matchesDatePeriod(ts, period) {
    if (!period) return true;
    if (!ts) return false;
    const now = new Date();
    if (period === 'today') {
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      return ts >= startOfDay;
    }
    if (period === '7d') return ts >= now.getTime() - 7 * 24 * 60 * 60 * 1000;
    if (period === '30d') return ts >= now.getTime() - 30 * 24 * 60 * 60 * 1000;
    return true;
  }

  function debounce(fn, delay = 220) {
    let timer = null;
    return (...args) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        fn(...args);
      }, delay);
    };
  }

  function createListPager(containerId, renderFn, pageSizeOrFn = 20) {
    const resolveBaseSize = () => typeof pageSizeOrFn === 'function' ? Number(pageSizeOrFn()) || 10 : Number(pageSizeOrFn) || 20;
    let extraSteps = 0;
    let showAll = false;
    let currentPage = 1;
    const container = document.getElementById(containerId);
    if (container) {
      container.addEventListener('click', event => {
        const moreBtn = event.target.closest?.('[data-pager-action="more"]');
        const allBtn = event.target.closest?.('[data-pager-action="all"]');
        const prevBtn = event.target.closest?.('[data-pager-action="prev"]');
        const nextBtn = event.target.closest?.('[data-pager-action="next"]');
        if (moreBtn) {
          extraSteps += resolveBaseSize();
          renderFn();
        } else if (allBtn) {
          showAll = true;
          renderFn();
        } else if (prevBtn) {
          currentPage = Math.max(1, currentPage - 1);
          renderFn();
        } else if (nextBtn) {
          currentPage += 1;
          renderFn();
        }
      });
    }
    return {
      reset() {
        extraSteps = 0;
        showAll = false;
        currentPage = 1;
      },
      slice(items) {
        const total = items.length;
        const base = resolveBaseSize();
        const limit = showAll ? Infinity : base + extraSteps;
        const visible = items.slice(0, limit);
        return { visible, shown: visible.length, total, hasMore: visible.length < total, pageSize: base };
      },
      slicePage(items) {
        const total = items.length;
        const size = Math.max(1, resolveBaseSize());
        const totalPages = Math.max(1, Math.ceil(total / size));
        currentPage = Math.min(Math.max(1, currentPage), totalPages);
        const start = (currentPage - 1) * size;
        const visible = items.slice(start, start + size);
        return { visible, shown: visible.length, start, total, currentPage, totalPages, pageSize: size };
      },
      footerHtml({ shown, total, hasMore, pageSize }, noun = 'registros') {
        const size = pageSize || resolveBaseSize();
        if (!total || (!hasMore && total <= size)) return '';
        const nextStep = Math.min(size, total - shown);
        return `
          <div class="list-pager no-print">
            <span class="muted">Exibindo <b>${shown}</b> de <b>${total}</b> ${escapeHtml(noun)}</span>
            ${hasMore ? `
              <div class="actions inline-actions">
                <button type="button" class="secondary sm" data-pager-action="more">Mostrar mais ${nextStep}</button>
                ${total - shown > size ? `<button type="button" class="quiet sm" data-pager-action="all">Mostrar todos (${total})</button>` : ''}
              </div>
            ` : ''}
          </div>
        `;
      },
      pageFooterHtml({ start, shown, total, currentPage: pg, totalPages }, noun = 'registros') {
        if (!total) return '';
        const from = start + 1;
        const to = start + shown;
        return `
          <div class="list-pager no-print">
            <span class="muted">Mostrando <b>${from}–${to}</b> de <b>${total}</b> ${escapeHtml(noun)} · Página ${pg} de ${totalPages}</span>
            ${totalPages > 1 ? `
              <div class="actions inline-actions">
                <button type="button" class="secondary sm" data-pager-action="prev" ${pg <= 1 ? 'disabled' : ''}>← Anterior</button>
                <button type="button" class="secondary sm" data-pager-action="next" ${pg >= totalPages ? 'disabled' : ''}>Próxima →</button>
              </div>
            ` : ''}
          </div>
        `;
      }
    };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function refreshCatalogs() {
    const people = new Set();
    const products = new Set();

    (db.stockItems || []).forEach(item => {
      if (item && item.active !== false && item.name) products.add(item.name);
    });

    [...db.withdrawals, ...db.loansOut].forEach(r => {
      if (r.requester) people.add(r.requester);
      if (r.receiver) people.add(r.receiver);
      if (r.storekeeper) people.add(r.storekeeper);
      (r.items || []).forEach(it => { if (it.product) products.add(it.product); });
    });
    db.loansIn.forEach(r => {
      if (r.origin) people.add(r.origin);
      if (r.receiver) people.add(r.receiver);
      (r.items || []).forEach(it => { if (it.product) products.add(it.product); });
    });
    (db.shiftHandovers || []).forEach(h => {
      if (h.outgoing) people.add(h.outgoing);
    });

    const companies = new Set();
    db.loansOut.forEach(l => {
      if (l.sector) companies.add(l.sector);
    });
    db.loansIn.forEach(e => {
      if (e.sector) companies.add(e.sector);
    });

    const peopleEl = document.getElementById('peopleCatalog');
    if (peopleEl) {
      peopleEl.innerHTML = [...people]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map(p => `<option value="${escapeHtml(p)}"></option>`).join('');
    }
    const compEl = document.getElementById('companyCatalog');
    if (compEl) {
      compEl.innerHTML = [...companies]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map(c => `<option value="${escapeHtml(c)}"></option>`).join('');
    }
    const prodEl = document.getElementById('productCatalog');
    if (prodEl) {
      const productOpts = [...products]
        .sort((a, b) => a.localeCompare(b, 'pt-BR'))
        .map(pr => `<option value="${escapeHtml(pr)}"></option>`);
      const codeOpts = (db.stockItems || [])
        .filter(item => item && item.active !== false && item.code && item.name)
        .map(item => `<option value="${escapeHtml(item.code)}" label="${escapeHtml(item.code)} · ${escapeHtml(item.name)}"></option>`);
      prodEl.innerHTML = [...productOpts, ...codeOpts].join('');
    }
  }

  function initWizard({ rootId, validateStep1, validateStep, getSummaryHtml, onStepChange }) {
    const root = document.getElementById(rootId);
    if (!root) return { goTo: () => true, reset: () => {}, updateSummary: () => {}, getStep: () => 1 };
    let currentStep = 1;
    const stages = [...root.querySelectorAll('.wizard-stage[data-step]')];
    const indicators = [...root.querySelectorAll('.wizard-step-btn[data-step]')];
    const summaryEls = [...root.querySelectorAll('.wizard-summary-text')];
    const maxStep = Math.max(1, ...stages.map(s => Number(s.dataset.step) || 1));

    function updateSummary() {
      if (typeof getSummaryHtml !== 'function') return;
      const html = getSummaryHtml(currentStep);
      summaryEls.forEach(el => { el.innerHTML = html; });
    }

    function runValidation(stepToLeave) {
      if (typeof validateStep === 'function') {
        return validateStep(stepToLeave) !== false;
      }
      if (stepToLeave === 1 && typeof validateStep1 === 'function') {
        return validateStep1() !== false;
      }
      return true;
    }

    function goTo(step, { skipValidation = false } = {}) {
      const target = Math.min(maxStep, Math.max(1, Number(step) || 1));
      if (!skipValidation && target > currentStep) {
        for (let s = currentStep; s < target; s += 1) {
          if (!runValidation(s)) return false;
        }
      }
      const direction = target >= currentStep ? 'next' : 'prev';
      currentStep = target;
      stages.forEach(st => {
        const match = Number(st.dataset.step) === target;
        st.classList.toggle('hidden', !match);
        st.classList.remove('wizard-anim-next', 'wizard-anim-prev');
        if (match) st.classList.add(direction === 'next' ? 'wizard-anim-next' : 'wizard-anim-prev');
      });
      indicators.forEach(btn => {
        const s = Number(btn.dataset.step);
        btn.classList.toggle('is-active', s === target);
        btn.classList.toggle('is-done', s < target);
        btn.setAttribute('aria-current', s === target ? 'step' : 'false');
      });
      updateSummary();
      if (typeof onStepChange === 'function') onStepChange(target, direction);
      return true;
    }

    root.addEventListener('click', event => {
      const nextBtn = event.target.closest?.('[data-wizard-next]');
      const prevBtn = event.target.closest?.('[data-wizard-prev]');
      const stepBtn = event.target.closest?.('.wizard-step-btn[data-step]');
      if (nextBtn) {
        const explicit = Number(nextBtn.dataset.wizardNext);
        goTo(explicit || currentStep + 1);
      } else if (prevBtn) {
        const explicit = Number(prevBtn.dataset.wizardPrev);
        goTo(explicit || currentStep - 1, { skipValidation: true });
      } else if (stepBtn) {
        const target = Number(stepBtn.dataset.step);
        goTo(target, { skipValidation: target < currentStep });
      }
    });

    goTo(1, { skipValidation: true });
    return {
      goTo,
      reset() { goTo(1, { skipValidation: true }); },
      updateSummary,
      getStep() { return currentStep; }
    };
  }

  function initSubTabs(panelId, { onChange } = {}) {
    const panel = document.getElementById(panelId);
    if (!panel) return { activate: () => {}, getActive: () => '' };
    const buttons = [...panel.querySelectorAll('.subtab-btn[data-subtab], .hub-tab-btn[data-subtab]')];
    const views = [...panel.querySelectorAll('.subtab-view[data-subtab-panel]')];
    let current = buttons[0]?.dataset.subtab || '';

    function activate(name) {
      current = name;
      buttons.forEach(btn => {
        const active = btn.dataset.subtab === name;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
      views.forEach(view => {
        const active = view.dataset.subtabPanel === name;
        view.classList.toggle('hidden', !active);
        if (active) {
          view.classList.remove('panel-enter');
          view.classList.add('panel-enter');
        }
      });
      if (typeof onChange === 'function') onChange(name);
    }

    panel.addEventListener('click', event => {
      const btn = event.target.closest?.('.subtab-btn[data-subtab], .hub-tab-btn[data-subtab]');
      if (btn) activate(btn.dataset.subtab);
    });

    if (buttons[0]) activate(buttons[0].dataset.subtab);
    return { activate, getActive: () => current };
  }

  return {
    showMsg,
    clearMsg,
    showToast,
    escapeHtml,
    refreshCatalogs,
    parseBrOrIsoDate,
    debounce,
    createListPager,
    matchesDatePeriod,
    initWizard,
    initSubTabs,
    formatShortProtocol,
  };
})();
