const CursorEngine = (() => {
  let rafId = 0;
  let lastX = 0;
  let lastY = 0;
  let activeCard = null;
  let activeMagnetic = null;

  function canUsePointerEffects() {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    const fineHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    return fineHover && !reduced;
  }

  function clearActiveCard() {
    if (activeCard) {
      activeCard.style.removeProperty('--card-active');
      activeCard = null;
    }
  }

  function clearActiveMagnetic() {
    if (activeMagnetic) {
      activeMagnetic.style.setProperty('--mag-x', '0px');
      activeMagnetic.style.setProperty('--mag-y', '0px');
      activeMagnetic = null;
    }
  }

  function flushPointerFrame(target) {
    rafId = 0;
    const root = document.documentElement;
    root.style.setProperty('--mouse-x', `${Math.round(lastX)}px`);
    root.style.setProperty('--mouse-y', `${Math.round(lastY)}px`);

    const card = target?.closest?.('.spotlight-card');
    if (card !== activeCard) clearActiveCard();
    if (card) {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--card-x', `${Math.round(lastX - rect.left)}px`);
      card.style.setProperty('--card-y', `${Math.round(lastY - rect.top)}px`);
      card.style.setProperty('--card-active', '1');
      activeCard = card;
    }

    const magBtn = target?.closest?.('.magnetic-btn:not(:disabled)');
    if (magBtn !== activeMagnetic) clearActiveMagnetic();
    if (magBtn) {
      const rect = magBtn.getBoundingClientRect();
      const dx = ((lastX - (rect.left + rect.width / 2)) / Math.max(1, rect.width / 2)) * 2;
      const dy = ((lastY - (rect.top + rect.height / 2)) / Math.max(1, rect.height / 2)) * 1.5;
      magBtn.style.setProperty('--mag-x', `${dx.toFixed(2)}px`);
      magBtn.style.setProperty('--mag-y', `${dy.toFixed(2)}px`);
      activeMagnetic = magBtn;
    }
  }

  function init() {
    if (!canUsePointerEffects()) return;
    let latestTarget = null;
    document.addEventListener('pointermove', event => {
      if (event.pointerType && event.pointerType !== 'mouse') return;
      lastX = event.clientX;
      lastY = event.clientY;
      latestTarget = event.target;
      if (!rafId) {
        rafId = window.requestAnimationFrame(() => flushPointerFrame(latestTarget));
      }
    }, { passive: true });

    document.addEventListener('pointerleave', () => {
      clearActiveCard();
      clearActiveMagnetic();
    });
  }

  return { init };
})();

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => CursorEngine.init(), { once: true });
  } else {
    CursorEngine.init();
  }
}
