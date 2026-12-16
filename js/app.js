import { getDefaultRunId, getLocalDateString, getWorkdayDateString } from './dates.js';
import {
  computeAlerts,
  computeBringList,
  getFloorRunningTimers,
  syncWorkdayRollover,
} from './logic.js';
import {
  renderAlertsScreen,
  renderBringScreen,
  renderCleaningScreen,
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
  renderSettingsScreen,
} from './screens-manage.js';
import {
  loadAppState,
  loadRestoreSafetyCopy,
  requestPersistentStorage,
  saveAppState,
} from './storage.js';
import { escapeHtml, ICONS, showToast } from './ui-helpers.js';

let appState = null;
let safetyCopy = null;
let currentRoute = 'home';
let activeRun = getDefaultRunId(new Date());
let lastRenderedDateStr = getLocalDateString(new Date());
let lastRenderedWorkdayStr = getWorkdayDateString(new Date());
let swRegistration = null;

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

function navigate(route) {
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
  if (route === 'home') return 'home';
  if (route === 'floors' || route.startsWith('floor:')) return 'floors';
  if (route === 'bring') return 'bring';
  if (route === 'alerts') return 'alerts';
  if (route === 'cleaning') return 'cleaning';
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

  const backBtnHtml = screen.backTo
    ? `<button type="button" class="btn-icon" id="header-back-btn" aria-label="Go back">${ICONS.back}</button>`
    : '';

  const subtitleHtml = screen.subtitle
    ? `<span class="header-subtitle">${escapeHtml(screen.subtitle)}</span>`
    : '';

  const actionHtml =
    screen.headerActionHtml ||
    (currentRoute === 'home'
      ? `<button type="button" class="btn btn-secondary btn-compact" id="header-settings-btn">Settings</button>`
      : '');

  headerEl.innerHTML = `
    <div class="header-inner">
      <div class="header-left">
        ${backBtnHtml}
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

  const settingsBtn = headerEl.querySelector('#header-settings-btn');
  if (settingsBtn) {
    settingsBtn.addEventListener('click', () => navigate('settings'));
  }
}

function renderBottomNav(now) {
  const navEl = document.getElementById('bottom-nav');
  if (!navEl || !appState) return;

  const alerts = computeAlerts(appState, now);
  const bring = computeBringList(appState, now);
  const activeTab = getTabForRoute(currentRoute);

  const tabs = [
    { id: 'home', label: 'Home', icon: ICONS.home, badge: 0, badgeClass: '' },
    { id: 'floors', label: 'Floors', icon: ICONS.floors, badge: 0, badgeClass: '' },
    { id: 'bring', label: 'Bring', icon: ICONS.bring, badge: bring.remainingLines, badgeClass: 'is-accent' },
    { id: 'alerts', label: 'Alerts', icon: ICONS.alerts, badge: alerts.totalCount, badgeClass: '' },
    { id: 'cleaning', label: 'Cleaning', icon: ICONS.clean, badge: 0, badgeClass: '' },
    { id: 'more', label: 'More', icon: ICONS.more, badge: 0, badgeClass: '' },
  ];

  navEl.innerHTML = `
    <div class="bottom-nav-inner">
      ${tabs
        .map((tab) => {
          const badgeHtml =
            tab.badge > 0
              ? `<span class="nav-badge ${tab.badgeClass}">${tab.badge > 99 ? '99+' : tab.badge}</span>`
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

  let screen;
  if (currentRoute === 'home') {
    screen = renderHomeScreen(context);
  } else if (currentRoute === 'floors') {
    screen = renderFloorsScreen(context);
  } else if (currentRoute.startsWith('floor:')) {
    screen = renderFloorDetailScreen({
      ...context,
      floorId: currentRoute.slice('floor:'.length),
    });
  } else if (currentRoute === 'bring') {
    screen = renderBringScreen(context);
  } else if (currentRoute === 'alerts') {
    screen = renderAlertsScreen(context);
  } else if (currentRoute === 'cleaning') {
    screen = renderCleaningScreen(context);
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
  mainEl.innerHTML = screen.html;
  screen.bind(mainEl);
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
    const activeTag = document.activeElement?.tagName;
    const isTyping = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';
    const hasRunningTimers = Boolean(
      appState?.locations?.some((loc) => loc.active && getFloorRunningTimers(loc, now, appState).length > 0)
    );
    if (
      nowDateStr !== lastRenderedDateStr ||
      nowWorkdayStr !== lastRenderedWorkdayStr ||
      (hasRunningTimers && !isTyping)
    ) {
      renderApp();
    }
  }, 30000);
}

init();
