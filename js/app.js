import { getLocalDateString, getWorkdayDateString } from './dates.js';
import {
  applyQuickLogCommand,
  computeAlerts,
  computeBringList,
  formatLocationTitle,
  previewQuickLogCommand,
  syncWorkdayRollover,
  undoHistoryEntry,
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
let activeRun = 'daily';
let lastRenderedDateStr = getLocalDateString(new Date());
let lastRenderedWorkdayStr = getWorkdayDateString(new Date());
let swRegistration = null;
let quickDockFeedback = null; // { ok, text, logId?, locationId? }
let quickDockDraft = '';
let quickComposerFloorOverride = null; // string floorId | 'general' | null (follow current screen)
let pendingOpenMilkItemId = null;
let pendingSlideDir = null;

function setActiveRun() {
  activeRun = 'daily';
  renderApp();
}

function applyThemeMode(mode) {
  const safeMode = mode === 'light' || mode === 'auto' ? mode : 'dark';
  const resolved =
    safeMode === 'auto'
      ? window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches
        ? 'light'
        : 'dark'
      : safeMode;
  document.documentElement.dataset.themeMode = safeMode;
  document.documentElement.dataset.theme = resolved;
  const metaTheme = document.getElementById('meta-theme-color');
  if (metaTheme) {
    metaTheme.setAttribute('content', resolved === 'light' ? '#EEF2F8' : '#060911');
  }
}

if (typeof window !== 'undefined' && window.matchMedia) {
  try {
    window.matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => {
      if (document.documentElement.dataset.themeMode === 'auto') applyThemeMode('auto');
    });
  } catch {}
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

async function handleFloatingQuickLog(rawText, overrideFloorId = undefined) {
  const activeFloorId =
    overrideFloorId === 'general'
      ? null
      : overrideFloorId !== undefined
      ? overrideFloorId
      : currentRoute.startsWith('floor:')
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
  if (!handled) return false;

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
    return true;
  } else {
    quickDockFeedback = { ok: false, text: result.message };
    renderQuickLogDock();
    return false;
  }
}

function getFloorShortChipLabel(loc) {
  const name = String(loc?.name || '').trim();
  if (/^27\s*-\s*front$/i.test(name)) return '27F';
  if (/^27\s*-\s*back$/i.test(name)) return '27B';
  const roomMatch = /\b(\d{4})\b/.exec(name);
  if (roomMatch) return roomMatch[1];
  return name.slice(0, 8);
}

function openQuickLogSheet() {
  if (!appState) return;
  const activeRouteFloorId = currentRoute.startsWith('floor:')
    ? currentRoute.slice('floor:'.length)
    : null;
  let selectedFloor = quickComposerFloorOverride ?? activeRouteFloorId ?? 'general';
  if (selectedFloor !== 'general' && !appState.locations.some((l) => l.id === selectedFloor)) {
    selectedFloor = activeRouteFloorId || 'general';
  }

  const activeFloors = (appState.locations || []).filter((l) => l.active);
  const chipFloors = [];
  if (activeRouteFloorId) {
    const cur = activeFloors.find((l) => l.id === activeRouteFloorId);
    if (cur) chipFloors.push(cur);
  }
  for (const loc of activeFloors) {
    if (chipFloors.length >= 6) break;
    if (!chipFloors.some((x) => x.id === loc.id)) chipFloors.push(loc);
  }

  const lastHistory = (appState.actionHistory || []).find((h) => !h.undone) || null;
  const overlay = document.getElementById('modal-root');
  if (!overlay) return;

  const renderPreviewHtml = () => {
    const defaultLocId = selectedFloor === 'general' ? null : selectedFloor;
    const prev = previewQuickLogCommand(appState, quickDockDraft, new Date(), {
      defaultLocationId: defaultLocId,
    });
    if (prev.empty) {
      return `
        <div class="ql-preview-empty small muted">
          Type or dictate — live preview shows every update <strong>before</strong> saving.
        </div>
      `;
    }
    if (!prev.ok) {
      return `
        <div class="ql-preview-card is-warn" data-testid="ql-live-preview">
          <div class="ql-preview-head"><span>Needs one detail</span></div>
          <div class="small" style="padding:10px 13px">${escapeHtml(prev.message)}</div>
        </div>
      `;
    }
    return `
      <div class="ql-preview-card" data-testid="ql-live-preview">
        <div class="ql-preview-head">
          <span class="ql-spark">${ICONS.spark}</span>
          <span>Will update ${prev.items.length} ${prev.items.length === 1 ? 'thing' : 'things'}</span>
          <span class="ql-preview-ready">Ready</span>
        </div>
        ${prev.items
          .map(
            (it) => `
              <div class="ql-preview-row">
                <span class="p-dot ${escapeHtml(it.tone)}"></span>
                <span class="ql-preview-text">${escapeHtml(it.text)}</span>
                <span class="pill pill-tone-${escapeHtml(it.tone)}">${escapeHtml(it.badge)}</span>
              </div>
            `
          )
          .join('')}
      </div>
    `;
  };

  overlay.innerHTML = `
    <div class="ql-sheet-card" role="dialog" aria-modal="true" aria-label="Quick Log" data-testid="quick-log-sheet">
      <div class="sheet-grabber"></div>
      <div class="ql-sheet-head">
        <h2 class="ql-sheet-title">Quick Log</h2>
        <button type="button" class="ql-done-btn" id="ql-sheet-close">Done</button>
      </div>

      <div class="ql-ctx-strip" role="group" aria-label="Target floor">
        ${chipFloors
          .map(
            (loc) => `
              <button type="button" class="ql-ctx-chip${selectedFloor === loc.id ? ' is-active' : ''}" data-ql-floor="${escapeHtml(loc.id)}">${escapeHtml(
              loc.id === activeRouteFloorId ? formatLocationTitle(loc) : getFloorShortChipLabel(loc)
            )}</button>
            `
          )
          .join('')}
        <button type="button" class="ql-ctx-chip${selectedFloor === 'general' ? ' is-active' : ''}" data-ql-floor="general">General</button>
      </div>

      <form id="ql-sheet-form" class="ql-composer-box">
        <textarea
          id="ql-sheet-input"
          class="ql-composer-input"
          rows="2"
          placeholder="e.g. half out, oat exp jan 12, veranda &amp; straws"
          autocomplete="off"
        >${escapeHtml(quickDockDraft)}</textarea>
        <div class="ql-composer-actions">
          <button type="button" class="ql-mic-btn" id="ql-sheet-mic" aria-label="Focus to use iPhone dictation">${ICONS.mic}</button>
          <button type="submit" class="ql-sheet-send" id="ql-sheet-send" aria-label="Save quick log">${ICONS.send}</button>
        </div>
      </form>

      <div id="ql-sheet-preview">${renderPreviewHtml()}</div>

      <div class="ql-shortcuts-block">
        <div class="small muted" style="font-weight:700;letter-spacing:0.04em;font-size:0.7rem;text-transform:uppercase">Quick Actions</div>
        <div class="ql-shortcut-grid">
          <button type="button" class="ql-sc-chip" data-ql-insert="note ">📝 Note</button>
          <button type="button" class="ql-sc-chip" data-ql-insert=" out">🥛 Out</button>
          <button type="button" class="ql-sc-chip" data-ql-insert=" exp ">📅 Exp date</button>
          <button type="button" class="ql-sc-chip" data-ql-insert=" fully out of stock">🚫 Everywhere</button>
          <button type="button" class="ql-sc-chip" data-ql-insert="replaced ">☕ Replaced</button>
          <button type="button" class="ql-sc-chip" data-ql-insert=" now">⚡ Now</button>
        </div>
      </div>

      ${
        lastHistory
          ? `
            <div class="ql-undo-strip">
              <span class="ql-undo-text">Last: ${escapeHtml(lastHistory.label)}</span>
              <button type="button" class="ql-undo-btn" id="ql-sheet-undo">Undo</button>
            </div>
          `
          : ''
      }
    </div>
  `;
  overlay.hidden = false;

  const closeSheet = () => {
    overlay.hidden = true;
    overlay.innerHTML = '';
    document.removeEventListener('keydown', onKey);
    renderQuickLogDock();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') closeSheet();
  };
  document.addEventListener('keydown', onKey);
  overlay.onclick = (e) => {
    if (e.target === overlay) closeSheet();
  };

  const inputEl = overlay.querySelector('#ql-sheet-input');
  const previewEl = overlay.querySelector('#ql-sheet-preview');

  const updatePreview = () => {
    quickDockDraft = inputEl.value;
    previewEl.innerHTML = renderPreviewHtml();
  };

  inputEl.addEventListener('input', updatePreview);
  overlay.querySelector('#ql-sheet-close').addEventListener('click', closeSheet);
  overlay.querySelector('#ql-sheet-mic').addEventListener('click', () => {
    inputEl.focus();
    showToast('Tap the mic on your iPhone keyboard to speak');
  });

  overlay.querySelectorAll('[data-ql-floor]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedFloor = btn.dataset.qlFloor;
      quickComposerFloorOverride = selectedFloor === activeRouteFloorId ? null : selectedFloor;
      overlay.querySelectorAll('[data-ql-floor]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.qlFloor === selectedFloor);
      });
      updatePreview();
    });
  });

  overlay.querySelectorAll('[data-ql-insert]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const snippet = btn.dataset.qlInsert;
      const cur = inputEl.value;
      if (snippet.startsWith(' ') && cur && !cur.endsWith(' ')) {
        inputEl.value = `${cur}${snippet}`;
      } else {
        inputEl.value = `${cur}${snippet.trimStart()}`;
      }
      updatePreview();
      inputEl.focus();
    });
  });

  overlay.querySelector('#ql-sheet-undo')?.addEventListener('click', async () => {
    if (!lastHistory) return;
    const res = undoHistoryEntry(appState, lastHistory.id);
    if (res.ok) {
      await commitState();
      showToast(`Undone: ${res.entry.label}`);
      closeSheet();
      renderApp();
    }
  });

  overlay.querySelector('#ql-sheet-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const ok = await handleFloatingQuickLog(
      inputEl.value,
      selectedFloor === 'general' ? 'general' : selectedFloor
    );
    if (ok) {
      quickComposerFloorOverride = null;
      closeSheet();
    } else {
      updatePreview();
    }
  });

  setTimeout(() => inputEl.focus(), 40);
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
    ? `Type or speak… e.g. oat jan 12`
    : 'Quick log: 14 needs half, note…';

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

  const ctxChipHtml = activeFloor
    ? `<button type="button" class="quick-dock-ctx" id="quick-dock-expand" title="Open Quick Log sheet">${escapeHtml(getFloorShortChipLabel(activeFloor))}</button>`
    : '';

  const prevFocused = document.activeElement?.id === 'quick-dock-input';
  dockEl.innerHTML = `
    <div class="quick-dock-inner">
      ${feedbackHtml}
      <form id="quick-dock-form" class="quick-dock-form" data-testid="quick-log-dock">
        ${ctxChipHtml}
        <input
          type="text"
          id="quick-dock-input"
          class="quick-dock-input"
          value="${escapeHtml(quickDockDraft)}"
          placeholder="${escapeHtml(placeholder)}"
          aria-label="${escapeHtml(activeFloor ? `Quick log for ${formatLocationTitle(activeFloor)}` : 'Quick log')}"
          autocomplete="off"
        >
        <button type="button" class="quick-dock-sheet-btn" id="quick-dock-sheet-btn" aria-label="Open Quick Log composer with live preview" title="Live preview">${ICONS.spark}</button>
        <button type="submit" class="quick-dock-send" id="quick-dock-send" aria-label="Send quick log">${ICONS.send}</button>
      </form>
    </div>
  `;

  const inputEl = dockEl.querySelector('#quick-dock-input');
  inputEl.addEventListener('input', () => {
    quickDockDraft = inputEl.value;
  });

  dockEl.querySelector('#quick-dock-expand')?.addEventListener('click', openQuickLogSheet);
  dockEl.querySelector('#quick-dock-sheet-btn')?.addEventListener('click', openQuickLogSheet);

  dockEl.querySelector('#quick-dock-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    await handleFloatingQuickLog(inputEl.value);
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
  applyThemeMode(appState.settings?.themeMode || 'dark');
  const now = new Date();
  const todayStr = getLocalDateString(now);
  const workdayStr = getWorkdayDateString(now);
  if (syncWorkdayRollover(appState, now)) {
    saveAppState(appState).catch(() => {});
  }
  if (todayStr !== lastRenderedDateStr || workdayStr !== lastRenderedWorkdayStr) {
    activeRun = 'daily';
  }
  lastRenderedDateStr = todayStr;
  lastRenderedWorkdayStr = workdayStr;

  const context = {
    state: appState,
    now,
    activeRun,
    setActiveRun,
    applyThemeMode,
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
