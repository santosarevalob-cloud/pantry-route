import { getDefaultRunId, getLocalDateString, getWorkdayDateString } from './dates.js';
import {
  applyQuickLogCommand,
  computeAlerts,
  computeBringList,
  formatLocationTitle,
  syncWorkdayRollover,
  undoQuickLogEntry,
} from './logic.js';
import {
  renderAlertsScreen,
  renderBringScreen,
  renderFloorDetailScreen,
  renderFloorsScreen,
  renderHomeScreen,
} from './screens-route.js';
import {
  renderContactsScreen,
  renderEditFloorScreen,
  renderManageFloorsScreen,
  renderManageItemsScreen,
  renderManageMachineTypesScreen,
  renderMoreScreen,
  renderNotesScreen,
  renderSettingsScreen,
} from './screens-manage.js';
import {
  loadAppState,
  loadRestoreSafetyCopy,
  requestPersistentStorage,
  saveAppState,
} from './storage.js';
import { confirmAction, escapeHtml, ICONS, showToast } from './ui-helpers.js';

let appState = null;
let safetyCopy = null;
let currentRoute = 'home';
let activeRun = getDefaultRunId(new Date());
let lastRenderedDateStr = getLocalDateString(new Date());
let lastRenderedWorkdayStr = getWorkdayDateString(new Date());
let swRegistration = null;
let quickDockFeedback = null; // { ok, text, logId?, locationId? }
let quickDockDraft = '';
let pendingOpenMilkItemId = null;
let pendingSlideDir = null;

function setActiveRun(runId) {
  if (runId !== 'morning' && runId !== 'finishing') return;
  activeRun = runId;
  renderApp();
}

const runtimeStatus = {
  swSupported: typeof navigator !== 'undefined' && 'serviceWorker' in navigator,
  swReady: false,
  persisted: false,
};

function navigate(route, options = {}) {
  if (route !== currentRoute) {
    quickDockFeedback = null;
  }
  pendingOpenMilkItemId = options.openMilkItemId || null;
  pendingSlideDir = options.slideDir === 'left' || options.slideDir === 'right' ? options.slideDir : null;
  currentRoute = route;
  if (window.location.hash !== `#${route}`) {
    window.location.hash = route;
  }
  renderApp();
  window.scrollTo(0, 0);
}

function parseRouteFromHash() {
  const hash = window.location.hash.replace(/^#/, '').trim();
  return hash || 'home';
}

async function commitState() {
  await saveAppState(appState);
  renderBottomNav(new Date());
}

async function replaceState(newData) {
  appState = await saveAppState(newData);
}

async function refreshSafetyCopy() {
  safetyCopy = await loadRestoreSafetyCopy();
}

function getTabForRoute(route) {
  if (route === 'home' || route === 'alerts') return 'home';
  if (route === 'floors' || route.startsWith('floor:')) return 'floors';
  if (route === 'bring') return 'bring';
  if (route === 'notes') return 'notes';
  if (
    route === 'more' ||
    route === 'contacts' ||
    route === 'settings' ||
    route.startsWith('settings-')
  ) {
    return 'more';
  }
  return '';
}

function renderHeader(screen) {
  const headerEl = document.getElementById('app-header');
  if (!headerEl) return;

  const isTopBrand = (currentRoute === 'home' || currentRoute === 'alerts') && !screen.backTo;
  const brandBadgeHtml = isTopBrand
    ? `<span class="brand-badge" aria-hidden="true">${ICONS.route}</span>`
    : '';

  const backBtnHtml = screen.backTo
    ? `<button type="button" class="btn-icon header-back-btn" id="header-back-btn" aria-label="Go back">${ICONS.back}</button>`
    : '';

  const subtitleHtml = screen.subtitle
    ? `<span class="header-subtitle">${escapeHtml(screen.subtitle)}</span>`
    : '';

  const actionHtml = screen.headerActionHtml || '';

  headerEl.innerHTML = `
    <div class="header-inner">
      <div class="header-left">
        ${backBtnHtml}
        ${brandBadgeHtml}
        <div style="min-width:0">
          <h1 class="header-title">${escapeHtml(screen.title)}</h1>
          ${subtitleHtml}
        </div>
      </div>
      <div class="header-actions">${actionHtml}</div>
    </div>
  `;

  const backBtn = headerEl.querySelector('#header-back-btn');
  if (backBtn && screen.backTo) {
    backBtn.addEventListener('click', () => navigate(screen.backTo));
  }
}

async function handleFloatingQuickLog(rawText) {
  const activeFloorId = currentRoute.startsWith('floor:')
    ? currentRoute.slice('floor:'.length)
    : null;

  const tryApply = async (forceLargeQty) => {
    const result = applyQuickLogCommand(appState, rawText, new Date(), {
      defaultLocationId: activeFloorId,
      forceLargeQty,
    });
    if (result.needsConfirm) {
      const confirmed = await confirmAction({
        title: 'Double-check number',
        message: `${result.confirmMessage} Tap Yes if correct, or Cancel to fix it.`,
        confirmLabel: 'Yes, save it',
        cancelLabel: 'Edit Note',
        dangerous: false,
      });
      if (!confirmed) return { handled: false };
      return tryApply(true);
    }
    return { handled: true, result };
  };

  const { handled, result } = await tryApply(false);
  if (!handled) return;

  if (result.ok) {
    quickDockDraft = '';
    quickDockFeedback = {
      ok: true,
      text: result.message,
      logId: result.entry?.id || null,
      locationId: result.entry?.locationId || null,
    };
    await commitState();
    renderApp();
  } else {
    quickDockFeedback = { ok: false, text: result.message };
    renderQuickLogDock();
  }
}

function renderQuickLogDock() {
  const dockEl = document.getElementById('quick-log-dock');
  if (!dockEl || !appState) return;

  const activeFloorId = currentRoute.startsWith('floor:')
    ? currentRoute.slice('floor:'.length)
    : null;
  const activeFloor = activeFloorId
    ? appState.locations.find((l) => l.id === activeFloorId) || null
    : null;

  const placeholder = activeFloor
    ? `Quick log for ${activeFloor.name}…`
    : 'e.g. 14 needs half, or note buy tape';

  const alreadyOnTarget =
    quickDockFeedback?.locationId && activeFloorId === quickDockFeedback.locationId;

  const feedbackHtml = quickDockFeedback
    ? `
      <div class="quick-dock-reply ${quickDockFeedback.ok ? 'is-ok' : 'is-err'}" data-testid="quick-dock-reply">
        <span class="quick-dock-reply-text">${escapeHtml(quickDockFeedback.text)}</span>
        <div class="quick-dock-reply-actions">
          ${
            quickDockFeedback.locationId && !alreadyOnTarget
              ? `<button type="button" class="dock-chip-btn" id="dock-open-floor">Floor ›</button>`
              : ''
          }
          ${
            quickDockFeedback.ok && quickDockFeedback.logId
              ? `<button type="button" class="dock-chip-btn" id="dock-undo-btn">Undo</button>`
              : ''
          }
          <button type="button" class="dock-dismiss-btn" id="dock-dismiss-btn" aria-label="Dismiss message">×</button>
        </div>
      </div>
    `
    : '';

  const prevFocused = document.activeElement?.id === 'quick-dock-input';
  dockEl.innerHTML = `
    <div class="quick-dock-inner">
      ${feedbackHtml}
      <form id="quick-dock-form" class="quick-dock-form" data-testid="quick-log-dock">
        <input
          type="text"
          id="quick-dock-input"
          class="quick-dock-input"
          value="${escapeHtml(quickDockDraft)}"
          placeholder="${escapeHtml(placeholder)}"
          aria-label="${escapeHtml(activeFloor ? `Quick log for ${formatLocationTitle(activeFloor)}` : 'Quick log')}"
          autocomplete="off"
        >
        <button type="submit" class="quick-dock-send" id="quick-dock-send" aria-label="Send quick log">${ICONS.send}</button>
      </form>
    </div>
  `;

  const inputEl = dockEl.querySelector('#quick-dock-input');
  inputEl.addEventListener('input', () => {
    quickDockDraft = inputEl.value;
  });

  dockEl.querySelector('#quick-dock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const raw = inputEl.value;
    await handleFloatingQuickLog(raw);
  });

  dockEl.querySelector('#dock-dismiss-btn')?.addEventListener('click', () => {
    quickDockFeedback = null;
    renderQuickLogDock();
  });

  dockEl.querySelector('#dock-open-floor')?.addEventListener('click', () => {
    const locId = quickDockFeedback?.locationId;
    if (locId) {
      quickDockFeedback = null;
      navigate(`floor:${locId}`);
    }
  });

  dockEl.querySelector('#dock-undo-btn')?.addEventListener('click', async () => {
    const logId = quickDockFeedback?.logId;
    if (logId && undoQuickLogEntry(appState, logId)) {
      quickDockFeedback = null;
      await commitState();
      showToast('Undone');
      renderApp();
    }
  });

  if (prevFocused) {
    inputEl.focus();
  }
}

function renderBottomNav(now) {
  const navEl = document.getElementById('bottom-nav');
  if (!navEl || !appState) return;

  const alerts = computeAlerts(appState, now);
  const bring = computeBringList(appState, now);
  const activeTab = getTabForRoute(currentRoute);

  const tabs = [
    { id: 'home', label: 'Home', icon: ICONS.home, badge: alerts.totalCount, badgeKind: 'alert' },
    { id: 'floors', label: 'Floors', icon: ICONS.floors, badge: 0, badgeKind: '' },
    { id: 'bring', label: 'Bring', icon: ICONS.bring, badge: bring.remainingLines, badgeKind: 'accent' },
    { id: 'notes', label: 'Notes', icon: ICONS.notes, badge: 0, badgeKind: '' },
    { id: 'more', label: 'More', icon: ICONS.more, badge: 0, badgeKind: '' },
  ];

  navEl.innerHTML = `
    <div class="bottom-nav-inner">
      ${tabs
        .map((tab) => {
          const badgeHtml =
            tab.badge > 0
              ? tab.badgeKind === 'alert'
                ? `<span class="nav-alert-pill" aria-label="${tab.badge} alerts">${tab.badge > 99 ? '99+' : tab.badge}</span>`
                : `<span class="nav-badge is-accent">${tab.badge > 99 ? '99+' : tab.badge}</span>`
              : '';
          return `
            <button type="button" class="nav-btn ${activeTab === tab.id ? 'is-active' : ''}" data-tab="${tab.id}">
              ${badgeHtml}
              ${tab.icon}
              <span>${tab.label}</span>
            </button>
          `;
        })
        .join('')}
    </div>
  `;

  navEl.querySelectorAll('[data-tab]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.tab));
  });
}

function renderApp() {
  if (!appState) return;
  const now = new Date();
  const todayStr = getLocalDateString(now);
  const workdayStr = getWorkdayDateString(now);
  if (syncWorkdayRollover(appState, now)) {
    saveAppState(appState).catch(() => {});
  }
  if (todayStr !== lastRenderedDateStr || workdayStr !== lastRenderedWorkdayStr) {
    activeRun = getDefaultRunId(now);
  }
  lastRenderedDateStr = todayStr;
  lastRenderedWorkdayStr = workdayStr;

  const context = {
    state: appState,
    now,
    activeRun,
    setActiveRun,
    navigate,
    commit: commitState,
    replaceState,
    rerender: renderApp,
    runtimeStatus,
    safetyCopy,
    refreshSafetyCopy,
    checkForUpdates,
  };

  const openMilkItemId = pendingOpenMilkItemId;
  pendingOpenMilkItemId = null;

  let screen;
  if (currentRoute === 'home' || currentRoute === 'alerts' || currentRoute === 'cleaning') {
    currentRoute = 'home';
    screen = renderAlertsScreen(context);
  } else if (currentRoute === 'floors') {
    screen = renderFloorsScreen(context);
  } else if (currentRoute.startsWith('floor:')) {
    screen = renderFloorDetailScreen({
      ...context,
      floorId: currentRoute.slice('floor:'.length),
      openMilkItemId,
    });
  } else if (currentRoute === 'bring') {
    screen = renderBringScreen(context);
  } else if (currentRoute === 'notes') {
    screen = renderNotesScreen(context);
  } else if (currentRoute === 'more') {
    screen = renderMoreScreen(context);
  } else if (currentRoute === 'contacts') {
    screen = renderContactsScreen(context);
  } else if (currentRoute === 'settings') {
    screen = renderSettingsScreen(context);
  } else if (currentRoute === 'settings-floors') {
    screen = renderManageFloorsScreen(context);
  } else if (currentRoute.startsWith('settings-floor:')) {
    screen = renderEditFloorScreen({
      ...context,
      floorId: currentRoute.slice('settings-floor:'.length),
    });
  } else if (currentRoute === 'settings-items') {
    screen = renderManageItemsScreen(context);
  } else if (currentRoute === 'settings-machine-types') {
    screen = renderManageMachineTypesScreen(context);
  } else {
    currentRoute = 'home';
    screen = renderHomeScreen(context);
  }

  renderHeader(screen);
  const mainEl = document.getElementById('app-main');
  const slideDir = pendingSlideDir;
  pendingSlideDir = null;
  mainEl.classList.remove('floor-slide-left', 'floor-slide-right');
  mainEl.style.transform = '';
  mainEl.style.transition = '';
  mainEl.innerHTML = screen.html;
  screen.bind(mainEl);
  if (slideDir && currentRoute.startsWith('floor:')) {
    // Force reflow so rapid consecutive swipes replay the slide transition cleanly
    void mainEl.offsetWidth;
    const cls = slideDir === 'left' ? 'floor-slide-left' : 'floor-slide-right';
    mainEl.classList.add(cls);
    mainEl.addEventListener(
      'animationend',
      () => mainEl.classList.remove(cls),
      { once: true }
    );
  }
  renderQuickLogDock();
  renderBottomNav(now);
}

async function checkForUpdates() {
  if (!swRegistration) {
    showToast('Offline cache not active yet');
    return;
  }
  try {
    await swRegistration.update();
    if (swRegistration.waiting) {
      swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      showToast('Update found — refreshing...');
    } else {
      showToast('You have the latest version');
    }
  } catch {
    showToast('Unable to check while offline');
  }
}

async function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;

  const hadController = Boolean(navigator.serviceWorker.controller);

  try {
    swRegistration = await navigator.serviceWorker.register('./sw.js', { scope: './' });
    runtimeStatus.swReady = Boolean(swRegistration.active || navigator.serviceWorker.controller);

    navigator.serviceWorker.addEventListener('controllerchange', () => {
      runtimeStatus.swReady = true;
      if (hadController && !window.__pantryReloadingForUpdate) {
        window.__pantryReloadingForUpdate = true;
        window.location.reload();
      }
    });

    swRegistration.addEventListener('updatefound', () => {
      const installing = swRegistration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          installing.postMessage({ type: 'SKIP_WAITING' });
        } else if (installing.state === 'activated') {
          runtimeStatus.swReady = true;
          if (currentRoute === 'settings') renderApp();
        }
      });
    });

    if (navigator.serviceWorker.ready) {
      await navigator.serviceWorker.ready;
      runtimeStatus.swReady = true;
    }
  } catch {
    runtimeStatus.swReady = false;
  }
}

async function init() {
  currentRoute = parseRouteFromHash();
  appState = await loadAppState();
  safetyCopy = await loadRestoreSafetyCopy();

  const storageInfo = await requestPersistentStorage();
  runtimeStatus.persisted = storageInfo.persisted;

  renderApp();
  await setupServiceWorker();
  if (currentRoute === 'settings') renderApp();

  window.addEventListener('hashchange', () => {
    const next = parseRouteFromHash();
    if (next !== currentRoute) {
      quickDockFeedback = null;
      currentRoute = next;
      renderApp();
      window.scrollTo(0, 0);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      renderApp();
      if (swRegistration) {
        swRegistration.update().catch(() => {});
      }
    }
  });

  setInterval(() => {
    const now = new Date();
    const nowDateStr = getLocalDateString(now);
    const nowWorkdayStr = getWorkdayDateString(now);
    if (nowDateStr !== lastRenderedDateStr || nowWorkdayStr !== lastRenderedWorkdayStr) {
      renderApp();
    }
  }, 30000);
}

init();
