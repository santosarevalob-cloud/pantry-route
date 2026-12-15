import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  getBackupReminderStatus,
  getLocalDateString,
  getWeekdayName,
  isDailyCleanDone,
  isMachineTaskDone,
  isWeeklyCleanDone,
  shouldShowMachineTask,
  shouldShowWeeklyClean,
  WEEKDAY_NAMES,
} from './dates.js';
import {
  addLocationExpiration,
  buildCategoryMap,
  buildItemMap,
  buildMachineTypeMap,
  computeAlerts,
  computeBringList,
  deleteLocationExpiration,
  fillAllLocationItemsToTarget,
  fillItemToTarget,
  formatAmount,
  formatLocationTitle,
  generateId,
  getItemStockStatus,
  getLocationItemEntry,
  getLocationStatusSummary,
  getReserveStockStatus,
  isItemEnabledOnLocation,
  markLocationChecked,
  setLocationItemConfig,
  setLocationItemCount,
  setLocationReserveCount,
  stepLocationItemCount,
  stepLocationReserveCount,
  toggleDailyClean,
  toggleMachineTask,
  toggleWeeklyClean,
} from './logic.js';
import { createMachine, FULLNESS_OPTIONS, LEVEL_STEPS } from './seed-data.js';
import { confirmAction, escapeHtml, ICONS, openModal, showToast } from './ui-helpers.js';

function statusBadgeHtml(status, entry, item) {
  if (status === 'always_bring') {
    return `<span class="pill pill-info">Always bring (${formatAmount(entry.alwaysBringQty, 'count')})</span>`;
  }
  if (status === 'out') {
    return `<span class="pill pill-red">OUT</span>`;
  }
  if (status === 'low') {
    return `<span class="pill pill-orange">LOW</span>`;
  }
  if (status === 'ok') {
    const isFull =
      item.trackMode === 'level'
        ? entry.activeCount >= 1
        : entry.activeCount >= entry.activeTarget;
    return `<span class="pill pill-green">${isFull ? 'Full' : 'Fine'}</span>`;
  }
  return `<span class="pill pill-gray">Not counted</span>`;
}

function reserveBadgeHtml(resStatus) {
  if (resStatus === 'empty') return `<span class="pill pill-orange">Reserve Empty</span>`;
  if (resStatus === 'low') return `<span class="pill pill-orange">Reserve Low</span>`;
  if (resStatus === 'ok') return `<span class="pill pill-green">Reserve Fine</span>`;
  return `<span class="pill pill-gray">Reserve uncounted</span>`;
}

function stripeClassForStatus(status) {
  if (status === 'out') return 'status-stripe-red';
  if (status === 'low') return 'status-stripe-orange';
  if (status === 'ok' || status === 'always_bring') return 'status-stripe-green';
  return 'status-stripe-gray';
}

function renderLevelGridHtml({ item, currentVal, isReserve = false }) {
  return `
    <div class="level-grid">
      ${LEVEL_STEPS.map((step) => {
        const isSelected = currentVal !== null && Math.abs(currentVal - step.value) < 0.001;
        let selClass = '';
        if (isSelected) {
          if (step.value === 0) selClass = isReserve ? 'is-selected-orange' : 'is-selected-red';
          else if (step.value <= 0.25) selClass = 'is-selected-orange';
          else selClass = 'is-selected-green';
        }
        const attr = isReserve
          ? `data-reserve-level="${step.value}"`
          : `data-active-level="${step.value}"`;
        return `
          <button type="button" class="level-btn ${selClass}" ${attr} data-item-id="${escapeHtml(item.id)}">
            ${escapeHtml(step.label)}
          </button>
        `;
      }).join('')}
    </div>
  `;
}

const expandedMachinesByFloor = new Set();

function renderCountControlsHtml({ item, currentVal, targetVal, isReserve = false }) {
  const inputMode = item.allowHalfSteps ? 'decimal' : 'numeric';
  const displayVal = currentVal === null ? '' : formatAmount(currentVal, 'count');
  const stepAttr = isReserve ? 'data-reserve-step' : 'data-active-step';
  const inputAttr = isReserve ? 'data-reserve-input' : 'data-active-input';
  const stepLabel = item.allowHalfSteps ? '0.5' : '1';
  const alreadyAtTarget = currentVal !== null && Math.abs(currentVal - targetVal) < 0.001;

  return `
    <div class="counter-row">
      <div class="counter-controls">
        <button type="button" class="step-btn" ${stepAttr}="-1" data-item-id="${escapeHtml(item.id)}" aria-label="Decrease ${escapeHtml(item.name)} by ${stepLabel}">−</button>
        <input
          type="text"
          inputmode="${inputMode}"
          class="count-input"
          ${inputAttr}="${escapeHtml(item.id)}"
          value="${escapeHtml(displayVal)}"
          placeholder="—"
          aria-label="${isReserve ? 'Reserve' : 'Active'} count for ${escapeHtml(item.name)}"
        >
        <button type="button" class="step-btn" ${stepAttr}="1" data-item-id="${escapeHtml(item.id)}" aria-label="Increase ${escapeHtml(item.name)} by ${stepLabel}">+</button>
      </div>
      ${
        !isReserve
          ? `<button type="button" class="fill-pill-btn" data-fill-item="${escapeHtml(item.id)}" ${alreadyAtTarget ? 'hidden' : ''}>Fill ${escapeHtml(formatAmount(targetVal, 'count'))}</button>`
          : ''
      }
    </div>
  `;
}

function openAddMilkDateModal({ state, floor, item, now, commit, rerender }) {
  const addDaysStr = (days) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12, 0, 0, 0);
    return getLocalDateString(d);
  };

  let selectedFullness = '';

  openModal({
    title: `${item.name} — Add Date`,
    bodyHtml: `
      <form id="milk-date-form" class="card-stack">
        <div class="field">
          <div class="field-label">Quick pick date</div>
          <div class="pick-row">
            <button type="button" class="pick-pill" data-quick-date="${escapeHtml(addDaysStr(0))}">Today</button>
            <button type="button" class="pick-pill" data-quick-date="${escapeHtml(addDaysStr(3))}">+3 days</button>
            <button type="button" class="pick-pill" data-quick-date="${escapeHtml(addDaysStr(5))}">+5 days</button>
            <button type="button" class="pick-pill" data-quick-date="${escapeHtml(addDaysStr(7))}">+7 days</button>
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="md-date-input">Expiration date</label>
          <input id="md-date-input" type="date" class="input" required value="${escapeHtml(getLocalDateString(now))}">
        </div>

        <div class="field">
          <div class="field-label">How full? (optional)</div>
          <div class="pick-row">
            ${FULLNESS_OPTIONS.map(
              (opt) => `<button type="button" class="pick-pill" data-full-pick="${escapeHtml(opt)}">${escapeHtml(opt)}</button>`
            ).join('')}
            <button type="button" class="pick-pill" data-full-pick="custom">Other %</button>
          </div>
        </div>

        <div class="field" id="md-pct-wrap" hidden>
          <label class="field-label" for="md-pct-input">Percent full</label>
          <input id="md-pct-input" type="text" inputmode="numeric" pattern="[0-9]*" class="input" placeholder="For example: 60">
        </div>

        <div class="field">
          <label class="field-label" for="md-qty-input">How many? (optional)</label>
          <input id="md-qty-input" type="text" inputmode="numeric" pattern="[0-9]*" class="input" placeholder="Leave blank if 1">
        </div>

        <button type="submit" class="btn btn-primary btn-block">Save Date</button>
      </form>
    `,
    onMount(modalRoot, close) {
      const dateInput = modalRoot.querySelector('#md-date-input');
      const pctWrap = modalRoot.querySelector('#md-pct-wrap');
      const pctInput = modalRoot.querySelector('#md-pct-input');

      modalRoot.querySelectorAll('[data-quick-date]').forEach((btn) => {
        btn.addEventListener('click', () => {
          dateInput.value = btn.dataset.quickDate;
          modalRoot.querySelectorAll('[data-quick-date]').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
        });
      });

      modalRoot.querySelectorAll('[data-full-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const val = btn.dataset.fullPick;
          if (selectedFullness === val) {
            selectedFullness = '';
            btn.classList.remove('is-active');
            pctWrap.hidden = true;
          } else {
            selectedFullness = val;
            modalRoot.querySelectorAll('[data-full-pick]').forEach((b) => b.classList.remove('is-active'));
            btn.classList.add('is-active');
            pctWrap.hidden = val !== 'custom';
            if (val === 'custom') pctInput.focus();
          }
        });
      });

      modalRoot.querySelector('#milk-date-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const dateVal = dateInput.value;
        const qtyRaw = modalRoot.querySelector('#md-qty-input').value.replace(/[^0-9]/g, '');
        const qtyVal = qtyRaw ? Number(qtyRaw) : null;

        let fullnessVal = null;
        if (selectedFullness === 'custom') {
          const p = pctInput.value.replace(/[^0-9]/g, '');
          if (p) fullnessVal = `${Math.min(100, Number(p))}%`;
        } else if (selectedFullness) {
          fullnessVal = selectedFullness;
        }

        const added = addLocationExpiration(
          state,
          floor.id,
          item.id,
          dateVal,
          qtyVal,
          fullnessVal,
          new Date()
        );
        if (!added) {
          showToast('Please enter a valid expiration date');
          return;
        }
        await commit();
        close();
        showToast('Expiration date saved');
        rerender();
      });
    },
  });
}

/**
 * Screen 1: Home
 */
export function renderHomeScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);
  const bring = computeBringList(state, now);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const dailyDoneCount = activeFloors.filter((loc) =>
    isDailyCleanDone(state.cleaning[loc.id], now)
  ).length;
  const backupReminder = getBackupReminderStatus(state.lastBackupAt, state.createdAt, now, 7);

  let alertHeadline = 'All clear';
  let alertCardClass = 'banner banner-green';
  if (alerts.totalCount > 0) {
    alertHeadline = `${alerts.totalCount} ${alerts.totalCount === 1 ? 'alert' : 'alerts'} to check`;
    alertCardClass =
      alerts.expired.length > 0 || alerts.out.length > 0
        ? 'banner banner-red'
        : 'banner banner-orange';
  }

  const reserveNoticeHtml =
    alerts.reserveLow.length > 0
      ? `
        <button type="button" class="banner banner-orange" style="text-align:left" data-nav="alerts">
          <div class="banner-title">Reserve low on ${alerts.reserveLow.length} ${alerts.reserveLow.length === 1 ? 'item' : 'items'}</div>
          <div class="small muted">Active stock is separate — tap to review low floor reserves.</div>
        </button>
      `
      : '';

  const backupBannerHtml = backupReminder.overdue
    ? `
      <div class="banner banner-orange" data-testid="backup-reminder">
        <div class="banner-title">Backup reminder</div>
        <div class="small">
          ${
            backupReminder.neverBackedUp
              ? `You started using Pantry Route ${backupReminder.daysAgo} days ago and haven't saved a backup yet.`
              : `Your last backup was ${backupReminder.daysAgo} days ago.`
          }
          Save a copy to Files so your route stays protected.
        </div>
        <button type="button" class="btn btn-primary btn-compact" data-nav="settings">
          Open Backup in Settings
        </button>
      </div>
    `
    : '';

  return {
    title: 'Pantry Route',
    subtitle: '',
    html: `
      <div class="home-date">${escapeHtml(formatTodayHeading(now))}</div>

      ${backupBannerHtml}

      <button type="button" class="${alertCardClass} home-alert-hero" data-nav="alerts">
        <div>
          <div class="banner-title">${escapeHtml(alertHeadline)}</div>
          <div class="pill-row" style="margin-top:8px">
            <span class="pill ${alerts.expired.length ? 'pill-red' : 'pill-gray'}">Expired: ${alerts.expired.length}</span>
            <span class="pill ${alerts.expiringSoon.length ? 'pill-orange' : 'pill-gray'}">Expiring: ${alerts.expiringSoon.length}</span>
            <span class="pill ${alerts.out.length ? 'pill-red' : 'pill-gray'}">Out: ${alerts.out.length}</span>
            <span class="pill ${alerts.low.length ? 'pill-orange' : 'pill-gray'}">Low: ${alerts.low.length}</span>
          </div>
        </div>
        <div class="home-alert-number">${alerts.totalCount}</div>
      </button>

      ${reserveNoticeHtml}

      <div class="home-grid">
        <button type="button" class="home-tile" data-nav="floors">
          <div class="home-tile-title">Floors</div>
          <div class="home-tile-sub">${activeFloors.length} active floors</div>
        </button>

        <button type="button" class="home-tile" data-nav="bring">
          <div class="home-tile-title">Bring List</div>
          <div class="home-tile-sub">${
            bring.remainingLines > 0
              ? `${bring.remainingLines} items to restock`
              : 'Nothing needed right now'
          }</div>
        </button>

        <button type="button" class="home-tile" data-nav="cleaning">
          <div class="home-tile-title">Cleaning</div>
          <div class="home-tile-sub">${dailyDoneCount} of ${activeFloors.length} floors done today</div>
        </button>

        <button type="button" class="home-tile" data-nav="alerts">
          <div class="home-tile-title">Alerts</div>
          <div class="home-tile-sub">${alerts.totalCount} active ${alerts.totalCount === 1 ? 'alert' : 'alerts'}</div>
        </button>

        <button type="button" class="home-tile" data-nav="contacts">
          <div class="home-tile-title">Contacts</div>
          <div class="home-tile-sub">${
            state.contacts.length
              ? `${state.contacts.length} tech ${state.contacts.length === 1 ? 'number' : 'numbers'}`
              : 'Tech phone numbers'
          }</div>
        </button>

        <button type="button" class="home-tile" data-nav="settings">
          <div class="home-tile-title">Settings</div>
          <div class="home-tile-sub">Floors, items, backup</div>
        </button>
      </div>
    `,
    bind(root) {
      root.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(btn.dataset.nav));
      });
    },
  };
}

/**
 * Screen 2: Floors List
 */
export function renderFloorsScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);
  const categoryMap = buildCategoryMap(state.categories);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const inactiveCount = state.locations.length - activeFloors.length;

  const rowsHtml = activeFloors.length
    ? activeFloors
        .map((loc) => {
          const summary = getLocationStatusSummary(loc, state.items, categoryMap, alerts, now);
          const lastChecked = loc.lastCheckedAt
            ? formatLocalDateTime(loc.lastCheckedAt, now)
            : 'Not checked yet';

          const statusPillClass =
            summary.color === 'red'
              ? 'pill-red'
              : summary.color === 'orange'
              ? 'pill-orange'
              : summary.color === 'green'
              ? 'pill-green'
              : 'pill-gray';

          const alertPill =
            summary.alertCount > 0
              ? `<span class="pill ${summary.color === 'red' ? 'pill-red' : 'pill-orange'}">${summary.alertCount} ${summary.alertCount === 1 ? 'alert' : 'alerts'}</span>`
              : `<span class="pill ${statusPillClass}">${escapeHtml(summary.statusText)}</span>`;

          const reservePill =
            summary.reserveAlertCount > 0
              ? `<span class="pill pill-orange">Reserve low (${summary.reserveAlertCount})</span>`
              : '';

          const cartIconHtml =
            loc.needsCart === 'yes'
              ? `<span class="pill pill-info" title="Needs cart" aria-label="Needs cart">${ICONS.cart} Cart</span>`
              : '';

          const progressText =
            summary.totalCountable > 0
              ? `${summary.checkedCount} of ${summary.totalCountable} checked`
              : '';

          return `
            <button type="button" class="list-row-btn status-stripe-${summary.color}" data-open-floor="${escapeHtml(loc.id)}">
              <div class="list-row-main">
                <div class="list-row-title">
                  <span class="status-dot dot-${summary.color}" aria-hidden="true"></span>
                  <span>${escapeHtml(formatLocationTitle(loc))}</span>
                  ${cartIconHtml}
                </div>
                <div class="small muted">Last checked: ${escapeHtml(lastChecked)}${progressText ? ` • ${escapeHtml(progressText)}` : ''}</div>
                <div class="pill-row">
                  ${alertPill}
                  ${reservePill}
                </div>
              </div>
              <span aria-hidden="true" style="font-size:1.3rem;font-weight:700;color:var(--text-muted)">›</span>
            </button>
          `;
        })
        .join('')
    : `<div class="card">No active floors. Turn on a floor in Settings.</div>`;

  const inactiveNoteHtml =
    inactiveCount > 0
      ? `
        <div class="card card-stack">
          <div class="small muted">${inactiveCount} inactive ${inactiveCount === 1 ? 'floor is' : 'floors are'} hidden (for example, "Not open yet").</div>
          <button type="button" class="btn btn-secondary btn-compact" id="btn-manage-floors">Edit Floors in Settings</button>
        </div>
      `
      : '';

  return {
    title: 'Floors',
    subtitle: `${activeFloors.length} active in route order`,
    html: `
      <div class="card-stack">${rowsHtml}</div>
      ${inactiveNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });
      const manageBtn = root.querySelector('#btn-manage-floors');
      if (manageBtn) {
        manageBtn.addEventListener('click', () => navigate('settings-floors'));
      }
    },
  };
}

/**
 * Helper Modal: Edit or Add a Machine on a Floor
 */
function openMachineEditorModal({ state, floor, machine = null, commit, rerender }) {
  const isNew = !machine;
  const typeMap = buildMachineTypeMap(state.machineTypes);
  const draft = machine
    ? JSON.parse(JSON.stringify(machine))
    : createMachine({
        id: generateId('mach'),
        name: state.machineTypes[0]?.name || 'Machine',
        typeId: state.machineTypes[0]?.id || 'mt-nespresso',
        confirmed: true,
        usedItemIds: [...(state.machineTypes[0]?.defaultItemIds || [])],
        tasks: [],
      });

  const renderModalContent = () => {
    const typeOptionsHtml = state.machineTypes
      .map(
        (mt) =>
          `<option value="${escapeHtml(mt.id)}" ${mt.id === draft.typeId ? 'selected' : ''}>${escapeHtml(mt.name)}</option>`
      )
      .join('');

    const itemChecksHtml = state.items
      .filter((it) => {
        const cat = state.categories.find((c) => c.id === it.categoryId);
        return Boolean(it.requiresMachine || cat?.requiresMachine || cat?.requiresEspresso || draft.usedItemIds.includes(it.id));
      })
      .map((it) => {
        const checked = draft.usedItemIds.includes(it.id);
        return `
          <label class="switch-row" style="padding:6px 0;border-bottom:1px solid var(--border);min-height:42px">
            <span class="small" style="font-weight:600">${escapeHtml(it.name)}</span>
            <input type="checkbox" class="switch-input" data-m-item="${escapeHtml(it.id)}" ${checked ? 'checked' : ''}>
          </label>
        `;
      })
      .join('');

    const tasksHtml = draft.tasks.length
      ? draft.tasks
          .map((t, idx) => {
            const schedLabel =
              t.schedule === 'twice_daily'
                ? 'Twice daily (every 12h)'
                : t.schedule === 'weekly'
                ? `Weekly (${getWeekdayName(t.weeklyDay)})`
                : 'Daily';
            const minLabel = t.minutes ? ` • ${t.minutes} min` : '';
            return `
              <div class="exp-row">
                <div style="min-width:0;flex:1">
                  <div style="font-weight:700">${escapeHtml(t.name)}</div>
                  <div class="small muted">${escapeHtml(schedLabel + minLabel)}</div>
                </div>
                <button type="button" class="btn btn-danger btn-compact" data-del-task="${idx}">Remove</button>
              </div>
            `;
          })
          .join('')
      : `<div class="small muted">No repeating tasks on this machine yet.</div>`;

    return `
      <form id="machine-editor-form" class="card-stack">
        <div class="field">
          <label class="field-label" for="me-name">Machine name</label>
          <input id="me-name" type="text" class="input" required value="${escapeHtml(draft.name)}">
        </div>

        <div class="field">
          <label class="field-label" for="me-type">Machine type</label>
          <select id="me-type" class="select">${typeOptionsHtml}</select>
          <button type="button" class="btn btn-secondary btn-compact" id="me-apply-type-items">Use Default Items for This Machine Type</button>
        </div>

        <label class="switch-row">
          <div>
            <div class="field-label">Confirmed on this floor?</div>
            <div class="small muted">Turn on once you verify this machine in person.</div>
          </div>
          <input id="me-confirmed" type="checkbox" class="switch-input" ${draft.confirmed ? 'checked' : ''}>
        </label>

        <div class="form-grid-2">
          <div class="field">
            <label class="field-label" for="me-milk-pct">Milk in machine %</label>
            <input id="me-milk-pct" type="text" inputmode="numeric" pattern="[0-9]*" class="input" placeholder="Optional %" value="${draft.milkLevelPct ?? ''}">
          </div>
          <div class="field">
            <label class="field-label" for="me-milk-exp">Milk exp. date</label>
            <input id="me-milk-exp" type="date" class="input" value="${escapeHtml(draft.milkExpirationDate || '')}">
          </div>
        </div>

        <div class="field">
          <label class="field-label" for="me-notes">Machine notes (optional)</label>
          <textarea id="me-notes" class="textarea" style="min-height:68px" placeholder="Error codes, serial, quirks...">${escapeHtml(draft.notes || '')}</textarea>
        </div>

        <div class="card-stack" style="padding-top:8px;border-top:1px solid var(--border)">
          <div class="field-label">Items this machine uses</div>
          ${itemChecksHtml}
        </div>

        <div class="card-stack" style="padding-top:8px;border-top:1px solid var(--border)">
          <div class="field-label">Repeating cleaning / rinse tasks</div>
          ${tasksHtml}
          <div class="reserve-box">
            <div class="small" style="font-weight:700">Add repeating task</div>
            <input id="mt-task-name" type="text" class="input" placeholder="Task name (e.g. Daily rinse)">
            <div class="form-grid-2">
              <select id="mt-task-sched" class="select">
                <option value="daily">Daily</option>
                <option value="twice_daily">Twice daily (12h)</option>
                <option value="weekly">Weekly</option>
              </select>
              <input id="mt-task-min" type="text" inputmode="numeric" pattern="[0-9]*" class="input" placeholder="Minutes (optional)">
            </div>
            <select id="mt-task-day" class="select" hidden>
              ${WEEKDAY_NAMES.map((d, i) => `<option value="${i}" ${i === 5 ? 'selected' : ''}>Every ${d}</option>`).join('')}
            </select>
            <button type="button" class="btn btn-secondary btn-compact" id="mt-add-task-btn">+ Add Task</button>
          </div>
        </div>

        <button type="submit" class="btn btn-primary btn-block">${isNew ? 'Add Machine' : 'Save Machine'}</button>
        ${!isNew ? `<button type="button" class="btn btn-danger btn-block" id="me-delete-btn">Delete Machine</button>` : ''}
      </form>
    `;
  };

  openModal({
    title: isNew ? `Add Machine (${formatLocationTitle(floor)})` : `Edit ${draft.name}`,
    bodyHtml: renderModalContent(),
    onMount(modalRoot, close) {
      const bindAll = () => {
        const form = modalRoot.querySelector('#machine-editor-form');
        const schedSel = modalRoot.querySelector('#mt-task-sched');
        const daySel = modalRoot.querySelector('#mt-task-day');

        const syncFormIntoDraft = () => {
          draft.name = modalRoot.querySelector('#me-name').value;
          draft.typeId = modalRoot.querySelector('#me-type').value;
          draft.confirmed = modalRoot.querySelector('#me-confirmed').checked;
          const pctRaw = modalRoot.querySelector('#me-milk-pct').value.replace(/[^0-9]/g, '');
          draft.milkLevelPct = pctRaw === '' ? null : Math.min(100, Number(pctRaw));
          draft.milkExpirationDate = modalRoot.querySelector('#me-milk-exp').value || null;
          draft.notes = modalRoot.querySelector('#me-notes').value;
          draft.usedItemIds = Array.from(modalRoot.querySelectorAll('[data-m-item]:checked')).map(
            (el) => el.dataset.mItem
          );
        };

        schedSel.addEventListener('change', () => {
          daySel.hidden = schedSel.value !== 'weekly';
        });

        modalRoot.querySelector('#me-apply-type-items').addEventListener('click', () => {
          syncFormIntoDraft();
          const mt = typeMap.get(draft.typeId);
          if (mt) {
            draft.usedItemIds = [...mt.defaultItemIds];
            if (isNew || !draft.name.trim()) draft.name = mt.name;
          }
          modalRoot.querySelector('#modal-body').innerHTML = renderModalContent();
          bindAll();
        });

        modalRoot.querySelector('#mt-add-task-btn').addEventListener('click', () => {
          syncFormIntoDraft();
          const tName = modalRoot.querySelector('#mt-task-name').value.trim();
          if (!tName) {
            showToast('Enter a task name first');
            return;
          }
          const tSched = schedSel.value;
          const tDay = Number(daySel.value);
          const minRaw = modalRoot.querySelector('#mt-task-min').value.replace(/[^0-9]/g, '');
          draft.tasks.push({
            id: generateId('task'),
            name: tName,
            schedule: tSched,
            weeklyDay: tDay,
            minutes: minRaw ? Number(minRaw) : null,
            lastDoneAt: null,
            lastDoneDate: null,
            lastDoneWeekKey: null,
          });
          modalRoot.querySelector('#modal-body').innerHTML = renderModalContent();
          bindAll();
        });

        modalRoot.querySelectorAll('[data-del-task]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            syncFormIntoDraft();
            const idx = Number(btn.dataset.delTask);
            draft.tasks.splice(idx, 1);
            modalRoot.querySelector('#modal-body').innerHTML = renderModalContent();
            bindAll();
          });
        });

        const delMachineBtn = modalRoot.querySelector('#me-delete-btn');
        if (delMachineBtn) {
          delMachineBtn.addEventListener('click', async () => {
            const ok = await confirmAction({
              title: 'Delete machine?',
              message: `Remove ${draft.name} from ${formatLocationTitle(floor)}?`,
              confirmLabel: 'Delete Machine',
            });
            if (!ok) return;
            floor.machines = floor.machines.filter((m) => m.id !== draft.id);
            await commit();
            showToast('Machine deleted');
            rerender();
          });
        }

        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          syncFormIntoDraft();
          draft.name = draft.name.trim() || 'Machine';
          if (isNew) {
            floor.machines.push(draft);
          } else {
            const idx = floor.machines.findIndex((m) => m.id === draft.id);
            if (idx >= 0) floor.machines[idx] = draft;
          }
          await commit();
          close();
          showToast(isNew ? 'Machine added' : 'Machine saved');
          rerender();
        });
      };

      bindAll();
    },
  });
}

/**
 * Screen 3: Floor Checklist
 */
export function renderFloorDetailScreen({
  state,
  floorId,
  now,
  navigate,
  commit,
  rerender,
}) {
  const floor = state.locations.find((loc) => loc.id === floorId);
  if (!floor) {
    return {
      title: 'Floor Not Found',
      backTo: 'floors',
      html: `<div class="card">This floor could not be found.</div>`,
      bind() {},
    };
  }

  const categoryMap = buildCategoryMap(state.categories);
  const itemMap = buildItemMap(state.items);
  const typeMap = buildMachineTypeMap(state.machineTypes);
  const alerts = computeAlerts(state, now);
  const summary = getLocationStatusSummary(floor, state.items, categoryMap, alerts, now);
  const expiringSoonDays = state.settings.expiringSoonDays;

  const progressPct =
    summary.totalCountable > 0
      ? Math.round((summary.checkedCount / summary.totalCountable) * 100)
      : 0;

  const cartBadge =
    floor.needsCart === 'yes'
      ? `<span class="pill pill-info">${ICONS.cart} Needs cart</span>`
      : '';

  const pinnedNoteHtml = floor.notes?.trim()
    ? `
      <div class="banner banner-info" style="padding:11px 13px">
        <div class="small" style="font-weight:700">Floor note</div>
        <div class="small">${escapeHtml(floor.notes)}</div>
      </div>
    `
    : '';

  // Compact collapsible Machines card (tap to expand; tap any machine row to edit/confirm)
  const machinesExpanded = expandedMachinesByFloor.has(floor.id);
  const unconfirmedCount = floor.machines.filter((m) => !m.confirmed).length;
  const machineNamesSummary = floor.machines.length
    ? floor.machines.map((m) => m.name).join(', ')
    : 'None added yet';

  const machineRowsHtml = floor.machines.length
    ? floor.machines
        .map((m) => {
          const mt = typeMap.get(m.typeId);
          const typeName = mt ? mt.name : 'Machine';
          const confPill = m.confirmed
            ? `<span class="pill pill-green">Confirmed</span>`
            : `<span class="pill pill-orange">Unconfirmed</span>`;
          const extras = [];
          if (m.milkLevelPct !== null && m.milkLevelPct !== undefined) {
            extras.push(`Milk ${m.milkLevelPct}%`);
          }
          if (m.milkExpirationDate) {
            const cls = classifyExpiration(m.milkExpirationDate, expiringSoonDays, now);
            extras.push(`Exp ${formatLocalDate(m.milkExpirationDate)}${cls ? ` (${cls.label})` : ''}`);
          }
          if (m.tasks.length) {
            extras.push(`${m.tasks.length} ${m.tasks.length === 1 ? 'task' : 'tasks'}`);
          }
          return `
            <button type="button" class="machine-row-btn" data-edit-machine="${escapeHtml(m.id)}">
              <div style="min-width:0;flex:1">
                <div style="font-weight:700">${escapeHtml(m.name)} <span class="small muted">(${escapeHtml(typeName)})</span></div>
                ${extras.length ? `<div class="small muted">${escapeHtml(extras.join(' • '))}</div>` : ''}
              </div>
              <div class="pill-row">
                ${confPill}
                <span aria-hidden="true" style="font-weight:700;color:var(--text-muted)">›</span>
              </div>
            </button>
          `;
        })
        .join('')
    : `<div class="small muted">No machines listed on this floor yet.</div>`;

  const machinesSectionHtml = `
    <section class="card card-stack" style="padding:12px 14px">
      <button type="button" class="collapse-toggle-btn" id="btn-toggle-machines" aria-expanded="${machinesExpanded ? 'true' : 'false'}">
        <div style="min-width:0;flex:1">
          <div style="font-weight:700">Machines (${floor.machines.length})${unconfirmedCount ? ` • <span style="color:var(--orange-text)">${unconfirmedCount} unconfirmed</span>` : ''}</div>
          ${!machinesExpanded ? `<div class="small muted" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(machineNamesSummary)}</div>` : ''}
        </div>
        <span class="pill">${machinesExpanded ? 'Hide' : 'Show'}</span>
      </button>
      ${
        machinesExpanded
          ? `
            <div class="card-stack" style="padding-top:6px">
              ${machineRowsHtml}
              <button type="button" class="btn btn-secondary btn-compact" id="btn-add-machine">+ Add Machine</button>
            </div>
          `
          : ''
      }
    </section>
  `;

  // Category & Item Cards (Milk dates live directly inside each Milk card!)
  const categoriesHtml = state.categories
    .map((cat) => {
      const catItems = state.items.filter(
        (item) => item.categoryId === cat.id && isItemEnabledOnLocation(floor, item, categoryMap)
      );
      if (catItems.length === 0) return '';

      const itemsHtml = catItems
        .map((item) => {
          const entry = getLocationItemEntry(floor, item);
          const status = getItemStockStatus(entry, item);
          const resStatus = getReserveStockStatus(entry, item);
          const isLevel = item.trackMode === 'level';

          const stripeClass = stripeClassForStatus(status);
          const badge = statusBadgeHtml(status, entry, item);
          const exampleTag = item.isExample ? ` <span class="pill pill-gray">Example</span>` : '';

          let activeBodyHtml = '';
          if (entry.alwaysBring) {
            activeBodyHtml = `
              <div class="small muted">Always bring <strong>${escapeHtml(formatAmount(entry.alwaysBringQty, 'count'))} ${escapeHtml(item.unit || 'units')}</strong> every day (tap item name to change).</div>
            `;
          } else if (isLevel) {
            activeBodyHtml = `
              <div>
                ${entry.reserveEnabled ? '<div class="stock-sub-label">Active (on counter)</div>' : ''}
                ${renderLevelGridHtml({ item, currentVal: entry.activeCount, isReserve: false })}
              </div>
            `;
          } else {
            activeBodyHtml = `
              <div>
                ${entry.reserveEnabled ? '<div class="stock-sub-label">Active (on counter)</div>' : ''}
                ${renderCountControlsHtml({
                  item,
                  currentVal: entry.activeCount,
                  targetVal: entry.activeTarget,
                  isReserve: false,
                })}
              </div>
            `;
          }

          let reserveHtml = '';
          if (entry.reserveEnabled && !entry.alwaysBring) {
            const resBody = isLevel
              ? renderLevelGridHtml({ item, currentVal: entry.reserveCount, isReserve: true })
              : renderCountControlsHtml({
                  item,
                  currentVal: entry.reserveCount,
                  targetVal: entry.reserveTarget,
                  isReserve: true,
                });
            reserveHtml = `
              <div class="reserve-box">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <span class="stock-sub-label" style="margin:0">Reserve (target ${escapeHtml(isLevel ? 'Full' : formatAmount(entry.reserveTarget, 'count'))})</span>
                  <span data-reserve-pill="${escapeHtml(item.id)}">${reserveBadgeHtml(resStatus)}</span>
                </div>
                ${resBody}
              </div>
            `;
          }

          // Inline Expiration Dates directly inside Milk / expiration-tracked cards
          let milkDatesHtml = '';
          if (item.tracksExpiration) {
            const itemExps = floor.expirations.filter((exp) => exp.itemId === item.id);
            const expRowsHtml = itemExps
              .map((exp) => {
                const expStatus = classifyExpiration(exp.date, expiringSoonDays, now);
                let rowClass = 'milk-date-row';
                if (expStatus?.status === 'expired') rowClass = 'milk-date-row is-expired';
                else if (expStatus?.status === 'expiring_soon') rowClass = 'milk-date-row is-soon';

                const mainText = [
                  formatLocalDate(exp.date),
                  exp.fullness || null,
                  exp.qty ? `Qty ${exp.qty}` : null,
                ]
                  .filter(Boolean)
                  .join(' • ');

                return `
                  <div class="${rowClass}">
                    <div style="min-width:0;flex:1">
                      <div style="font-weight:700;font-size:0.93rem">${escapeHtml(mainText)}</div>
                      <div class="small muted">${escapeHtml(expStatus ? expStatus.label : '')}</div>
                    </div>
                    <button type="button" class="date-del-x" data-del-exp="${escapeHtml(exp.id)}" aria-label="Delete ${escapeHtml(item.name)} date">×</button>
                  </div>
                `;
              })
              .join('');

            milkDatesHtml = `
              <div class="milk-dates-strip">
                <div class="milk-dates-head">
                  <span class="small muted" style="font-weight:600">${itemExps.length ? `Dates (${itemExps.length})` : 'No dates saved'}</span>
                  <button type="button" class="date-add-btn" data-add-exp="${escapeHtml(item.id)}">+ Add date</button>
                </div>
                ${expRowsHtml}
              </div>
            `;
          }

          return `
            <div class="item-card ${stripeClass}" data-item-card="${escapeHtml(item.id)}">
              <div class="item-top">
                <button type="button" class="item-head-btn" data-item-options="${escapeHtml(item.id)}">
                  <div style="min-width:0">
                    <div class="item-name">${escapeHtml(item.name)}${exampleTag}</div>
                    <div class="item-meta">${escapeHtml(item.unit || 'units')}${
            !entry.alwaysBring && !isLevel ? ` • Target ${formatAmount(entry.activeTarget, 'count')}` : ''
          }</div>
                  </div>
                  <div class="pill-row">
                    <span data-status-pill="${escapeHtml(item.id)}">${badge}</span>
                    <span class="item-more-dot" aria-label="More options">•••</span>
                  </div>
                </button>
              </div>
              ${activeBodyHtml}
              ${reserveHtml}
              ${milkDatesHtml}
            </div>
          `;
        })
        .join('');

      return `
        <section class="card-stack">
          <h3 class="section-heading">${escapeHtml(cat.name)}</h3>
          ${itemsHtml}
        </section>
      `;
    })
    .join('');

  const notesLastEdited = floor.notesUpdatedAt
    ? `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, now)}`
    : floor.notes?.trim()
    ? 'Preloaded note'
    : 'Not edited yet';

  return {
    title: formatLocationTitle(floor),
    subtitle: floor.lastCheckedAt
      ? `Last checked: ${formatLocalDateTime(floor.lastCheckedAt, now)}`
      : 'Not checked yet',
    backTo: 'floors',
    headerActionHtml: `<button type="button" class="btn btn-secondary btn-compact" id="btn-edit-this-floor">Floor Info</button>`,
    html: `
      <div class="card card-stack">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="font-weight:700">${escapeHtml(summary.checkedCount)} of ${escapeHtml(summary.totalCountable)} checked</div>
          ${cartBadge}
        </div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style="width:${progressPct}%"></div>
        </div>
        <div class="btn-row">
          <button type="button" class="btn btn-primary" style="flex:2" id="btn-mark-floor-checked">
            Mark Floor Checked
          </button>
          <button type="button" class="btn btn-secondary" style="flex:1" id="btn-fill-all-floor">
            Fill All
          </button>
        </div>
      </div>

      ${pinnedNoteHtml}
      ${machinesSectionHtml}

      ${categoriesHtml || '<div class="card">No items enabled for this floor yet. Open Machines or Floor Info to enable items.</div>'}

      <section class="card card-stack">
        <label class="field-label" for="floor-notes-box">Floor Notes</label>
        <textarea id="floor-notes-box" class="textarea" placeholder="Add notes about keys, cabinet layout, or timing...">${escapeHtml(floor.notes)}</textarea>
        <div id="floor-notes-updated" class="small muted">${escapeHtml(notesLastEdited)}</div>
      </section>
    `,
    bind(root) {
      const editBtn = document.getElementById('btn-edit-this-floor');
      if (editBtn) {
        editBtn.addEventListener('click', () => navigate(`settings-floor:${floor.id}`));
      }

      root.querySelector('#btn-toggle-machines').addEventListener('click', () => {
        if (expandedMachinesByFloor.has(floor.id)) expandedMachinesByFloor.delete(floor.id);
        else expandedMachinesByFloor.add(floor.id);
        rerender();
      });

      root.querySelector('#btn-mark-floor-checked').addEventListener('click', async () => {
        markLocationChecked(state, floor.id, new Date());
        await commit();
        showToast(`${formatLocationTitle(floor)} marked checked`);
        rerender();
      });

      root.querySelector('#btn-fill-all-floor').addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Fill everything to target?',
          message: `Set every counted item on ${formatLocationTitle(floor)} to its full target?`,
          confirmLabel: 'Fill Everything',
          cancelLabel: 'Cancel',
          dangerous: false,
        });
        if (!ok) return;
        fillAllLocationItemsToTarget(state, floor.id, new Date());
        await commit();
        showToast('Floor filled to target');
        rerender();
      });

      const addMachineBtn = root.querySelector('#btn-add-machine');
      if (addMachineBtn) {
        addMachineBtn.addEventListener('click', () => {
          openMachineEditorModal({ state, floor, machine: null, commit, rerender });
        });
      }

      root.querySelectorAll('[data-edit-machine]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const m = floor.machines.find((x) => x.id === btn.dataset.editMachine);
          if (m) openMachineEditorModal({ state, floor, machine: m, commit, rerender });
        });
      });

      // Inline Milk Expiration Date add & delete
      root.querySelectorAll('[data-add-exp]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.addExp);
          if (item) {
            openAddMilkDateModal({
              state,
              floor,
              item,
              now: new Date(),
              commit,
              rerender,
            });
          }
        });
      });

      root.querySelectorAll('[data-del-exp]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const expId = btn.dataset.delExp;
          const exp = floor.expirations.find((x) => x.id === expId);
          const item = exp ? itemMap.get(exp.itemId) : null;
          const ok = await confirmAction({
            title: 'Delete expiration date?',
            message: `Remove ${item ? item.name : 'this'} expiration date (${exp ? formatLocalDate(exp.date) : ''})?`,
            confirmLabel: 'Delete Date',
          });
          if (!ok) return;
          deleteLocationExpiration(state, floor.id, expId);
          await commit();
          showToast('Expiration date deleted');
          rerender();
        });
      });

      // Active +/- steps
      root.querySelectorAll('[data-active-step]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          stepLocationItemCount(state, floor.id, btn.dataset.itemId, Number(btn.dataset.activeStep), new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Reserve +/- steps
      root.querySelectorAll('[data-reserve-step]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          stepLocationReserveCount(state, floor.id, btn.dataset.itemId, Number(btn.dataset.reserveStep), new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Active level buttons
      root.querySelectorAll('[data-active-level]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          setLocationItemCount(state, floor.id, btn.dataset.itemId, Number(btn.dataset.activeLevel), new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Reserve level buttons
      root.querySelectorAll('[data-reserve-level]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          setLocationReserveCount(state, floor.id, btn.dataset.itemId, Number(btn.dataset.reserveLevel), new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Active numeric input (in-place update)
      root.querySelectorAll('[data-active-input]').forEach((input) => {
        input.addEventListener('focus', () => input.select());
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
        });
        input.addEventListener('change', async () => {
          const itemId = input.dataset.activeInput;
          const itemObj = itemMap.get(itemId);
          const cleaned = input.value.trim().replace(/[^0-9.]/g, '');
          const nextCount = cleaned === '' ? null : Number(cleaned);
          setLocationItemCount(state, floor.id, itemId, nextCount, new Date());
          await commit();

          if (itemObj) {
            const entry = getLocationItemEntry(floor, itemObj);
            const status = getItemStockStatus(entry, itemObj);
            input.value = entry.activeCount === null ? '' : formatAmount(entry.activeCount, 'count');
            const card = root.querySelector(`[data-item-card="${CSS.escape(itemId)}"]`);
            const pillWrap = root.querySelector(`[data-status-pill="${CSS.escape(itemId)}"]`);
            const fillBtn = root.querySelector(`[data-fill-item="${CSS.escape(itemId)}"]`);
            if (fillBtn) {
              fillBtn.hidden = entry.activeCount !== null && Math.abs(entry.activeCount - entry.activeTarget) < 0.001;
            }
            if (card && pillWrap) {
              card.classList.remove(
                'status-stripe-red',
                'status-stripe-orange',
                'status-stripe-green',
                'status-stripe-gray'
              );
              card.classList.add(stripeClassForStatus(status));
              pillWrap.innerHTML = statusBadgeHtml(status, entry, itemObj);
            }
          }
          const subtitleEl = document.querySelector('#app-header .header-subtitle');
          if (subtitleEl) {
            subtitleEl.textContent = `Last checked: ${formatLocalDateTime(floor.lastCheckedAt, new Date())}`;
          }
        });
      });

      // Reserve numeric input
      root.querySelectorAll('[data-reserve-input]').forEach((input) => {
        input.addEventListener('focus', () => input.select());
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') input.blur();
        });
        input.addEventListener('change', async () => {
          const itemId = input.dataset.reserveInput;
          const itemObj = itemMap.get(itemId);
          const cleaned = input.value.trim().replace(/[^0-9.]/g, '');
          const nextCount = cleaned === '' ? null : Number(cleaned);
          setLocationReserveCount(state, floor.id, itemId, nextCount, new Date());
          await commit();

          if (itemObj) {
            const entry = getLocationItemEntry(floor, itemObj);
            const resStatus = getReserveStockStatus(entry, itemObj);
            input.value = entry.reserveCount === null ? '' : formatAmount(entry.reserveCount, 'count');
            const resPill = root.querySelector(`[data-reserve-pill="${CSS.escape(itemId)}"]`);
            if (resPill) resPill.innerHTML = reserveBadgeHtml(resStatus);
          }
        });
      });

      // Fill single item to target
      root.querySelectorAll('[data-fill-item]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          fillItemToTarget(state, floor.id, btn.dataset.fillItem, new Date());
          await commit();
          showToast('Filled to target');
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      // Simplified, user-friendly Item Options sheet (tapped from item header)
      root.querySelectorAll('[data-item-options]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const itemId = btn.dataset.itemOptions;
          const item = itemMap.get(itemId);
          if (!item) return;
          const entry = getLocationItemEntry(floor, item);
          const isLevel = item.trackMode === 'level';
          const stepAmt = item.allowHalfSteps ? 0.5 : 1;

          const stepperHtml = (id, label, val) => `
            <div class="field">
              <div class="field-label">${escapeHtml(label)}</div>
              <div class="counter-controls">
                <button type="button" class="step-btn" data-opt-step="${id}" data-delta="${-stepAmt}">−</button>
                <input id="${id}" type="text" inputmode="decimal" class="count-input" value="${val}">
                <button type="button" class="step-btn" data-opt-step="${id}" data-delta="${stepAmt}">+</button>
              </div>
            </div>
          `;

          openModal({
            title: `${item.name} — ${formatLocationTitle(floor)}`,
            bodyHtml: `
              <form id="item-opt-form" class="card-stack">
                <div id="opt-count-settings" class="card-stack" ${entry.alwaysBring || isLevel ? 'hidden' : ''}>
                  ${stepperHtml('opt-target', 'Full target (how many should be here)', entry.activeTarget)}
                  ${stepperHtml('opt-low', 'Low alert when at or below', entry.activeLowAt)}
                </div>

                <label class="switch-row">
                  <div>
                    <div class="field-label">Keep floor Reserve (backup stock)</div>
                    <div class="small muted">Track extra stock stored in a cabinet on this floor.</div>
                  </div>
                  <input id="opt-reserve-on" type="checkbox" class="switch-input" ${entry.reserveEnabled ? 'checked' : ''} ${entry.alwaysBring ? 'disabled' : ''}>
                </label>

                <div id="opt-reserve-thresholds" class="card-stack" ${entry.reserveEnabled && !entry.alwaysBring && !isLevel ? '' : 'hidden'}>
                  ${stepperHtml('opt-res-target', 'Reserve full target', entry.reserveTarget)}
                  ${stepperHtml('opt-res-low', 'Reserve low at or below', entry.reserveLowAt)}
                </div>

                <label class="switch-row" style="padding-top:6px;border-top:1px solid var(--border)">
                  <div>
                    <div class="field-label">Always bring every day</div>
                    <div class="small muted">Skip counting and put on Bring List automatically.</div>
                  </div>
                  <input id="opt-always-bring" type="checkbox" class="switch-input" ${entry.alwaysBring ? 'checked' : ''}>
                </label>

                <div id="opt-always-qty-wrap" ${entry.alwaysBring ? '' : 'hidden'}>
                  ${stepperHtml('opt-always-qty', 'Amount to bring each day', entry.alwaysBringQty)}
                </div>

                <button type="submit" class="btn btn-primary btn-block">Save</button>
                <div class="btn-row">
                  <button type="button" id="opt-clear-counts" class="btn btn-secondary btn-compact" style="flex:1">Reset to Not Counted</button>
                  <button type="button" id="opt-hide-item" class="btn btn-danger btn-compact" style="flex:1">Hide on Floor</button>
                </div>
              </form>
            `,
            onMount(modalRoot, close) {
              const alwaysBox = modalRoot.querySelector('#opt-always-bring');
              const resBox = modalRoot.querySelector('#opt-reserve-on');

              modalRoot.querySelectorAll('[data-opt-step]').forEach((sBtn) => {
                sBtn.addEventListener('click', () => {
                  const targetInput = modalRoot.querySelector(`#${sBtn.dataset.optStep}`);
                  const delta = Number(sBtn.dataset.delta);
                  const cur = Number(targetInput.value) || 0;
                  const min = sBtn.dataset.optStep === 'opt-always-qty' ? 1 : 0;
                  targetInput.value = String(Math.max(min, Math.round((cur + delta) * 10) / 10));
                });
              });

              const syncVisibility = () => {
                modalRoot.querySelector('#opt-always-qty-wrap').hidden = !alwaysBox.checked;
                modalRoot.querySelector('#opt-count-settings').hidden = alwaysBox.checked || isLevel;
                resBox.disabled = alwaysBox.checked;
                modalRoot.querySelector('#opt-reserve-thresholds').hidden =
                  !resBox.checked || alwaysBox.checked || isLevel;
              };

              alwaysBox.addEventListener('change', syncVisibility);
              resBox.addEventListener('change', syncVisibility);

              modalRoot.querySelector('#item-opt-form').addEventListener('submit', async (e) => {
                e.preventDefault();
                setLocationItemConfig(state, floor.id, itemId, {
                  alwaysBring: alwaysBox.checked,
                  alwaysBringQty: Number(modalRoot.querySelector('#opt-always-qty').value) || 1,
                  activeTarget: isLevel ? 1 : Number(modalRoot.querySelector('#opt-target').value),
                  activeLowAt: isLevel ? 0.25 : Number(modalRoot.querySelector('#opt-low').value),
                  reserveEnabled: !alwaysBox.checked && resBox.checked,
                  reserveTarget: isLevel ? 1 : Number(modalRoot.querySelector('#opt-res-target').value),
                  reserveLowAt: isLevel ? 0.25 : Number(modalRoot.querySelector('#opt-res-low').value),
                });
                await commit();
                close();
                showToast('Saved');
                rerender();
              });

              modalRoot.querySelector('#opt-clear-counts').addEventListener('click', async () => {
                setLocationItemCount(state, floor.id, itemId, null, new Date());
                if (entry.reserveEnabled) {
                  setLocationReserveCount(state, floor.id, itemId, null, new Date());
                }
                await commit();
                close();
                showToast('Reset to not counted');
                rerender();
              });

              modalRoot.querySelector('#opt-hide-item').addEventListener('click', async () => {
                if (!floor.disabledItemIds.includes(itemId)) {
                  floor.disabledItemIds.push(itemId);
                }
                await commit();
                close();
                showToast(`${item.name} hidden on this floor`);
                rerender();
              });
            },
          });
        });
      });

      // Floor Notes auto-save
      const notesBox = root.querySelector('#floor-notes-box');
      const notesLabel = root.querySelector('#floor-notes-updated');
      let notesTimer = null;

      const saveNotesNow = async () => {
        floor.notes = notesBox.value;
        floor.notesUpdatedAt = new Date().toISOString();
        notesLabel.textContent = `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, new Date())}`;
        await commit();
      };

      notesBox.addEventListener('input', () => {
        if (notesTimer) clearTimeout(notesTimer);
        notesTimer = setTimeout(saveNotesNow, 300);
      });
      notesBox.addEventListener('blur', () => {
        if (notesTimer) {
          clearTimeout(notesTimer);
          notesTimer = null;
        }
        if (notesBox.value !== floor.notes) {
          saveNotesNow();
        }
      });
    },
  };
}

/**
 * Screen 4: Alerts
 */
export function renderAlertsScreen({ state, now, navigate }) {
  const alerts = computeAlerts(state, now);

  if (alerts.totalCount === 0 && alerts.reserveLow.length === 0) {
    return {
      title: 'Alerts',
      subtitle: 'Calculated fresh now',
      html: `
        <div class="banner banner-green">
          <div class="banner-title">No alerts right now</div>
          <div class="small">All counted items, reserves, and tracked expiration dates look good.</div>
        </div>
      `,
      bind() {},
    };
  }

  const renderGroup = (title, items, variantClass, stripeClass, renderLine) => {
    if (!items.length) return '';
    return `
      <section class="card-stack">
        <h3 class="section-heading">${escapeHtml(title)} (${items.length})</h3>
        ${items
          .map((alert) => {
            const line = renderLine(alert);
            return `
              <button type="button" class="list-row-btn ${variantClass} ${stripeClass}" data-jump-floor="${escapeHtml(alert.location.id)}">
                <div class="list-row-main">
                  <div class="list-row-title">${escapeHtml(formatLocationTitle(alert.location))} — ${escapeHtml(alert.item.name)}</div>
                  <div class="small">${escapeHtml(line)}</div>
                </div>
                <span aria-hidden="true" style="font-size:1.3rem;font-weight:700">›</span>
              </button>
            `;
          })
          .join('')}
      </section>
    `;
  };

  const expiredHtml = renderGroup('Expired', alerts.expired, 'banner-red', 'status-stripe-red', (a) => {
    const extras = [
      formatLocalDate(a.expiration.date),
      a.label,
      a.expiration.fullness || null,
      a.expiration.qty ? `Qty ${a.expiration.qty}` : null,
    ].filter(Boolean);
    return extras.join(' • ');
  });

  const soonHtml = renderGroup(
    `Expiring Soon (within ${state.settings.expiringSoonDays} days)`,
    alerts.expiringSoon,
    'banner-orange',
    'status-stripe-orange',
    (a) => {
      const extras = [
        formatLocalDate(a.expiration.date),
        a.label,
        a.expiration.fullness || null,
        a.expiration.qty ? `Qty ${a.expiration.qty}` : null,
      ].filter(Boolean);
      return extras.join(' • ');
    }
  );

  const outHtml = renderGroup('Out (Active is empty / 0)', alerts.out, 'banner-red', 'status-stripe-red', (a) => {
    if (a.item.trackMode === 'level') return 'Active: Empty';
    return `Active: 0 / Target ${formatAmount(a.entry.activeTarget, 'count')} ${a.item.unit || ''}`.trim();
  });

  const lowHtml = renderGroup('Low (Active)', alerts.low, 'banner-orange', 'status-stripe-orange', (a) => {
    if (a.item.trackMode === 'level') return 'Active: 1/4 or lower';
    return `Active: ${formatAmount(a.entry.activeCount, 'count')} / Target ${formatAmount(a.entry.activeTarget, 'count')} (Low ≤ ${formatAmount(a.entry.activeLowAt, 'count')})`;
  });

  const reserveHtml = renderGroup(
    'Reserve Low / Empty (Separate from Active)',
    alerts.reserveLow,
    'banner-orange',
    'status-stripe-orange',
    (a) => {
      const val =
        a.item.trackMode === 'level'
          ? a.entry.reserveCount === 0
            ? 'Empty'
            : '1/4'
          : `${formatAmount(a.entry.reserveCount, 'count')} / Target ${formatAmount(a.entry.reserveTarget, 'count')}`;
      return `Floor reserve: ${val}`;
    }
  );

  const activeEmptyHtml =
    alerts.totalCount === 0
      ? `<div class="banner banner-green"><div class="banner-title">No Active alerts</div><div class="small">Active counter supplies and dates look fine. Low floor reserves are shown below.</div></div>`
      : '';

  return {
    title: 'Alerts',
    subtitle: `${alerts.totalCount} active • Tap any alert to open floor`,
    html: `${activeEmptyHtml}${expiredHtml}${soonHtml}${outHtml}${lowHtml}${reserveHtml}`,
    bind(root) {
      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
    },
  };
}

/**
 * Screen 5: Bring List
 */
export function renderBringScreen({ state, now, navigate, commit, rerender }) {
  const bring = computeBringList(state, now);

  const fridayNoteHtml = !bring.showFridayReserve
    ? `<div class="card small muted"><strong>Friday reserve refill</strong> shows here on Fridays (or anytime if you turn it on in Settings).</div>`
    : '';

  if (bring.totalLines === 0) {
    return {
      title: 'Bring List',
      subtitle: 'Built from Active/Reserve & Always bring',
      html: `
        <div class="banner banner-green">
          <div class="banner-title">Nothing to bring right now</div>
          <div class="small">Low/Out items and Always Bring items appear here automatically.</div>
        </div>
        ${fridayNoteHtml}
      `,
      bind() {},
    };
  }

  const groupsHtml = bring.groups
    .map((group) => {
      if (group.floors.length === 0) return '';

      const totalsHtml = group.totals.length
        ? group.totals
            .map((tot) => {
              const allPicked = tot.allPickedUp;
              const checkIcon = allPicked ? '✓' : '';
              const unit = tot.item.unit ? ` ${tot.item.unit}` : '';
              const amtLabel = formatAmount(tot.totalFromCart, tot.item.trackMode);
              return `
                <button type="button" class="bring-total-btn${allPicked ? ' is-picked' : ''}" data-toggle-keys="${escapeHtml(tot.keys.join(','))}" data-all-picked="${allPicked ? '1' : '0'}">
                  <span>${escapeHtml(`${amtLabel} ${tot.item.name}`)}<span class="small muted">${escapeHtml(unit)}</span></span>
                  <span class="check-box" aria-hidden="true">${checkIcon}</span>
                </button>
              `;
            })
            .join('')
        : `<div class="small muted">No cart items needed in this group — all refills below come from floor reserves.</div>`;

      const floorsHtml = group.floors
        .map((floorGroup) => {
          const cartBadge = floorGroup.needsCart
            ? `<span class="pill pill-info">${ICONS.cart} Cart</span>`
            : '';

          const rowsHtml = floorGroup.items
            .map((row) => {
              const pickedClass = row.pickedUp ? ' is-picked' : '';
              const mode = row.item.trackMode;
              const unit = row.item.unit ? ` ${row.item.unit}` : '';

              let statusTag = '';
              if (row.isAlwaysBring) statusTag = `<span class="pill pill-info">Always bring</span>`;
              else if (row.isReserveRefill) statusTag = `<span class="pill pill-orange">Reserve refill</span>`;
              else if (row.status === 'out') statusTag = `<span class="pill pill-red">OUT</span>`;
              else statusTag = `<span class="pill pill-orange">LOW</span>`;

              let sourceText = '';
              if (row.isAlwaysBring) {
                sourceText = `Bring ${formatAmount(row.fromCart, 'count')}${unit} from cart`;
              } else if (row.isReserveRefill) {
                sourceText = `Bring ${formatAmount(row.fromCart, mode)}${unit} from cart for reserve (Now ${formatAmount(row.reserveCount, mode)} → ${formatAmount(row.reserveTarget, mode)})`;
              } else if (row.fromReserve > 0 && row.fromCart > 0) {
                sourceText = `Take ${formatAmount(row.fromReserve, mode)} from floor reserve + bring ${formatAmount(row.fromCart, mode)} from cart`;
              } else if (row.fromReserve > 0) {
                sourceText = `Take ${formatAmount(row.fromReserve, mode)} from floor reserve (0 from cart)`;
              } else {
                sourceText = `Bring ${formatAmount(row.fromCart, mode)}${unit} from cart`;
              }

              return `
                <button type="button" class="check-row${pickedClass}" data-toggle-key="${escapeHtml(row.key)}">
                  <span class="check-box" aria-hidden="true">${row.pickedUp ? '✓' : ''}</span>
                  <div class="check-body">
                    <div class="check-title">${escapeHtml(row.item.name)}</div>
                    <div class="small muted">${escapeHtml(sourceText)}</div>
                  </div>
                  ${statusTag}
                </button>
              `;
            })
            .join('');

          return `
            <div class="card card-stack">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn btn-secondary btn-compact" data-jump-floor="${escapeHtml(floorGroup.location.id)}">
                  ${escapeHtml(formatLocationTitle(floorGroup.location))} ›
                </button>
                ${cartBadge}
              </div>
              <div class="card-stack">${rowsHtml}</div>
            </div>
          `;
        })
        .join('');

      return `
        <section class="card-stack">
          <h3 class="section-heading">${escapeHtml(group.label)}</h3>
          <div class="bring-totals-box">
            <div class="small" style="font-weight:700">CART TOTALS (${escapeHtml(group.label.toUpperCase())})</div>
            ${totalsHtml}
          </div>
          ${floorsHtml}
        </section>
      `;
    })
    .join('');

  return {
    title: 'Bring List',
    subtitle: `${bring.remainingLines} remaining • ${bring.pickedUpLines} picked up`,
    html: `
      <div class="btn-row">
        <button type="button" class="btn btn-secondary btn-block" id="btn-clear-picked" ${bring.pickedUpLines === 0 ? 'disabled' : ''}>
          Clear Checked Items (${bring.pickedUpLines})
        </button>
      </div>
      ${groupsHtml}
      ${fridayNoteHtml}
    `,
    bind(root) {
      root.querySelector('#btn-clear-picked').addEventListener('click', async () => {
        state.bringPickedUp = {};
        await commit();
        showToast('Cleared picked-up checkmarks');
        rerender();
      });

      root.querySelectorAll('[data-toggle-key]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const key = btn.dataset.toggleKey;
          if (state.bringPickedUp[key]) delete state.bringPickedUp[key];
          else state.bringPickedUp[key] = true;
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-toggle-keys]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const keys = btn.dataset.toggleKeys.split(',').filter(Boolean);
          const allPicked = btn.dataset.allPicked === '1';
          for (const key of keys) {
            if (allPicked) delete state.bringPickedUp[key];
            else state.bringPickedUp[key] = true;
          }
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
    },
  };
}

/**
 * Screen 6: Cleaning (Floor Daily/Weekly + Repeating Machine Tasks under each floor)
 */
export function renderCleaningScreen({ state, now, commit, rerender }) {
  const activeFloors = state.locations.filter((loc) => loc.active);
  const dailyDoneCount = activeFloors.filter((loc) =>
    isDailyCleanDone(state.cleaning[loc.id], now)
  ).length;
  const showFloorWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);

  const floorSectionsHtml = activeFloors.length
    ? activeFloors
        .map((loc) => {
          const entry = state.cleaning[loc.id];
          const dailyDone = isDailyCleanDone(entry, now);
          const weeklyDone = isWeeklyCleanDone(entry, now);

          const dailyRow = `
            <button type="button" class="check-row${dailyDone ? ' is-checked' : ''}" data-daily-floor="${escapeHtml(loc.id)}">
              <span class="check-box" aria-hidden="true">${dailyDone ? '✓' : ''}</span>
              <div class="check-body">
                <div class="check-title">Floor daily clean</div>
                <div class="small muted">Last done: ${escapeHtml(entry?.lastDailyAt ? formatLocalDateTime(entry.lastDailyAt, now) : 'Never')}</div>
              </div>
              <span class="pill ${dailyDone ? 'pill-green' : 'pill-gray'}">${dailyDone ? 'Done' : 'To do'}</span>
            </button>
          `;

          const weeklyRow = showFloorWeekly
            ? `
              <button type="button" class="check-row${weeklyDone ? ' is-checked' : ''}" data-weekly-floor="${escapeHtml(loc.id)}">
                <span class="check-box" aria-hidden="true">${weeklyDone ? '✓' : ''}</span>
                <div class="check-body">
                  <div class="check-title">Floor weekly deep clean</div>
                  <div class="small muted">Last done: ${escapeHtml(entry?.lastWeeklyAt ? formatLocalDateTime(entry.lastWeeklyAt, now) : 'Never')}</div>
                </div>
                <span class="pill ${weeklyDone ? 'pill-green' : 'pill-gray'}">${weeklyDone ? 'Done' : 'To do'}</span>
              </button>
            `
            : '';

          const machineRows = [];
          for (const machine of loc.machines || []) {
            for (const task of machine.tasks || []) {
              if (!shouldShowMachineTask(task, now, state.settings.alwaysShowWeeklyClean)) continue;
              const done = isMachineTaskDone(task, now);
              const schedText =
                task.schedule === 'twice_daily'
                  ? 'Every 12h'
                  : task.schedule === 'weekly'
                  ? `Weekly (${getWeekdayName(task.weeklyDay)})`
                  : 'Daily';
              const minText = task.minutes ? ` • ${task.minutes} min` : '';
              const lastText = task.lastDoneAt ? formatLocalDateTime(task.lastDoneAt, now) : 'Never';

              machineRows.push(`
                <button type="button" class="check-row${done ? ' is-checked' : ''}" data-machine-task="${escapeHtml(loc.id)}::${escapeHtml(machine.id)}::${escapeHtml(task.id)}">
                  <span class="check-box" aria-hidden="true">${done ? '✓' : ''}</span>
                  <div class="check-body">
                    <div class="check-title">${escapeHtml(machine.name)} — ${escapeHtml(task.name)}</div>
                    <div class="small muted">${escapeHtml(schedText + minText)} • Last done: ${escapeHtml(lastText)}</div>
                  </div>
                  <span class="pill ${done ? 'pill-green' : 'pill-gray'}">${done ? 'Done' : 'To do'}</span>
                </button>
              `);
            }
          }

          return `
            <section class="card card-stack">
              <div style="font-weight:800;font-size:1.08rem">${escapeHtml(formatLocationTitle(loc))}</div>
              ${dailyRow}
              ${weeklyRow}
              ${machineRows.join('')}
            </section>
          `;
        })
        .join('')
    : `<div class="card">No active floors.</div>`;

  const weeklyNoteHtml = !showFloorWeekly
    ? `<div class="card small muted">Weekly floor deep cleans and Friday machine tasks appear on Fridays (or turn on "Show weekly cleaning every day" in Settings).</div>`
    : '';

  return {
    title: 'Cleaning',
    subtitle: `${dailyDoneCount} of ${activeFloors.length} floors cleaned today`,
    html: `
      <div class="small muted">Daily tasks reset at local midnight. Twice-daily machine tasks reset every 12 hours. Weekly tasks reset Monday.</div>
      ${floorSectionsHtml}
      ${weeklyNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-daily-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleDailyClean(state, btn.dataset.dailyFloor, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-weekly-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleWeeklyClean(state, btn.dataset.weeklyFloor, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-machine-task]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, machId, taskId] = btn.dataset.machineTask.split('::');
          toggleMachineTask(state, locId, machId, taskId, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
    },
  };
}
