function activateTab(tabId) {
  if (typeof AuthService !== 'undefined' && !AuthService.isAuthenticated()) {
    if (typeof LoginGate !== 'undefined') LoginGate.applyAuthPresentation();
    return;
  }
  const target = document.getElementById(tabId);
  if (!target || !target.matches('main > section.panel')) return;
  const wasHidden = target.classList.contains('hidden');
  let activeTitle = '';
  document.querySelectorAll('.tab[data-tab]').forEach(t => {
    const isActive = t.dataset.tab === tabId || t.dataset.tabAlias === tabId;
    t.classList.toggle('active', isActive);
    t.setAttribute('aria-pressed', String(isActive));
    if (isActive && t.dataset.title) activeTitle = t.dataset.title;
  });
  setSidebarUserPopoverOpen(false);
  const trailEl = document.getElementById('contextTrailTitle');
  if (trailEl && activeTitle) trailEl.textContent = activeTitle;

  document.querySelectorAll('.bottom-nav-btn[data-tab]').forEach(btn => {
    const isLoan = btn.dataset.tab === 'loan_in' && (tabId === 'loan_out' || tabId === 'loan_in');
    btn.classList.toggle('active', btn.dataset.tab === tabId || isLoan);
  });
  document.querySelectorAll('main > section.panel').forEach(sec => {
    sec.classList.toggle('hidden', sec.id !== tabId);
    if (sec !== target) sec.classList.remove('panel-enter');
  });
  if (wasHidden) {
    target.classList.add('panel-enter');
  }
  window.requestAnimationFrame(updateSidebarIndicator);
  if (typeof closeDrawer === 'function') closeDrawer();
  if (typeof closeRowMenu === 'function') closeRowMenu();

  if (tabId === 'overview' && typeof renderOverview === 'function') renderOverview();
  if (tabId === 'history') renderHistory();
  if (tabId === 'loan_out') renderLoansOut();
  if (tabId === 'loan_in') renderLoansInTab();
  if (tabId === 'reports') renderReports();
  if (tabId === 'users') renderUsersAndAudit();
  if (tabId === 'stock') renderStock();
  if (tabId === 'handover') renderHandover();
  syncBeforeAction();
}

document.querySelector('main').addEventListener('animationend', event => {
  if (event.animationName === 'hop-panel-enter') event.target.classList.remove('panel-enter');
});

const navigationToggle = document.getElementById('navigationToggle');
const appSidebar = document.getElementById('appSidebar');
const sidebarBackdrop = document.getElementById('sidebarBackdrop');
const sidebarCollapseBtn = document.getElementById('sidebarCollapseBtn');
const sidebarNav = document.getElementById('sidebarNav');
const sidebarNavIndicator = document.getElementById('sidebarNavIndicator');

function updateSidebarIndicator() {
  if (!sidebarNav || !sidebarNavIndicator) return;
  const activeTabBtn = sidebarNav.querySelector('.tab.active');
  if (!activeTabBtn) {
    sidebarNavIndicator.classList.remove('is-visible');
    return;
  }
  const isCollapsed = document.body?.dataset?.sidebar === 'recolhido';
  const parentGroup = activeTabBtn.closest('.nav-group');
  let targetEl = activeTabBtn;
  if (parentGroup && (isCollapsed || !parentGroup.open)) {
    targetEl = parentGroup.querySelector('.nav-group-title') || activeTabBtn;
  }
  const navRect = sidebarNav.getBoundingClientRect();
  const targetRect = targetEl.getBoundingClientRect();
  if (!targetRect.height || !navRect.width) {
    sidebarNavIndicator.classList.remove('is-visible');
    return;
  }
  const y = Math.round(targetRect.top - navRect.top);
  const h = Math.round(targetRect.height);
  sidebarNavIndicator.style.transform = `translate3d(0, ${y}px, 0)`;
  sidebarNavIndicator.style.height = `${h}px`;
  sidebarNavIndicator.classList.add('is-visible');
}

function applySidebarCollapsed(collapsed) {
  if (!document.body) return;
  if (collapsed) {
    document.body.dataset.sidebar = 'recolhido';
    appSidebar?.querySelectorAll('.nav-group').forEach(g => { g.open = true; });
  } else {
    delete document.body.dataset.sidebar;
  }
  if (sidebarCollapseBtn) sidebarCollapseBtn.setAttribute('aria-pressed', String(collapsed));
  try {
    localStorage.setItem('almox_sidebar_state', collapsed ? 'recolhido' : 'expandido');
  } catch {}
  window.requestAnimationFrame(updateSidebarIndicator);
}

appSidebar?.querySelectorAll('.nav-group').forEach(group => {
  group.addEventListener('toggle', () => {
    window.requestAnimationFrame(updateSidebarIndicator);
  });
});

const sidebarUserPopover = document.getElementById('sidebarUserPopover');
const sidebarUserTriggerBtn = document.getElementById('sidebarUserTriggerBtn');

function setSidebarUserPopoverOpen(open) {
  if (!sidebarUserPopover || !sidebarUserTriggerBtn) return;
  const next = Boolean(open);
  sidebarUserPopover.hidden = !next;
  sidebarUserTriggerBtn.setAttribute('aria-expanded', String(next));
}

appSidebar?.addEventListener('transitionend', event => {
  if (event.propertyName === 'width') updateSidebarIndicator();
});

sidebarUserTriggerBtn?.addEventListener('click', event => {
  event.stopPropagation();
  const isOpen = sidebarUserPopover && !sidebarUserPopover.hidden;
  setSidebarUserPopoverOpen(!isOpen);
});

document.addEventListener('click', event => {
  if (!sidebarUserPopover || sidebarUserPopover.hidden) return;
  if (!event.target.closest?.('#sidebarFoot')) {
    setSidebarUserPopoverOpen(false);
  }
});

['switchPinBtn', 'logoutBtn', 'headerBackupSyncBtn'].forEach(id => {
  document.getElementById(id)?.addEventListener('click', () => setSidebarUserPopoverOpen(false));
});

document.getElementById('activeOperator')?.addEventListener('change', () => {
  setSidebarUserPopoverOpen(false);
});

try {
  if (localStorage.getItem('almox_sidebar_state') === 'recolhido') {
    applySidebarCollapsed(true);
  }
} catch {}

sidebarCollapseBtn?.addEventListener('click', () => {
  const isCollapsed = document.body?.dataset?.sidebar === 'recolhido';
  applySidebarCollapsed(!isCollapsed);
});

function openSidebar() {
  if (!appSidebar) return;
  appSidebar.classList.add('is-open');
  if (sidebarBackdrop) sidebarBackdrop.classList.add('is-open');
  if (navigationToggle) navigationToggle.setAttribute('aria-expanded', 'true');
}

function closeSidebar() {
  if (!appSidebar) return;
  appSidebar.classList.remove('is-open');
  if (sidebarBackdrop) sidebarBackdrop.classList.remove('is-open');
  if (navigationToggle) navigationToggle.setAttribute('aria-expanded', 'false');
}

if (navigationToggle) {
  navigationToggle.addEventListener('click', () => {
    if (appSidebar?.classList.contains('is-open')) closeSidebar();
    else openSidebar();
  });
}

document.getElementById('navigationClose')?.addEventListener('click', closeSidebar);
sidebarBackdrop?.addEventListener('click', closeSidebar);
window.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  if (sidebarUserPopover && !sidebarUserPopover.hidden) setSidebarUserPopoverOpen(false);
  if (appSidebar?.classList.contains('is-open')) closeSidebar();
});

appSidebar?.addEventListener('click', event => {
  const button = event.target.closest('.tab[data-tab]');
  if (!button) return;
  activateTab(button.dataset.tab);
  closeSidebar();
  if (document.body?.dataset?.sidebar === 'recolhido') button.blur?.();
  window.scrollTo(0, 0);
});

document.querySelector('.bottom-nav')?.addEventListener('click', event => {
  const button = event.target.closest('.bottom-nav-btn[data-tab]');
  if (!button) return;
  activateTab(button.dataset.tab);
  closeSidebar();
  window.scrollTo(0, 0);
});

document.querySelector('main')?.addEventListener('click', event => {
  const loanJump = event.target.closest?.('[data-loan-jump]');
  if (loanJump) {
    const [panelId, subtab] = String(loanJump.dataset.loanJump || '').split(':');
    if (panelId) {
      activateTab(panelId);
      if (subtab) {
        document.querySelector(`#${panelId} .hub-tab-btn[data-subtab="${subtab}"]`)?.click();
      }
    }
    return;
  }
  const quickBtn = event.target.closest?.('[data-quick-tab]');
  if (!quickBtn) return;
  if (quickBtn.disabled || quickBtn.getAttribute('aria-disabled') === 'true') return;
  if (!canAccessPermission(quickBtn.dataset.requiredPermission)) return;
  activateTab(quickBtn.dataset.quickTab);
});

function applyThemeMode(mode) {
  const dark = mode === 'dark';
  if (document.documentElement) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }
  const btn = document.getElementById('themeToggleBtn');
  if (btn) {
    btn.setAttribute('aria-pressed', String(dark));
    btn.title = dark ? 'Alternar para modo claro' : 'Ativar modo Plantão Noturno (escuro)';
    const sunIco = btn.querySelector('.theme-ico-sun');
    const moonIco = btn.querySelector('.theme-ico-moon');
    if (sunIco) sunIco.hidden = !dark;
    if (moonIco) moonIco.hidden = dark;
  }
  try {
    localStorage.setItem('almox_theme', dark ? 'dark' : 'light');
  } catch {}
}

try {
  applyThemeMode(localStorage.getItem('almox_theme') === 'dark' ? 'dark' : 'light');
} catch {
  applyThemeMode('light');
}

document.getElementById('themeToggleBtn')?.addEventListener('click', () => {
  const isDark = document.documentElement?.dataset?.theme === 'dark';
  applyThemeMode(isDark ? 'light' : 'dark');
});

function openFilteredTab(tab, filter, search, value, additionalFilter, extraFilters = []) {
  if (filter && document.getElementById(filter)) document.getElementById(filter).value = value;
  if (search && document.getElementById(search)) document.getElementById(search).value = '';
  if (additionalFilter && document.getElementById(additionalFilter)) document.getElementById(additionalFilter).value = '';
  extraFilters.forEach(([id, val]) => {
    const el = document.getElementById(id);
    if (el) el.value = val;
  });
  activateTab(tab);
  document.getElementById(search)?.focus?.();
}

const recordActions = {
  'show-pending-withdrawals': () => openFilteredTab('history', 'filterStatus', 'search', 'pending', 'filterSector', [['filterType', 'withdrawal']]),
  'ov-go-withdrawals': () => openFilteredTab('history', 'filterType', 'search', 'withdrawal', 'filterSector', [['filterStatus', '']]),
  'ov-go-stock-alerts': () => {
    activateTab('stock');
    if (typeof stockIntegration?.openSubTab === 'function') stockIntegration.openSubTab('alerts');
  },
  'ov-go-handover-history': () => {
    activateTab('handover');
    if (typeof renderHandover?.openHistoryTab === 'function') renderHandover.openHistoryTab();
  },
  'ov-go-backups': () => {
    activateTab('users');
    document.querySelector('#users [data-subtab="backups"]')?.click();
  },
  'restore-withdrawal-draft': () => typeof restoreWithdrawalDraft === 'function' && restoreWithdrawalDraft(),
  'discard-withdrawal-draft': () => typeof discardWithdrawalDraft === 'function' && discardWithdrawalDraft(),
  'restore-loan-draft': () => typeof restoreLoanDraft === 'function' && restoreLoanDraft(),
  'discard-loan-draft': () => typeof discardLoanDraft === 'function' && discardLoanDraft(),
  'show-open-loans': () => {
    activateTab('loan_out');
    document.querySelector('#loan_out .hub-tab-btn[data-subtab="track_loan_out"]')?.click();
    const stEl = document.getElementById('loanFilterStatus');
    const secEl = document.getElementById('loanFilterSector');
    const qEl = document.getElementById('loanSearch');
    if (stEl) stEl.value = 'open';
    if (secEl) secEl.value = '';
    if (qEl) qEl.value = '';
    if (typeof renderLoansOut === 'function') renderLoansOut();
  },
  'remove-withdrawal-item': value => removeWithdrawalItem(Number(value)),
  'remove-loan-out-item': value => removeLoanOutItem(Number(value)),
  'remove-loan-in-item': value => removeLoanInItem(Number(value)),
  'toggle-withdrawal-status': toggleWithdrawalStatus,
  'set-erp-req': setErpReq,
  'edit-withdrawal': editWithdrawal,
  'print-withdrawal': id => printRecordVoucher(id, 'withdrawal'),
  'delete-withdrawal': deleteWithdrawal,
  'open-loan-return': openLoanReturnModal,
  'settle-loan-out': settleLoanOut,
  'edit-loan-out': editLoanOut,
  'delete-loan-out': deleteLoanOut,
  'select-loan-reference': selectLoanReference,
  'pull-loan-items': pullLoanItemsToEntry,
  'print-loan-out': id => printRecordVoucher(id, 'loan_out'),
  'print-loan-in': id => printRecordVoucher(id, 'loan_in'),
  'delete-loan-in': deleteLoanIn,
  'fill-handover-alerts': () => { if (typeof window.fillHandoverAlerts === 'function') window.fillHandoverAlerts(); },
  'select-operator': selectOperatorFromList,
  'toggle-user-active': value => toggleUserActive(Number(value))
};

const ACTION_PERMISSIONS = Object.freeze({
  'ov-go-backups': 'backup:import'
});

function canAccessPermission(perm) {
  if (!perm) return true;
  if (typeof AuthService !== 'undefined' && typeof AuthService.hasPermission === 'function') {
    const session = typeof AuthService.getSession === 'function' ? AuthService.getSession() : null;
    const op = (db.users || []).find(u => u && u.name === (session?.operatorName || db.activeOperator));
    const role = session?.role || op?.role || 'Almoxarife';
    return AuthService.hasPermission(role, perm);
  }
  return true;
}

window.dispatchRecordAction = (action, value, requiredPerm = '') => {
  if (!action || !Object.hasOwn(recordActions, action)) return;
  const effectivePerm = requiredPerm || ACTION_PERMISSIONS[action] || '';
  if (!canAccessPermission(effectivePerm)) {
    if (typeof showGlobalStatus === 'function') {
      showGlobalStatus('Ação restrita ao perfil autorizado (RBAC).', 'err');
    }
    return;
  }
  recordActions[action](value);
};

document.querySelector('main').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
  if (!Object.hasOwn(recordActions, button.dataset.action)) return;
  const reqPerm = button.dataset.requiredPermission || ACTION_PERMISSIONS[button.dataset.action] || '';
  if (!canAccessPermission(reqPerm)) {
    if (typeof showGlobalStatus === 'function') {
      showGlobalStatus('Ação restrita ao perfil autorizado (RBAC).', 'err');
    }
    return;
  }
  recordActions[button.dataset.action](button.dataset.value);
});

document.getElementById('detailDrawerFoot')?.addEventListener('click', event => {
  const button = event.target.closest('button[data-drawer-action]');
  if (!button || button.disabled || button.getAttribute('aria-disabled') === 'true') return;
  if (!Object.hasOwn(recordActions, button.dataset.drawerAction)) return;
  const reqPerm = button.dataset.requiredPermission || ACTION_PERMISSIONS[button.dataset.drawerAction] || '';
  if (!canAccessPermission(reqPerm)) return;
  recordActions[button.dataset.drawerAction](button.dataset.value);
});

if (typeof window.addEventListener === 'function') {
  window.addEventListener('resize', debounce(() => {
    updateSidebarIndicator();
    const active = document.querySelector('main > section.panel:not(.hidden)')?.id;
    if (active === 'history') renderHistory();
    if (active === 'loan_out') renderLoansOut();
    if (active === 'loan_in') renderLoansInTab();
    if (active === 'stock') renderStock();
    if (active === 'users') renderUsersAndAudit();
    if (active === 'handover' && typeof renderHandover === 'function') renderHandover();
  }, 180));

  window.addEventListener('beforeunload', event => {
    if (typeof DraftStore === 'undefined') return;
    const hasDraft = DraftStore.load('withdrawal') || DraftStore.load('loan_out') || DraftStore.load('handover');
    if (hasDraft) {
      event.preventDefault();
      event.returnValue = '';
    }
  });
}

// Inicialização com proteção de Login Gate antes de acessar a plataforma
function refreshAuthenticatedWorkspace() {
  renderOperatorHeader();
  refreshCatalogs();
  renderWithdrawalItems();
  renderLoanOutItems();
  renderLoanInItems();
  updateBadgesAndAlerts();
  renderHistory();
  renderLoansOut();
  renderLoansInTab();
  renderReports();
  renderUsersAndAudit();
  renderStock();
  renderHandover();
  if (typeof renderOverview === 'function') renderOverview();
  if (typeof renderRetentionHistory === 'function') renderRetentionHistory();
  window.requestAnimationFrame(updateSidebarIndicator);
}

window.onPlatformAuthenticated = () => {
  refreshAuthenticatedWorkspace();
  if (typeof window.startFolderSyncFlowAfterLogin === 'function') {
    window.startFolderSyncFlowAfterLogin();
  }
};

if (typeof LoginGate !== 'undefined') {
  LoginGate.init();
  const alreadyAuthed = LoginGate.applyAuthPresentation();
  if (alreadyAuthed) refreshAuthenticatedWorkspace();
} else {
  refreshAuthenticatedWorkspace();
}

if (typeof StorageReadyPromise !== 'undefined') {
  StorageReadyPromise.then(() => {
    if (typeof LoginGate !== 'undefined') {
      if (!AuthService.isAuthenticated()) LoginGate.populateLoginOperators();
      else refreshAuthenticatedWorkspace();
    }
  }).catch(() => {});
}
