import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  formatWorkdayHeading,
  getDefaultRunId,
  getLocalDateString,
  isAfterWorkdayReset,
  isFinishingCleanDone,
  isFruitCheckDone,
  isMorningCleanDone,
  isWeeklyCleanDone,
  parseFlexibleDateInput,
  shouldShowWeeklyClean,
} from './dates.js';
import {
  addFloorReminder,
  addLocationExpiration,
  applyQuickLogCommand,
  buildCategoryMap,
  buildItemMap,
  checkAllWeeklyEspressoSupplies,
  computeAlerts,
  computeBringList,
  deleteFloorReminder,
  deleteLocationExpiration,
  fillAllLocationItemsToTarget,
  fillItemToTarget,
  formatAmount,
  formatLocationTitle,
  getFloorEspressoPowderSchedule,
  getFloorFinishCheck,
  getFloorRunningTimers,
  getFloorRunStatus,
  getItemStockStatus,
  getLocationItemEntry,
  getLocationStatusSummary,
  getNextActiveFloor,
  getRecommendedResumeFloor,
  getReserveStockStatus,
  getRouteProgressSummary,
  getSortedChecklistItems,
  getSortedFloorReminders,
  getSupplyChecklistStatus,
  getSupplyEffectiveSchedule,
  getUrgencyMeta,
  isEspressoOrPowderItem,
  isItemAlertSnoozed,
  isItemEnabledOnLocation,
  markBringLineDelivered,
  markLocationChecked,
  setFloorReminderPriority,
  setFloorRunStatus,
  setLocationItemConfig,
  setLocationItemCount,
  setLocationReserveCount,
  setSupplyPriority,
  snoozeLowAlertUntilNextDay,
  startFloorCleanTimer,
  stepLocationItemCount,
  stepLocationReserveCount,
  toggleFinishingClean,
  toggleFloorReminderDone,
  toggleFruitCheck,
  toggleMorningClean,
  toggleSupplyChecked,
  toggleWeeklyClean,
  touchFloorInProgress,
  undoBringLineDelivered,
  undoQuickLogEntry,
  unsnoozeLowAlert,
} from './logic.js';
import { getMilkGraphicHtml, getSnackGraphicHtml, getSnackPhotoKey } from './milk-art.js';
import {
  FULLNESS_OPTIONS,
  LEVEL_STEPS,
  RUN_TYPES,
  URGENCY_LEVELS,
} from './seed-data.js';
import {
  confirmAction,
  escapeHtml,
  ICONS,
  openModal,
  showToast,
  showToastWithAction,
} from './ui-helpers.js';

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

const floorFilterById = new Map();
const expandedEspressoFloorIds = new Set();
let lastQuickLogFeedback = null;

async function submitQuickLogWithConfirm({
  state,
  rawText,
  defaultLocationId = null,
  commit,
  rerender,
  onSuccess = null,
  onError = null,
}) {
  const tryApply = async (forceLargeQty) => {
    const result = applyQuickLogCommand(state, rawText, new Date(), {
      defaultLocationId,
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
    lastQuickLogFeedback = null;
    await commit();
    if (onSuccess) onSuccess(result);
    else {
      showToastWithAction(result.message, 'Undo', async () => {
        if (undoQuickLogEntry(state, result.entry.id)) {
          await commit();
          rerender();
          showToast('Undone');
        }
      });
    }
    rerender();
  } else if (onError) {
    onError(result.message);
  } else {
    showToast(result.message);
  }
}

function supplyStatusBadgeHtml(status, entry, isWeekly = false) {
  if (status === 'now') return `<span class="pill pill-red">Needed now</span>`;
  if (status === 'next') return `<span class="pill pill-orange">Next run</span>`;
  if (status === 'wait') return `<span class="pill pill-blue">Can wait</span>`;
  if (status === 'ok') {
    return `<span class="pill pill-green">${isWeekly ? 'Checked this week ✓' : 'Checked ✓'}</span>`;
  }
  if (status === 'always_bring') {
    return `<span class="pill pill-blue">Every day (${escapeHtml(formatAmount(entry.alwaysBringQty, 'count'))})</span>`;
  }
  return `<span class="pill pill-gray">To check</span>`;
}

function reminderPriorityBadgeHtml(rem) {
  if (rem.done) return `<span class="pill pill-green">Done ✓</span>`;
  if (rem.priority === 'now') return `<span class="pill pill-red">Needed now</span>`;
  if (rem.priority === 'wait') return `<span class="pill pill-blue">Can wait</span>`;
  return `<span class="pill pill-orange">Next run</span>`;
}

function openAddReminderModal({ state, floor, commit, rerender }) {
  let chosenPriority = 'next';

  const bodyHtml = `
    <form id="add-rem-form" class="card-stack">
      <div class="field">
        <label class="field-label" for="rem-text">What is needed or reminder?</label>
        <input id="rem-text" type="text" class="input" required placeholder="e.g. Check banana basket or Wipe counter">
      </div>
      <div class="field">
        <div class="field-label">Priority level</div>
        <div class="priority-choice-stack">
          ${URGENCY_LEVELS.map(
            (u) => `
              <button type="button" class="priority-choice-btn tone-${u.tone}" data-rem-prio="${u.id}">
                <span>${escapeHtml(u.label)}</span>
                <span>${chosenPriority === u.id ? '● Selected' : 'Tap'}</span>
              </button>
            `
          ).join('')}
        </div>
      </div>
      <button type="submit" class="btn btn-primary btn-block">Save Reminder</button>
    </form>
  `;

  openModal({
    title: `Add Reminder — ${formatLocationTitle(floor)}`,
    bodyHtml,
    onMount(modalRoot, close) {
      const textInp = modalRoot.querySelector('#rem-text');
      modalRoot.querySelectorAll('[data-rem-prio]').forEach((btn) => {
        btn.addEventListener('click', () => {
          chosenPriority = btn.dataset.remPrio;
          modalRoot.querySelectorAll('[data-rem-prio]').forEach((b) => {
            const active = b.dataset.remPrio === chosenPriority;
            b.querySelector('span:last-child').textContent = active ? '● Selected' : 'Tap';
          });
        });
      });
      modalRoot.querySelector('#add-rem-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const txt = textInp.value.trim();
        if (!txt) return;
        addFloorReminder(state, floor.id, txt, chosenPriority, new Date());
        await commit();
        close();
        showToast('Reminder added');
        rerender();
      });
      setTimeout(() => textInp.focus(), 60);
    },
  });
}

function openReminderMenuModal({ state, floor, reminder, commit, rerender }) {
  openModal({
    title: reminder.text,
    bodyHtml: `
      <div class="card-stack">
        <div class="small muted">Choose urgency for ${escapeHtml(formatLocationTitle(floor))}</div>
        <div class="priority-choice-stack">
          ${URGENCY_LEVELS.map(
            (u) => `
              <button type="button" class="priority-choice-btn tone-${u.tone}" data-pick-rem-prio="${u.id}">
                <span>${escapeHtml(u.label)}</span>
                <span>${reminder.priority === u.id && !reminder.done ? '✓' : ''}</span>
              </button>
            `
          ).join('')}
          <button type="button" class="priority-choice-btn tone-green" id="rm-mark-done">
            <span>${reminder.done ? 'Reopen Reminder' : 'Mark Done ✓'}</span>
            <span></span>
          </button>
        </div>
        <button type="button" class="btn btn-danger btn-block" id="rm-delete">Delete Reminder</button>
      </div>
    `,
    onMount(modalRoot, close) {
      modalRoot.querySelectorAll('[data-pick-rem-prio]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          setFloorReminderPriority(state, floor.id, reminder.id, btn.dataset.pickRemPrio);
          reminder.done = false;
          reminder.doneAt = null;
          await commit();
          close();
          showToast('Priority updated');
          rerender();
        });
      });
      modalRoot.querySelector('#rm-mark-done').addEventListener('click', async () => {
        toggleFloorReminderDone(state, floor.id, reminder.id, new Date());
        await commit();
        close();
        rerender();
      });
      modalRoot.querySelector('#rm-delete').addEventListener('click', async () => {
        const ok = await confirmAction({
          title: 'Delete reminder?',
          message: `Remove "${reminder.text}" from ${formatLocationTitle(floor)}?`,
          confirmLabel: 'Delete',
        });
        if (!ok) return;
        deleteFloorReminder(state, floor.id, reminder.id);
        await commit();
        close();
        showToast('Reminder deleted');
        rerender();
      });
    },
  });
}

function getRunMeta(runId) {
  return RUN_TYPES.find((r) => r.id === runId) || RUN_TYPES[0];
}

function renderRunSwitcherHtml(activeRun = 'morning') {
  return `
    <div class="run-switcher" role="tablist" aria-label="Daily run">
      ${RUN_TYPES.map(
        (run) => `
          <button
            type="button"
            role="tab"
            aria-selected="${activeRun === run.id ? 'true' : 'false'}"
            class="run-pill${activeRun === run.id ? ' is-active' : ''}"
            data-select-run="${escapeHtml(run.id)}"
          >${escapeHtml(run.label)}</button>
        `
      ).join('')}
    </div>
  `;
}

function renderTimerBadgeHtml(timer, includeFloorName = '') {
  const prefix = includeFloorName ? `${includeFloorName}: ` : '';
  if (timer.isReady) {
    return `<span class="timer-pill is-ready">${escapeHtml(prefix)}Timer ready — tap Done</span>`;
  }
  return `<span class="timer-pill">${escapeHtml(prefix)}${timer.remainingMinutes}m left (ready ${escapeHtml(timer.readyTimeLabel)})</span>`;
}

function openAddMilkDateModal({
  state,
  floor,
  item,
  now,
  activeRun = getDefaultRunId(now),
  commit,
  rerender,
}) {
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
          <div class="date-input-combo">
            <input
              id="md-date-input"
              type="text"
              class="input"
              required
              value="${escapeHtml(getLocalDateString(now))}"
              placeholder="12/24, 12-24-26, Dec 24, or 2026-12-24"
            >
            <label class="btn btn-secondary btn-compact date-calendar-btn" for="md-date-picker" title="Open calendar">
              <span aria-hidden="true">📅</span>
              <input id="md-date-picker" type="date" aria-label="Pick expiration date from calendar" value="${escapeHtml(getLocalDateString(now))}">
            </label>
          </div>
          <div id="md-date-preview" class="small muted"></div>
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
      const pickerInput = modalRoot.querySelector('#md-date-picker');
      const datePreview = modalRoot.querySelector('#md-date-preview');
      const pctWrap = modalRoot.querySelector('#md-pct-wrap');
      const pctInput = modalRoot.querySelector('#md-pct-input');

      const refreshDatePreview = () => {
        const iso = parseFlexibleDateInput(dateInput.value, new Date());
        if (iso) {
          datePreview.style.color = '';
          datePreview.textContent = `Saves as: ${formatLocalDate(iso)}`;
          pickerInput.value = iso;
        } else {
          datePreview.style.color = 'var(--red)';
          datePreview.textContent = 'Try 12/24, 12/24/26, Dec 24, or tap 📅';
        }
      };
      refreshDatePreview();

      dateInput.addEventListener('input', () => {
        modalRoot.querySelectorAll('[data-quick-date]').forEach((b) => b.classList.remove('is-active'));
        refreshDatePreview();
      });

      pickerInput.addEventListener('change', () => {
        if (pickerInput.value) {
          dateInput.value = pickerInput.value;
          modalRoot.querySelectorAll('[data-quick-date]').forEach((b) => b.classList.remove('is-active'));
          refreshDatePreview();
        }
      });

      modalRoot.querySelectorAll('[data-quick-date]').forEach((btn) => {
        btn.addEventListener('click', () => {
          dateInput.value = btn.dataset.quickDate;
          modalRoot.querySelectorAll('[data-quick-date]').forEach((b) => b.classList.remove('is-active'));
          btn.classList.add('is-active');
          refreshDatePreview();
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
        const dateVal = parseFlexibleDateInput(dateInput.value, new Date());
        if (!dateVal) {
          showToast('Enter a date like 12/24, Dec 24, or tap the calendar');
          return;
        }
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
        touchFloorInProgress(state, floor.id, activeRun, new Date());
        await commit();
        close();
        showToast('Expiration date saved');
        rerender();
      });
    },
  });
}

function openItemOptionsModal({ state, floor, item, commit, rerender }) {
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
        setLocationItemConfig(state, floor.id, item.id, {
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
        setLocationItemCount(state, floor.id, item.id, null, new Date());
        if (entry.reserveEnabled) {
          setLocationReserveCount(state, floor.id, item.id, null, new Date());
        }
        await commit();
        close();
        showToast('Reset to not counted');
        rerender();
      });

      modalRoot.querySelector('#opt-hide-item').addEventListener('click', async () => {
        if (!floor.disabledItemIds.includes(item.id)) {
          floor.disabledItemIds.push(item.id);
        }
        await commit();
        close();
        showToast(`${item.name} hidden on this floor`);
        rerender();
      });
    },
  });
}

/**
 * Clean tap-to-open Milk Menu (replaces bulky stacked cards on floor screens).
 */
function openMilkMenuModal({ state, floor, item, activeRun, commit, rerender }) {
  const expiringSoonDays = state.settings.expiringSoonDays;

  const renderModalHtml = () => {
    const now = new Date();
    const entry = getLocationItemEntry(floor, item);
    const status = getItemStockStatus(entry, item);
    const isSnoozed = isItemAlertSnoozed(entry, now);
    const displayVal = entry.activeCount === null ? '' : formatAmount(entry.activeCount, 'count');
    const itemExps = floor.expirations.filter((exp) => exp.itemId === item.id);

    const expRowsHtml = itemExps.length
      ? itemExps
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
                <button type="button" class="date-del-x" data-mm-del-exp="${escapeHtml(exp.id)}" aria-label="Delete ${escapeHtml(item.name)} date">×</button>
              </div>
            `;
          })
          .join('')
      : `<div class="small muted">No expiration dates saved yet.</div>`;

    const snoozeSectionHtml =
      status === 'low'
        ? isSnoozed
          ? `
            <div class="banner banner-info" style="padding:10px 12px">
              <div class="small" style="font-weight:700">Alert skipped until next day</div>
              <div class="small muted">You will be alerted again tomorrow if still low.</div>
              <button type="button" class="btn btn-secondary btn-compact" id="mm-unskip-alert">Bring Back Alert</button>
            </div>
          `
          : `
            <button type="button" class="btn btn-secondary btn-block" id="mm-skip-alert">
              Skip Low Alert til Tomorrow
            </button>
          `
        : '';

    const reserveQuickHtml = entry.reserveEnabled
      ? `
        <div class="reserve-box">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
            <span class="stock-sub-label" style="margin:0">Reserve (target ${escapeHtml(formatAmount(entry.reserveTarget, 'count'))})</span>
            ${reserveBadgeHtml(getReserveStockStatus(entry, item))}
          </div>
          <div class="counter-controls">
            <button type="button" class="step-btn" id="mm-res-minus">−</button>
            <input type="text" inputmode="decimal" class="count-input" id="mm-res-input" value="${escapeHtml(entry.reserveCount === null ? '' : formatAmount(entry.reserveCount, 'count'))}" placeholder="—">
            <button type="button" class="step-btn" id="mm-res-plus">+</button>
          </div>
        </div>
      `
      : '';

    return `
      <div class="card-stack">
        <div style="display:flex;align-items:center;gap:12px">
          ${getMilkGraphicHtml(item, 52)}
          <div style="flex:1;min-width:0">
            <div style="font-weight:800;font-size:1.1rem">${escapeHtml(item.name)}</div>
            <div class="small muted">${escapeHtml(item.unit || 'jugs')} • Target ${escapeHtml(formatAmount(entry.activeTarget, 'count'))}</div>
          </div>
          ${statusBadgeHtml(status, entry, item)}
        </div>

        <div class="card card-stack" style="padding:12px">
          <div class="small" style="font-weight:700">How many are here now?</div>
          <div class="counter-controls">
            <button type="button" class="step-btn" id="mm-minus" aria-label="Decrease ${escapeHtml(item.name)}">−</button>
            <input type="text" inputmode="decimal" class="count-input" id="mm-input" value="${escapeHtml(displayVal)}" placeholder="—" aria-label="Active count for ${escapeHtml(item.name)}">
            <button type="button" class="step-btn" id="mm-plus" aria-label="Increase ${escapeHtml(item.name)}">+</button>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="mm-out">Out (0)</button>
            <button type="button" class="btn btn-primary btn-compact" style="flex:1.4" id="mm-full">Full (${escapeHtml(formatAmount(entry.activeTarget, 'count'))}) ✓</button>
          </div>
        </div>

        ${snoozeSectionHtml}
        ${reserveQuickHtml}

        <div class="milk-dates-strip">
          <div class="milk-dates-head">
            <span class="small" style="font-weight:700">Expiration Dates</span>
            <button type="button" class="date-add-btn" id="mm-add-date">+ Add date</button>
          </div>
          ${expRowsHtml}
        </div>

        <div class="btn-row" style="padding-top:4px">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="mm-more-opts">Options & Reserve ›</button>
          <button type="button" class="btn btn-primary btn-compact" style="flex:1" id="mm-done">Done</button>
        </div>
      </div>
    `;
  };

  openModal({
    title: `${item.name} — ${formatLocationTitle(floor)}`,
    bodyHtml: renderModalHtml(),
    onMount(modalRoot, close) {
      const refreshAll = async (toastMsg = null) => {
        touchFloorInProgress(state, floor.id, activeRun, new Date());
        await commit();
        rerender();
        modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
        bindBody();
        if (toastMsg) showToast(toastMsg);
      };

      const bindBody = () => {
        modalRoot.querySelector('#mm-minus').addEventListener('click', async () => {
          stepLocationItemCount(state, floor.id, item.id, -1, new Date());
          await refreshAll();
        });
        modalRoot.querySelector('#mm-plus').addEventListener('click', async () => {
          stepLocationItemCount(state, floor.id, item.id, 1, new Date());
          await refreshAll();
        });
        modalRoot.querySelector('#mm-out').addEventListener('click', async () => {
          setLocationItemCount(state, floor.id, item.id, 0, new Date());
          await refreshAll();
        });
        modalRoot.querySelector('#mm-full').addEventListener('click', async () => {
          fillItemToTarget(state, floor.id, item.id, new Date());
          await refreshAll('Set to full');
        });

        const countInp = modalRoot.querySelector('#mm-input');
        countInp.addEventListener('focus', () => countInp.select());
        countInp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') countInp.blur();
        });
        countInp.addEventListener('change', async () => {
          const cleaned = countInp.value.trim().replace(/[^0-9.]/g, '');
          const nextVal = cleaned === '' ? null : Number(cleaned);
          setLocationItemCount(state, floor.id, item.id, nextVal, new Date());
          await refreshAll();
        });

        const skipBtn = modalRoot.querySelector('#mm-skip-alert');
        if (skipBtn) {
          skipBtn.addEventListener('click', async () => {
            snoozeLowAlertUntilNextDay(state, floor.id, item.id, new Date());
            await commit();
            rerender();
            modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
            bindBody();
            showToast('Skipped alert until next day');
          });
        }

        const unskipBtn = modalRoot.querySelector('#mm-unskip-alert');
        if (unskipBtn) {
          unskipBtn.addEventListener('click', async () => {
            unsnoozeLowAlert(state, floor.id, item.id);
            await commit();
            rerender();
            modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
            bindBody();
            showToast('Low alert restored');
          });
        }

        const resMinus = modalRoot.querySelector('#mm-res-minus');
        const resPlus = modalRoot.querySelector('#mm-res-plus');
        const resInp = modalRoot.querySelector('#mm-res-input');
        if (resMinus && resPlus && resInp) {
          resMinus.addEventListener('click', async () => {
            stepLocationReserveCount(state, floor.id, item.id, -1, new Date());
            await refreshAll();
          });
          resPlus.addEventListener('click', async () => {
            stepLocationReserveCount(state, floor.id, item.id, 1, new Date());
            await refreshAll();
          });
          resInp.addEventListener('change', async () => {
            const cleaned = resInp.value.trim().replace(/[^0-9.]/g, '');
            const nextVal = cleaned === '' ? null : Number(cleaned);
            setLocationReserveCount(state, floor.id, item.id, nextVal, new Date());
            await refreshAll();
          });
        }

        modalRoot.querySelector('#mm-add-date').addEventListener('click', () => {
          close();
          openAddMilkDateModal({
            state,
            floor,
            item,
            now: new Date(),
            activeRun,
            commit,
            rerender,
          });
        });

        modalRoot.querySelectorAll('[data-mm-del-exp]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const expId = btn.dataset.mmDelExp;
            const exp = floor.expirations.find((x) => x.id === expId);
            const ok = await confirmAction({
              title: 'Delete expiration date?',
              message: `Remove ${item.name} expiration date (${exp ? formatLocalDate(exp.date) : ''})?`,
              confirmLabel: 'Delete Date',
            });
            if (!ok) return;
            deleteLocationExpiration(state, floor.id, expId);
            touchFloorInProgress(state, floor.id, activeRun, new Date());
            await commit();
            rerender();
            showToast('Expiration date deleted');
          });
        });

        modalRoot.querySelector('#mm-more-opts').addEventListener('click', () => {
          close();
          openItemOptionsModal({ state, floor, item, commit, rerender });
        });

        modalRoot.querySelector('#mm-done').addEventListener('click', () => close());
      };

      bindBody();
    },
  });
}

/**
 * Fast Priority Checklist Modal for non-milk coffee & pantry supplies.
 */
function openSupplyMenuModal({ state, floor, item, activeRun, commit, rerender }) {
  const sched = getSupplyEffectiveSchedule(floor, item);
  const isWeekly = sched === 'weekly';
  const scheduleNote =
    isWeekly
      ? 'Big containers • Checked weekly (resets Sunday 3 PM)'
      : sched === 'last_run'
      ? 'Usually checked on Last run (12:00 PM)'
      : '';

  const renderModalHtml = () => {
    const now = new Date();
    const entry = getLocationItemEntry(floor, item);
    const cStatus = getSupplyChecklistStatus(entry, item, now, { location: floor });

    return `
      <div class="card-stack">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div class="small muted">${escapeHtml(item.unit || 'supplies')}</div>
          ${supplyStatusBadgeHtml(cStatus, entry, isWeekly)}
        </div>
        ${scheduleNote ? `<div class="small muted">${escapeHtml(scheduleNote)}</div>` : ''}

        <div class="priority-choice-stack">
          ${URGENCY_LEVELS.map(
            (u) => `
              <button type="button" class="priority-choice-btn tone-${u.tone}" data-sup-prio="${u.id}">
                <span>${escapeHtml(u.label)}</span>
                <span>${cStatus === u.id ? '✓' : ''}</span>
              </button>
            `
          ).join('')}
          <button type="button" class="priority-choice-btn tone-green" data-sup-prio="ok">
            <span>${isWeekly ? 'Checked this week ✓' : 'Checked / Stocked ✓'}</span>
            <span>${cStatus === 'ok' ? '✓' : ''}</span>
          </button>
        </div>

        <label class="switch-row" style="padding-top:6px;border-top:1px solid var(--border)">
          <div>
            <div class="field-label">Always bring every day</div>
            <div class="small muted">Put on Bring List daily even without flagging.</div>
          </div>
          <input type="checkbox" class="switch-input" id="sm-always-bring" ${entry.alwaysBring ? 'checked' : ''}>
        </label>

        <div class="btn-row">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sm-clear-status">Reset Check</button>
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sm-hide-floor">Hide Here</button>
        </div>
      </div>
    `;
  };

  openModal({
    title: `${item.name} — ${formatLocationTitle(floor)}`,
    bodyHtml: renderModalHtml(),
    onMount(modalRoot, close) {
      modalRoot.querySelectorAll('[data-sup-prio]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const prio = btn.dataset.supPrio;
          const nowClick = new Date();
          setSupplyPriority(state, floor.id, item.id, prio, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          close();
          showToast(`${item.name}: ${getUrgencyMeta(prio).label}`);
          rerender();
        });
      });

      modalRoot.querySelector('#sm-always-bring').addEventListener('change', async (e) => {
        setLocationItemConfig(state, floor.id, item.id, { alwaysBring: Boolean(e.target.checked) });
        await commit();
        showToast(e.target.checked ? 'Added to daily Always Bring' : 'Always Bring turned off');
        rerender();
      });

      modalRoot.querySelector('#sm-clear-status').addEventListener('click', async () => {
        setSupplyPriority(state, floor.id, item.id, null, new Date());
        await commit();
        close();
        showToast('Reset to unchecked');
        rerender();
      });

      modalRoot.querySelector('#sm-hide-floor').addEventListener('click', async () => {
        if (!floor.disabledItemIds.includes(item.id)) {
          floor.disabledItemIds.push(item.id);
        }
        floor.enabledItemIds = (floor.enabledItemIds || []).filter((id) => id !== item.id);
        await commit();
        close();
        showToast(`${item.name} hidden on this floor`);
        rerender();
      });
    },
  });
}

/**
 * Screen 1: Home (Walk Focus + Offline Quick Log Chat Box; Backup alert moved to Settings)
 */
export function renderHomeScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
  commit,
  rerender,
}) {
  const alerts = computeAlerts(state, now);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const progress = getRouteProgressSummary(state, activeRun, now);
  const resumeFloor = getRecommendedResumeFloor(state, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const after3Pm = isAfterWorkdayReset(now);

  const activeTimerBadges = [];
  for (const loc of activeFloors) {
    for (const timer of getFloorRunningTimers(loc, now, state)) {
      activeTimerBadges.push({ loc, timer });
    }
  }
  const readyTimer = activeTimerBadges.find((x) => x.timer.isReady) || null;
  const runningTimer = activeTimerBadges[0] || null;

  const progressPct =
    progress.totalActive > 0
      ? Math.round((progress.doneCount / progress.totalActive) * 100)
      : 0;

  let walkHeadline = 'All floors active';
  let walkCtaLabel = 'Open Floors';
  if (resumeFloor) {
    const resumeStatus = getFloorRunStatus(state, resumeFloor.id, activeRun, now);
    const hasReadyOnResume = getFloorRunningTimers(resumeFloor, now, state).some((t) => t.isReady);
    if (progress.totalActive > 0 && progress.doneCount >= progress.totalActive) {
      walkHeadline = `${runMeta.shortLabel} walk complete!`;
      walkCtaLabel = `Review ${formatLocationTitle(resumeFloor)}`;
    } else if (hasReadyOnResume) {
      walkHeadline = `${formatLocationTitle(resumeFloor)} timer finished`;
      walkCtaLabel = `Return to ${formatLocationTitle(resumeFloor)} →`;
    } else if (resumeStatus === 'in_progress') {
      walkHeadline = `${formatLocationTitle(resumeFloor)} in progress`;
      walkCtaLabel = `Continue ${formatLocationTitle(resumeFloor)} →`;
    } else if (after3Pm) {
      walkHeadline = `Start with ${formatLocationTitle(resumeFloor)}`;
      walkCtaLabel = `Prep Tomorrow: ${formatLocationTitle(resumeFloor)} →`;
    } else if (progress.doneCount === 0 && progress.inProgressCount === 0) {
      walkHeadline = `First stop: ${formatLocationTitle(resumeFloor)}`;
      walkCtaLabel = `Start Walk: ${formatLocationTitle(resumeFloor)} →`;
    } else {
      walkHeadline = `Next: ${formatLocationTitle(resumeFloor)}`;
      walkCtaLabel = `Next Floor: ${formatLocationTitle(resumeFloor)} →`;
    }
  }

  const after3BannerHtml = after3Pm
    ? `<div class="workday-banner" data-testid="after3-banner">After 3:00 PM • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>`
    : '';

  const timerAlertHtml = readyTimer
    ? `
      <button type="button" class="banner banner-green" style="text-align:left" data-open-floor="${escapeHtml(readyTimer.loc.id)}">
        <div class="banner-title">${escapeHtml(formatLocationTitle(readyTimer.loc))}: ${escapeHtml(readyTimer.timer.name)} ready!</div>
        <div class="small">Tap to go back and finish.</div>
      </button>
    `
    : runningTimer
    ? `
      <button type="button" class="banner banner-info" style="text-align:left" data-open-floor="${escapeHtml(runningTimer.loc.id)}">
        <div class="banner-title">${escapeHtml(formatLocationTitle(runningTimer.loc))} cleaning • ${runningTimer.timer.remainingMinutes} min left</div>
        <div class="small">Ready at ${escapeHtml(runningTimer.timer.readyTimeLabel)}.</div>
      </button>
    `
    : '';

  const hasRedAlerts =
    alerts.expired.length > 0 ||
    alerts.out.length > 0 ||
    (alerts.checklistNow || []).length > 0 ||
    (alerts.remindersNow || []).length > 0;

  let alertCardClass = 'banner banner-green';
  let alertHeadline = 'All clear — no alerts';
  if (alerts.totalCount > 0) {
    alertHeadline = `${alerts.totalCount} ${alerts.totalCount === 1 ? 'alert' : 'alerts'} to check`;
    alertCardClass = hasRedAlerts ? 'banner banner-red' : 'banner banner-orange';
  } else if (alerts.waitCount > 0) {
    alertHeadline = `${alerts.waitCount} low-priority "Can wait" ${alerts.waitCount === 1 ? 'note' : 'notes'}`;
    alertCardClass = 'banner banner-info';
  }

  const quickHistory = (state.quickLog || []).slice(0, 3);
  const errBannerHtml = lastQuickLogFeedback
    ? `<div class="quick-log-msg is-err"><div class="small">${escapeHtml(lastQuickLogFeedback)}</div></div>`
    : '';
  const historyHtml = quickHistory.length
    ? `
      <div class="quick-log-feed" data-testid="quick-log-feed">
        ${quickHistory
          .map(
            (q) => `
              <div class="quick-log-msg ${q.undone ? 'is-undone' : 'is-ok'}">
                <div class="quick-log-you">You: "${escapeHtml(q.text)}"</div>
                <div class="quick-log-reply">${escapeHtml(q.undone ? `Undone — ${q.reply}` : q.reply)}</div>
                <div class="quick-log-actions">
                  ${q.locationId ? `<button type="button" class="btn btn-secondary btn-compact" data-open-floor="${escapeHtml(q.locationId)}">Open Floor ›</button>` : ''}
                  ${!q.undone ? `<button type="button" class="btn btn-secondary btn-compact" data-undo-qlog="${escapeHtml(q.id)}">Undo</button>` : ''}
                </div>
              </div>
            `
          )
          .join('')}
      </div>
    `
    : `
      <div class="quick-log-examples">
        <button type="button" class="quick-example-chip" data-qlog-example="replaced whole milk in 27">Try: "replaced whole milk in 27"</button>
        <button type="button" class="quick-example-chip" data-qlog-example="coconut 12/24 in 2140">Try: "coconut 12/24 in 2140"</button>
      </div>
    `;

  return {
    title: 'Pantry Route',
    subtitle: '',
    html: `
      <div class="home-date">${escapeHtml(formatTodayHeading(now))}</div>

      ${after3BannerHtml}
      ${renderRunSwitcherHtml(activeRun)}
      ${timerAlertHtml}

      <section class="walk-hero-card" data-testid="route-hero">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div class="small muted" style="font-weight:700">${escapeHtml(runMeta.label.toUpperCase())}</div>
          <span class="pill ${progress.doneCount >= progress.totalActive && progress.totalActive > 0 ? 'pill-green' : progress.inProgressCount > 0 ? 'pill-info' : 'pill-gray'}">
            ${progress.doneCount} / ${progress.totalActive} done
          </span>
        </div>
        <div class="walk-hero-floor">${escapeHtml(walkHeadline)}</div>
        <div class="progress-track" aria-hidden="true">
          <div class="progress-fill" style="width:${progressPct}%"></div>
        </div>
        ${
          resumeFloor
            ? `<button type="button" class="btn btn-primary btn-block" id="btn-home-start-route" data-open-floor="${escapeHtml(resumeFloor.id)}">${escapeHtml(walkCtaLabel)}</button>`
            : ''
        }
      </section>

      <section class="card quick-log-card" data-testid="quick-log-box">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div style="font-weight:800;font-size:1rem">Quick Log</div>
          <span class="small muted">Type or dictate</span>
        </div>
        <form id="quick-log-form" class="quick-log-form">
          <input
            type="text"
            id="quick-log-input"
            class="input quick-log-input"
            placeholder="e.g. replaced whole milk in 27"
            aria-label="Quick log command"
          >
          <button type="submit" class="btn btn-primary btn-compact" id="quick-log-send">Log</button>
        </form>
        ${errBannerHtml}
        ${historyHtml}
      </section>

      <button type="button" class="${alertCardClass}" style="text-align:left" data-nav="alerts">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%">
          <div class="banner-title">${escapeHtml(alertHeadline)}</div>
          <span aria-hidden="true" style="font-weight:800">›</span>
        </div>
        ${
          alerts.snoozed.length > 0
            ? `<div class="small muted">${alerts.snoozed.length} skipped until tomorrow</div>`
            : alerts.reserveLow.length > 0
            ? `<div class="small muted">Plus ${alerts.reserveLow.length} low floor reserves</div>`
            : ''
        }
      </button>
    `,
    bind(root) {
      root.querySelectorAll('[data-select-run]').forEach((btn) => {
        btn.addEventListener('click', () => setActiveRun(btn.dataset.selectRun));
      });
      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });
      root.querySelectorAll('[data-nav]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(btn.dataset.nav));
      });

      const qInput = root.querySelector('#quick-log-input');
      root.querySelector('#quick-log-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await submitQuickLogWithConfirm({
          state,
          rawText: qInput.value,
          commit,
          rerender,
          onSuccess(result) {
            showToast(result.message);
          },
          onError(errMsg) {
            lastQuickLogFeedback = errMsg;
            rerender();
          },
        });
      });

      root.querySelectorAll('[data-qlog-example]').forEach((btn) => {
        btn.addEventListener('click', () => {
          qInput.value = btn.dataset.qlogExample;
          qInput.focus();
        });
      });

      root.querySelectorAll('[data-undo-qlog]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          if (undoQuickLogEntry(state, btn.dataset.undoQlog)) {
            lastQuickLogFeedback = null;
            await commit();
            showToast('Undone');
            rerender();
          }
        });
      });
    },
  };
}

/**
 * Screen 2: Floors List
 */
export function renderFloorsScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
}) {
  const alerts = computeAlerts(state, now);
  const categoryMap = buildCategoryMap(state.categories);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const inactiveCount = state.locations.length - activeFloors.length;
  const progress = getRouteProgressSummary(state, activeRun, now);
  const resumeFloor = getRecommendedResumeFloor(state, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const after3BannerHtml = isAfterWorkdayReset(now)
    ? `<div class="workday-banner">After 3:00 PM • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>`
    : '';

  const rowsHtml = activeFloors.length
    ? activeFloors
        .map((loc, idx) => {
          const summary = getLocationStatusSummary(loc, state.items, categoryMap, alerts, now, activeRun);
          const runStatus = getFloorRunStatus(state, loc.id, activeRun, now);
          const timers = getFloorRunningTimers(loc, now, state);

          let runPill = `<span class="pill pill-gray">Stop ${idx + 1} • To check</span>`;
          if (runStatus === 'done') {
            runPill = `<span class="pill pill-green">Stop ${idx + 1} • Done ✓</span>`;
          } else if (runStatus === 'in_progress') {
            runPill = `<span class="pill pill-info">Stop ${idx + 1} • In progress</span>`;
          }

          const timerPillsHtml = timers.map((t) => renderTimerBadgeHtml(t)).join('');

          const alertPill =
            summary.alertCount > 0
              ? `<span class="pill ${summary.color === 'red' ? 'pill-red' : 'pill-orange'}">${summary.alertCount} ${summary.alertCount === 1 ? 'alert' : 'alerts'}</span>`
              : '';

          const waitPill =
            summary.waitCount > 0
              ? `<span class="pill pill-blue">${summary.waitCount} can wait</span>`
              : '';

          const fruitPill =
            loc.hasFruitCheck && !isFruitCheckDone(state.cleaning[loc.id], now)
              ? `<span class="pill pill-orange">Fruit due</span>`
              : '';

          const reservePill =
            summary.reserveAlertCount > 0
              ? `<span class="pill pill-orange">Reserve low (${summary.reserveAlertCount})</span>`
              : '';

          const cartIconHtml =
            loc.needsCart === 'yes'
              ? `<span class="pill pill-info" title="Needs cart" aria-label="Needs cart">${ICONS.cart} Cart</span>`
              : '';

          const subBits = [];
          if (loc.lastCheckedAt) subBits.push(formatLocalDateTime(loc.lastCheckedAt, now));
          if (summary.checkedCount > 0 && summary.totalCountable > 0) {
            subBits.push(`${summary.checkedCount}/${summary.totalCountable} counted`);
          }

          return `
            <button type="button" class="list-row-btn status-stripe-${summary.color}" data-open-floor="${escapeHtml(loc.id)}">
              <div class="list-row-main">
                <div class="list-row-title">
                  <span class="status-dot dot-${summary.color}" aria-hidden="true"></span>
                  <span>${escapeHtml(formatLocationTitle(loc))}</span>
                  ${cartIconHtml}
                </div>
                ${subBits.length ? `<div class="small muted">${escapeHtml(subBits.join(' • '))}</div>` : ''}
                <div class="pill-row">
                  ${runPill}
                  ${timerPillsHtml}
                  ${alertPill}
                  ${waitPill}
                  ${fruitPill}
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
          <div class="small muted">${inactiveCount} inactive ${inactiveCount === 1 ? 'floor is' : 'floors are'} hidden.</div>
          <button type="button" class="btn btn-secondary btn-compact" id="btn-manage-floors">Edit Floors in Settings</button>
        </div>
      `
      : '';

  const continueBtnHtml = resumeFloor
    ? `
      <button type="button" class="btn btn-primary btn-block" id="btn-continue-route" data-open-floor="${escapeHtml(resumeFloor.id)}">
        ${
          progress.doneCount >= progress.totalActive && progress.totalActive > 0
            ? `Run Complete — Open ${escapeHtml(formatLocationTitle(resumeFloor))}`
            : `Continue ${escapeHtml(runMeta.shortLabel)} Walk → ${escapeHtml(formatLocationTitle(resumeFloor))}`
        }
      </button>
    `
    : '';

  return {
    title: 'Floors',
    subtitle: `${progress.doneCount} of ${activeFloors.length} done • ${runMeta.shortLabel}`,
    html: `
      ${after3BannerHtml}
      ${renderRunSwitcherHtml(activeRun)}
      ${continueBtnHtml}
      <div class="card-stack">${rowsHtml}</div>
      ${inactiveNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-select-run]').forEach((btn) => {
        btn.addEventListener('click', () => setActiveRun(btn.dataset.selectRun));
      });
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
 * Screen 3: Floor Checklist
 */
export function renderFloorDetailScreen({
  state,
  floorId,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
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
  const alerts = computeAlerts(state, now);
  const summary = getLocationStatusSummary(floor, state.items, categoryMap, alerts, now, activeRun);
  const expiringSoonDays = state.settings.expiringSoonDays;
  const espressoSchedule = getFloorEspressoPowderSchedule(floor);

  const activeFloors = state.locations.filter((loc) => loc.active);
  const activeIdx = activeFloors.findIndex((loc) => loc.id === floor.id);
  const nextFloor = getNextActiveFloor(state, floor.id, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const runStatus = getFloorRunStatus(state, floor.id, activeRun, now);
  const runningTimers = getFloorRunningTimers(floor, now, state);
  const activeFilter = floorFilterById.get(floor.id) || 'all';
  const after3Pm = isAfterWorkdayReset(now);

  const stopLabel =
    activeIdx >= 0 ? `Stop ${activeIdx + 1} of ${activeFloors.length}` : 'Inactive floor';
  const cartSubtitle = floor.needsCart === 'yes' ? ' • Cart' : '';
  const statusSubtitle =
    runStatus === 'done'
      ? ' • Done ✓'
      : runStatus === 'in_progress'
      ? ' • In progress'
      : '';

  const after3BannerHtml = after3Pm
    ? `<div class="workday-banner">After 3:00 PM Reset • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>`
    : '';

  const timersBannerHtml = runningTimers.length
    ? runningTimers
        .map((t) =>
          t.isReady
            ? `
              <div class="banner banner-green">
                <div class="banner-title">${escapeHtml(t.name)} finished!</div>
                <div class="small">Mark Morning or Last run clean Done below to finish.</div>
              </div>
            `
            : `
              <div class="banner banner-info">
                <div class="banner-title">${escapeHtml(t.name)} (${t.remainingMinutes} min left)</div>
                <div class="small">Ready at ${escapeHtml(t.readyTimeLabel)}. Tap Pause below anytime.</div>
              </div>
            `
        )
        .join('')
    : '';

  const pinnedNoteHtml = floor.notes?.trim()
    ? `
      <div class="banner banner-info" style="padding:10px 12px">
        <div class="small">${escapeHtml(floor.notes)}</div>
      </div>
    `
    : '';

  const cleaningEntry = state.cleaning[floor.id];
  const morningDone = isMorningCleanDone(cleaningEntry, now);
  const finishingDone = isFinishingCleanDone(cleaningEntry, now);
  const fruitDone = isFruitCheckDone(cleaningEntry, now);
  const weeklyDone = isWeeklyCleanDone(cleaningEntry, now);
  const showFloorWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);
  const floorTimer = runningTimers[0] || null;
  const pendingCleanCount =
    (morningDone ? 0 : 1) +
    (finishingDone ? 0 : 1) +
    (floor.hasFruitCheck && !fruitDone ? 1 : 0) +
    (showFloorWeekly && !weeklyDone ? 1 : 0);

  // Pre-scan enabled items into Milks vs Checklist Supplies
  const enabledAll = [];
  let needsCount = 0;

  for (const item of state.items) {
    if (!isItemEnabledOnLocation(floor, item, categoryMap)) continue;
    const entry = getLocationItemEntry(floor, item);

    if (!item.tracksExpiration) {
      const cStatus = getSupplyChecklistStatus(entry, item, now, { location: floor });
      const effSched = getSupplyEffectiveSchedule(floor, item);
      const isFlagged = cStatus === 'now' || cStatus === 'next' || cStatus === 'wait';
      const isUrgentFlag = cStatus === 'now' || cStatus === 'next';
      const isDeferredOnThisRun = effSched === 'last_run' && activeRun === 'morning' && !isFlagged;
      const isWeeklyContainer = effSched === 'weekly';
      const needsAttention =
        isFlagged || (!isDeferredOnThisRun && !isWeeklyContainer && cStatus === null);
      if (isUrgentFlag) needsCount += 1;
      enabledAll.push({ item, entry, cStatus, effSched, needsAttention });
      continue;
    }

    const status = getItemStockStatus(entry, item);
    const resStatus = getReserveStockStatus(entry, item);
    const isSnoozed = isItemAlertSnoozed(entry, now);
    const hasExpAlert = floor.expirations.some(
      (exp) => exp.itemId === item.id && Boolean(classifyExpiration(exp.date, expiringSoonDays, now))
    );
    const needsAttention =
      (!entry.alwaysBring && status !== 'ok' && !(status === 'low' && isSnoozed)) ||
      resStatus === 'empty' ||
      resStatus === 'low' ||
      hasExpAlert;
    if (needsAttention) needsCount += 1;
    enabledAll.push({ item, entry, status, resStatus, isSnoozed, needsAttention });
  }
  const enabledById = new Map(enabledAll.map((x) => [x.item.id, x]));
  const openReminders = getSortedFloorReminders(floor).filter((r) => !r.done);
  needsCount += openReminders.filter((r) => r.priority === 'now' || r.priority === 'next').length;

  const filterBarHtml = `
    <div class="filter-row" role="tablist" aria-label="Filter floor checklist">
      <button type="button" class="filter-chip${activeFilter === 'all' ? ' is-active' : ''}" data-floor-filter="all">All (${enabledAll.length})</button>
      <button type="button" class="filter-chip${activeFilter === 'needs' ? ' is-active' : ''}" data-floor-filter="needs">Needs check (${needsCount})</button>
      <button type="button" class="filter-chip${activeFilter === 'cleaning' ? ' is-active' : ''}" data-floor-filter="cleaning">Cleaning (${pendingCleanCount})</button>
    </div>
    <form id="floor-quick-log-form" class="floor-quick-log" data-testid="floor-quick-log">
      <input
        type="text"
        id="floor-qlog-input"
        class="input quick-log-input"
        placeholder="e.g. oat milk 12/24"
        aria-label="Quick note for ${escapeHtml(formatLocationTitle(floor))}"
      >
      <button type="submit" class="btn btn-primary btn-compact" id="floor-qlog-send">Log</button>
    </form>
  `;

  // 1) Milk Picture Grid (KEPT AS-IS)
  const milkInfos = enabledAll.filter((x) => {
    if (!x.item.tracksExpiration) return false;
    if (activeFilter === 'cleaning') return false;
    if (activeFilter === 'needs') return x.needsAttention;
    return true;
  });

  const milkGridSectionHtml =
    activeFilter !== 'cleaning' && milkInfos.length > 0
      ? `
        <section class="card-stack">
          <div style="display:flex;align-items:center;justify-content:space-between;padding:0 2px">
            <h3 class="section-heading" style="margin:0">Milks — Tap Picture</h3>
            <span class="small muted">${milkInfos.length}</span>
          </div>
          <div class="milk-grid">
            ${milkInfos
              .map(({ item, entry, status, isSnoozed }) => {
                let tileCls = '';
                let badgeText = '—';
                if (status === 'out') {
                  tileCls = 'is-out';
                  badgeText = 'OUT';
                } else if (status === 'low') {
                  tileCls = 'is-low';
                  badgeText = formatAmount(entry.activeCount, 'count');
                } else if (status === 'ok') {
                  tileCls = 'is-ok';
                  badgeText = '✓ Full';
                }

                const itemExps = floor.expirations.filter((e) => e.itemId === item.id);
                let urgentExpBadge = '';
                for (const exp of itemExps) {
                  const cls = classifyExpiration(exp.date, expiringSoonDays, now);
                  if (!cls) continue;
                  if (cls.status === 'expired') {
                    urgentExpBadge = `<span class="milk-tile-exp is-expired">EXP</span>`;
                    break;
                  }
                  if (cls.status === 'expiring_soon' && !urgentExpBadge) {
                    urgentExpBadge = `<span class="milk-tile-exp">${Math.max(0, cls.daysLeft)}d</span>`;
                  }
                }

                const snoozeHint =
                  status === 'low' && isSnoozed
                    ? `<div class="milk-tile-snooze">Skipped 1d</div>`
                    : '';

                return `
                  <button type="button" class="milk-tile ${tileCls}" data-open-milk="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                    ${urgentExpBadge}
                    <span class="milk-tile-badge">${escapeHtml(badgeText)}</span>
                    ${getMilkGraphicHtml(item, 68)}
                    ${snoozeHint}
                  </button>
                `;
              })
              .join('')}
          </div>
        </section>
      `
      : '';

  // 2) Floor Reminders & Stuff Needed (Hierarchy sorted Red -> Orange -> Blue -> Done)
  const sortedReminders = getSortedFloorReminders(floor).filter((rem) => {
    if (activeFilter === 'cleaning') return false;
    if (activeFilter === 'needs') return !rem.done;
    return true;
  });

  const remindersSectionHtml =
    activeFilter !== 'cleaning'
      ? `
        <section class="card card-stack" data-testid="floor-reminders">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
            <h3 class="section-heading" style="margin:0">Reminders &amp; Needed (${openReminders.length})</h3>
            <button type="button" class="date-add-btn" id="btn-add-reminder">+ Add</button>
          </div>
          ${
            sortedReminders.length
              ? sortedReminders
                  .map((rem) => {
                    const cls = rem.done
                      ? 'is-done'
                      : rem.priority === 'now'
                      ? 'is-now'
                      : rem.priority === 'wait'
                      ? 'is-wait'
                      : 'is-next';
                    return `
                      <div class="reminder-row ${cls}">
                        <button type="button" class="supply-check-tap" data-rem-done="${escapeHtml(rem.id)}" aria-label="Toggle reminder ${escapeHtml(rem.text)}">
                          <span class="supply-circle" style="${rem.done ? 'background:var(--green);border-color:var(--green);color:#fff' : ''}">${rem.done ? '✓' : ''}</span>
                        </button>
                        <button type="button" class="supply-main-btn" data-rem-menu="${escapeHtml(rem.id)}">
                          <span class="reminder-text" style="font-weight:700;font-size:0.96rem">${escapeHtml(rem.text)}</span>
                          ${reminderPriorityBadgeHtml(rem)}
                        </button>
                        <button type="button" class="date-del-x" data-rem-del="${escapeHtml(rem.id)}" aria-label="Delete reminder">×</button>
                      </div>
                    `;
                  })
                  .join('')
              : `<div class="small muted">No reminders on this floor yet.</div>`
          }
        </section>
      `
      : '';

  // 3) Color-Coded Supplies Checklist (Daily categories + smart Last Run / Weekly Espresso & Powders card)
  const renderSupplyRowsHtml = (catItems, isWeeklyGroup = false) =>
    catItems
      .map((item) => {
        const { entry, cStatus } = enabledById.get(item.id);
        const rowCls =
          cStatus === 'now'
            ? 'is-now'
            : cStatus === 'next'
            ? 'is-next'
            : cStatus === 'wait'
            ? 'is-wait'
            : cStatus === 'ok'
            ? 'is-ok'
            : '';
        return `
          <div class="supply-row ${rowCls}">
            <button
              type="button"
              class="supply-check-tap"
              data-toggle-supply="${escapeHtml(item.id)}"
              aria-label="Check ${escapeHtml(item.name)}"
            >
              <span class="supply-circle">${cStatus === 'ok' ? '✓' : ''}</span>
            </button>
            <button type="button" class="supply-main-btn" data-open-supply="${escapeHtml(item.id)}">
              <span class="supply-name">${escapeHtml(item.name)}</span>
              ${supplyStatusBadgeHtml(cStatus, entry, isWeeklyGroup)}
            </button>
          </div>
        `;
      })
      .join('');

  let categoriesHtml = '';
  if (activeFilter !== 'cleaning') {
    const regularSections = [];
    const deferredEspressoSections = [];
    const flaggedEspressoInfos = [];
    let espressoTotalCount = 0;
    let espressoCheckedCount = 0;
    let espressoUncheckedCount = 0;

    for (const cat of state.categories) {
      const catItemsRaw = state.items.filter((item) => {
        if (item.tracksExpiration) return false;
        const info = enabledById.get(item.id);
        if (!info || item.categoryId !== cat.id) return false;
        return true;
      });
      if (catItemsRaw.length === 0) continue;

      const isSpecialEspressoCat =
        isEspressoOrPowderItem(catItemsRaw[0]) &&
        (espressoSchedule === 'weekly' || (espressoSchedule === 'last_run' && activeRun === 'morning'));

      if (isSpecialEspressoCat) {
        const sortedSpecial = getSortedChecklistItems(floor, catItemsRaw, now);
        for (const item of sortedSpecial) {
          const info = enabledById.get(item.id);
          espressoTotalCount += 1;
          if (info.cStatus === 'ok' || info.cStatus === 'always_bring') espressoCheckedCount += 1;
          else if (info.cStatus === null) espressoUncheckedCount += 1;
          if (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait') {
            flaggedEspressoInfos.push(info);
          }
        }
        deferredEspressoSections.push({
          cat,
          items: sortedSpecial,
        });
        continue;
      }

      const visibleCatItems = catItemsRaw.filter((item) => {
        const info = enabledById.get(item.id);
        if (activeFilter === 'needs') return info.needsAttention;
        return true;
      });
      if (visibleCatItems.length === 0) continue;

      const sortedItems = getSortedChecklistItems(floor, visibleCatItems, now);
      const isSnackCat =
        cat.id === 'cat-snacks' ||
        (sortedItems.length > 0 && sortedItems.some((it) => Boolean(getSnackPhotoKey(it))));

      if (isSnackCat) {
        regularSections.push(`
          <section class="card-stack" data-testid="snacks-grid-section">
            <div style="display:flex;align-items:center;justify-content:space-between;padding:0 2px">
              <h3 class="section-heading" style="margin:0">${escapeHtml(cat.name)} — Tap Picture</h3>
              <span class="small muted">${sortedItems.length}</span>
            </div>
            <div class="snack-grid">
              ${sortedItems
                .map((item) => {
                  const { cStatus } = enabledById.get(item.id);
                  const tileCls =
                    cStatus === 'now'
                      ? 'is-now'
                      : cStatus === 'next'
                      ? 'is-next'
                      : cStatus === 'wait'
                      ? 'is-wait'
                      : cStatus === 'ok'
                      ? 'is-ok'
                      : '';
                  const badgeText =
                    cStatus === 'now'
                      ? 'NOW'
                      : cStatus === 'next'
                      ? 'Next'
                      : cStatus === 'wait'
                      ? 'Wait'
                      : cStatus === 'ok'
                      ? '✓'
                      : '—';
                  const graphic = getSnackGraphicHtml(item, 68);
                  return `
                    <button type="button" class="snack-tile ${tileCls}" data-open-supply="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                      <span class="milk-tile-badge">${escapeHtml(badgeText)}</span>
                      ${graphic || `<span class="snack-tile-fallback">${escapeHtml(item.name)}</span>`}
                      <span class="snack-tile-name">${escapeHtml(item.name)}</span>
                    </button>
                  `;
                })
                .join('')}
            </div>
          </section>
        `);
      } else {
        regularSections.push(`
          <section class="card-stack">
            <h3 class="section-heading">${escapeHtml(cat.name)}</h3>
            <div class="clean-list-card">${renderSupplyRowsHtml(sortedItems, false)}</div>
          </section>
        `);
      }
    }

    let flaggedEspressoHtml = '';
    if (flaggedEspressoInfos.length > 0) {
      const flaggedItems = flaggedEspressoInfos.map((x) => x.item);
      flaggedEspressoHtml = `
        <section class="card-stack" data-testid="flagged-espresso-section">
          <h3 class="section-heading">Flagged Espresso &amp; Powders</h3>
          <div class="clean-list-card">${renderSupplyRowsHtml(flaggedItems, espressoSchedule === 'weekly')}</div>
        </section>
      `;
    }

    let specialEspressoCardHtml = '';
    if (deferredEspressoSections.length > 0 && activeFilter === 'all') {
      const isExpanded = expandedEspressoFloorIds.has(floor.id);
      const isWeeklyGroup = espressoSchedule === 'weekly';
      let headerPillHtml = `<span class="pill pill-blue">Last run (12:00 PM)</span>`;
      if (isWeeklyGroup) {
        if (flaggedEspressoInfos.length > 0) {
          headerPillHtml = `<span class="pill pill-orange">${flaggedEspressoInfos.length} flagged</span>`;
        } else if (espressoTotalCount > 0 && espressoCheckedCount >= espressoTotalCount) {
          headerPillHtml = `<span class="pill pill-green">Checked this week ✓</span>`;
        } else if (espressoCheckedCount > 0) {
          headerPillHtml = `<span class="pill pill-info">${espressoCheckedCount}/${espressoTotalCount} this week</span>`;
        } else {
          headerPillHtml = `<span class="pill pill-gray">Weekly (${espressoTotalCount})</span>`;
        }
      }

      const bodySectionsHtml = isExpanded
        ? `
          <div class="espresso-schedule-body">
            ${
              isWeeklyGroup && espressoUncheckedCount > 0
                ? `<button type="button" class="btn btn-secondary btn-compact" id="btn-check-weekly-espresso">Check all good this week ✓</button>`
                : ''
            }
            ${deferredEspressoSections
              .map(
                ({ cat, items: secItems }) => `
                  <div class="card-stack">
                    <div class="small muted" style="font-weight:700">${escapeHtml(cat.name)}</div>
                    <div class="clean-list-card">${renderSupplyRowsHtml(secItems, isWeeklyGroup)}</div>
                  </div>
                `
              )
              .join('')}
          </div>
        `
        : '';

      specialEspressoCardHtml = `
        <section class="card card-stack espresso-schedule-card" data-testid="espresso-schedule-card">
          <div class="espresso-schedule-head">
            <div style="min-width:0;flex:1">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                <strong style="font-size:0.98rem">${isWeeklyGroup ? 'Espresso & Powders • Weekly' : 'Espresso & Powders • Last run'}</strong>
                ${headerPillHtml}
              </div>
              <div class="small muted" style="margin-top:3px">
                ${
                  isWeeklyGroup
                    ? 'Bigger containers — check when needed (resets Sunday 3 PM)'
                    : 'Only done on Last run (12:00 PM) — hidden during Morning walk'
                }
              </div>
            </div>
            <button type="button" class="btn btn-secondary btn-compact" data-toggle-espresso-card="${escapeHtml(floor.id)}">
              ${isExpanded ? 'Hide' : `Open (${espressoTotalCount})`}
            </button>
          </div>
          ${bodySectionsHtml}
        </section>
      `;
    }

    categoriesHtml = regularSections.join('') + flaggedEspressoHtml + specialEspressoCardHtml;

    if (!milkGridSectionHtml && !categoriesHtml) {
      if (activeFilter === 'needs') {
        categoriesHtml = `
          <div class="banner banner-green">
            <div class="banner-title">Everything checked!</div>
            <div class="small">All items for this run on this floor are handled.</div>
          </div>
        `;
      } else {
        categoriesHtml = `<div class="card">No items enabled on this floor yet.</div>`;
      }
    }
  }

  // 4) Generic Morning / Last Run / Fruit / Timer / Weekly Deep Clean (NO specific machine names)
  const morningCleanRowHtml = `
    <button type="button" class="check-row${morningDone ? ' is-checked' : ''}" data-morning-clean="${escapeHtml(floor.id)}">
      <span class="check-box" aria-hidden="true">${morningDone ? '✓' : ''}</span>
      <div class="check-body">
        <div class="check-title">Morning check &amp; clean (6:30 AM)</div>
        <div class="small muted">Last done: ${escapeHtml(cleaningEntry?.lastMorningAt ? formatLocalDateTime(cleaningEntry.lastMorningAt, now) : 'Never')}</div>
      </div>
      <span class="pill ${morningDone ? 'pill-green' : 'pill-gray'}">${morningDone ? 'Done' : 'To do'}</span>
    </button>
  `;

  const finishingCleanRowHtml = `
    <button type="button" class="check-row${finishingDone ? ' is-checked' : ''}" data-finishing-clean="${escapeHtml(floor.id)}">
      <span class="check-box" aria-hidden="true">${finishingDone ? '✓' : ''}</span>
      <div class="check-body">
        <div class="check-title">Last run check &amp; clean (12:00 PM)</div>
        <div class="small muted">Last done: ${escapeHtml(cleaningEntry?.lastFinishingAt ? formatLocalDateTime(cleaningEntry.lastFinishingAt, now) : 'Never')}</div>
      </div>
      <span class="pill ${finishingDone ? 'pill-green' : 'pill-gray'}">${finishingDone ? 'Done' : 'To do'}</span>
    </button>
  `;

  const cleanTimerRowHtml =
    floor.cleanTimerMinutes > 0
      ? `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:6px 2px">
          <div style="min-width:0;flex:1">
            <div style="font-weight:700;font-size:0.94rem">${floor.cleanTimerMinutes}-min clean timer</div>
            <div class="small muted">${
              floorTimer
                ? floorTimer.isReady
                  ? 'Finished — mark cleaning Done above'
                  : `${floorTimer.remainingMinutes} min left (ready ${floorTimer.readyTimeLabel})`
                : 'Start timer and walk other floors while it runs'
            }</div>
          </div>
          ${
            floorTimer
              ? renderTimerBadgeHtml(floorTimer)
              : `<button type="button" class="btn btn-secondary btn-compact" data-start-floor-timer="${escapeHtml(floor.id)}">Start ${floor.cleanTimerMinutes}m</button>`
          }
        </div>
      `
      : '';

  const fruitCheckRowHtml = floor.hasFruitCheck
    ? `
      <button type="button" class="check-row${fruitDone ? ' is-checked' : ''}" data-fruit-check="${escapeHtml(floor.id)}">
        <span class="check-box" aria-hidden="true">${fruitDone ? '✓' : ''}</span>
        <div class="check-body">
          <div class="check-title">Weekly fruit check</div>
          <div class="small muted">Last checked: ${escapeHtml(cleaningEntry?.lastFruitAt ? formatLocalDateTime(cleaningEntry.lastFruitAt, now) : 'Never')}</div>
        </div>
        <span class="pill ${fruitDone ? 'pill-green' : 'pill-orange'}">${fruitDone ? 'Done' : 'This week'}</span>
      </button>
    `
    : '';

  const weeklyCleanRowHtml = showFloorWeekly
    ? `
      <button type="button" class="check-row${weeklyDone ? ' is-checked' : ''}" data-weekly-floor="${escapeHtml(floor.id)}">
        <span class="check-box" aria-hidden="true">${weeklyDone ? '✓' : ''}</span>
        <div class="check-body">
          <div class="check-title">Weekly deep clean</div>
          <div class="small muted">Last done: ${escapeHtml(cleaningEntry?.lastWeeklyAt ? formatLocalDateTime(cleaningEntry.lastWeeklyAt, now) : 'Never')}</div>
        </div>
        <span class="pill ${weeklyDone ? 'pill-green' : 'pill-gray'}">${weeklyDone ? 'Done' : 'To do'}</span>
      </button>
    `
    : '';

  const showCleaningCard =
    activeFilter === 'all' ||
    activeFilter === 'cleaning' ||
    (activeFilter === 'needs' && pendingCleanCount > 0);

  const cleaningSectionHtml = showCleaningCard
    ? `
      <section class="card card-stack" id="floor-cleaning-section">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="font-weight:800;font-size:1rem">Cleaning &amp; Fruit</div>
          <span class="pill ${pendingCleanCount === 0 ? 'pill-green' : 'pill-gray'}">${
            pendingCleanCount === 0 ? 'All done ✓' : `${pendingCleanCount} to do`
          }</span>
        </div>
        ${morningCleanRowHtml}
        ${finishingCleanRowHtml}
        ${fruitCheckRowHtml}
        ${weeklyCleanRowHtml}
        ${cleanTimerRowHtml}
      </section>
    `
    : '';

  const notesLastEdited = floor.notesUpdatedAt
    ? `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, now)}`
    : floor.notes?.trim()
    ? 'Preloaded note'
    : 'Not edited yet';

  const pauseBtnLabel = nextFloor ? `Pause → Next` : 'Pause Floor';
  const finishBtnLabel = nextFloor
    ? `Finish → ${formatLocationTitle(nextFloor).replace(/^Floor /, 'F')}`
    : 'Finish Floor ✓';

  return {
    title: formatLocationTitle(floor),
    subtitle: `${stopLabel} • ${summary.checkedCount}/${summary.totalCountable} checked${cartSubtitle}${statusSubtitle}`,
    backTo: 'floors',
    headerActionHtml: `<button type="button" class="btn btn-secondary btn-compact" id="btn-floor-tools" aria-label="Floor options">•••</button>`,
    html: `
      ${after3BannerHtml}
      ${timersBannerHtml}
      ${pinnedNoteHtml}
      ${filterBarHtml}

      ${milkGridSectionHtml}
      ${remindersSectionHtml}
      ${categoriesHtml}
      ${cleaningSectionHtml}

      <div class="route-action-bar">
        <button type="button" class="btn btn-secondary" id="btn-pause-next-floor">${escapeHtml(pauseBtnLabel)}</button>
        <button type="button" class="btn btn-primary" id="btn-finish-floor">${escapeHtml(finishBtnLabel)}</button>
      </div>

      <section class="card card-stack">
        <label class="field-label" for="floor-notes-box">Floor Notes</label>
        <textarea id="floor-notes-box" class="textarea" placeholder="Add notes about keys, cabinet layout, or timing...">${escapeHtml(floor.notes)}</textarea>
        <div id="floor-notes-updated" class="small muted">${escapeHtml(notesLastEdited)}</div>
      </section>
    `,
    bind(root) {
      const finishFloorAndAdvance = async () => {
        const nowClick = new Date();
        setFloorRunStatus(state, floor.id, activeRun, 'done', nowClick);
        markLocationChecked(state, floor.id, nowClick);
        await commit();
        const nextAfterFinish = getNextActiveFloor(state, floor.id, activeRun, nowClick);
        if (nextAfterFinish) {
          showToast(`${formatLocationTitle(floor)} finished → ${formatLocationTitle(nextAfterFinish)}`);
          navigate(`floor:${nextAfterFinish.id}`);
        } else {
          showToast(`${formatLocationTitle(floor)} finished — run complete!`);
          navigate('floors');
        }
      };

      const toolsBtn = document.getElementById('btn-floor-tools');
      if (toolsBtn) {
        toolsBtn.addEventListener('click', () => {
          openModal({
            title: `${formatLocationTitle(floor)} Options`,
            bodyHtml: `
              <div class="card-stack">
                ${renderRunSwitcherHtml(activeRun)}
                <button type="button" class="btn btn-secondary btn-block" id="ft-fill-all">Check &amp; Fill All Items</button>
                <button type="button" class="btn btn-secondary btn-block" id="ft-mark-checked">Mark Floor Checked Now</button>
                <button type="button" class="btn btn-secondary btn-block" id="ft-floor-info">Edit Floor &amp; Enabled Items ›</button>
              </div>
            `,
            onMount(modalRoot, close) {
              modalRoot.querySelectorAll('[data-select-run]').forEach((btn) => {
                btn.addEventListener('click', () => {
                  close();
                  setActiveRun(btn.dataset.selectRun);
                });
              });
              modalRoot.querySelector('#ft-fill-all').addEventListener('click', async () => {
                close();
                const ok = await confirmAction({
                  title: 'Fill & check everything?',
                  message: `Mark supplies checked and set milks on ${formatLocationTitle(floor)} to target?`,
                  confirmLabel: 'Confirm',
                  cancelLabel: 'Cancel',
                  dangerous: false,
                });
                if (!ok) return;
                const nowClick = new Date();
                fillAllLocationItemsToTarget(state, floor.id, nowClick);
                touchFloorInProgress(state, floor.id, activeRun, nowClick);
                await commit();
                showToast('Floor filled & checked');
                rerender();
              });
              modalRoot.querySelector('#ft-mark-checked').addEventListener('click', async () => {
                const nowClick = new Date();
                markLocationChecked(state, floor.id, nowClick);
                touchFloorInProgress(state, floor.id, activeRun, nowClick);
                await commit();
                close();
                showToast(`${formatLocationTitle(floor)} marked checked`);
                rerender();
              });
              modalRoot.querySelector('#ft-floor-info').addEventListener('click', () => {
                close();
                navigate(`settings-floor:${floor.id}`);
              });
            },
          });
        });
      }

      root.querySelectorAll('[data-floor-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          floorFilterById.set(floor.id, btn.dataset.floorFilter);
          rerender();
        });
      });

      const floorQInput = root.querySelector('#floor-qlog-input');
      root.querySelector('#floor-quick-log-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        await submitQuickLogWithConfirm({
          state,
          rawText: floorQInput.value,
          defaultLocationId: floor.id,
          commit,
          rerender,
        });
      });

      root.querySelectorAll('[data-open-milk]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openMilk);
          if (item) {
            openMilkMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      // Checklist 1-tap toggle & priority menu
      root.querySelectorAll('[data-toggle-supply]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleSupplyChecked(state, floor.id, btn.dataset.toggleSupply, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-open-supply]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openSupply);
          if (item) {
            openSupplyMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      root.querySelectorAll('[data-toggle-espresso-card]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const scrollY = window.scrollY;
          const id = btn.dataset.toggleEspressoCard;
          if (expandedEspressoFloorIds.has(id)) expandedEspressoFloorIds.delete(id);
          else expandedEspressoFloorIds.add(id);
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      const weeklyBtn = root.querySelector('#btn-check-weekly-espresso');
      if (weeklyBtn) {
        weeklyBtn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          const updated = checkAllWeeklyEspressoSupplies(state, floor.id, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          if (updated.length > 0) {
            showToast(`Marked ${updated.length} espresso & powder items good this week`);
          }
        });
      }

      // Reminders CRUD
      const addRemBtn = root.querySelector('#btn-add-reminder');
      if (addRemBtn) {
        addRemBtn.addEventListener('click', () => {
          openAddReminderModal({ state, floor, commit, rerender });
        });
      }
      root.querySelectorAll('[data-rem-done]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleFloorReminderDone(state, floor.id, btn.dataset.remDone, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
      root.querySelectorAll('[data-rem-menu]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const rem = floor.reminders?.find((r) => r.id === btn.dataset.remMenu);
          if (rem) openReminderMenuModal({ state, floor, reminder: rem, commit, rerender });
        });
      });
      root.querySelectorAll('[data-rem-del]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const rem = floor.reminders?.find((r) => r.id === btn.dataset.remDel);
          if (!rem) return;
          const ok = await confirmAction({
            title: 'Delete reminder?',
            message: `Remove "${rem.text}" from ${formatLocationTitle(floor)}?`,
            confirmLabel: 'Delete',
          });
          if (!ok) return;
          deleteFloorReminder(state, floor.id, rem.id);
          await commit();
          showToast('Reminder deleted');
          rerender();
        });
      });

      root.querySelector('#btn-pause-next-floor').addEventListener('click', async () => {
        const nowClick = new Date();
        setFloorRunStatus(state, floor.id, activeRun, 'in_progress', nowClick);
        await commit();
        if (nextFloor) {
          showToast(`${formatLocationTitle(floor)} paused → ${formatLocationTitle(nextFloor)}`);
          navigate(`floor:${nextFloor.id}`);
        } else {
          showToast(`${formatLocationTitle(floor)} saved in progress`);
          navigate('floors');
        }
      });

      root.querySelector('#btn-finish-floor').addEventListener('click', async () => {
        const check = getFloorFinishCheck(state, floor.id, new Date(), activeRun);
        if (!check.needsWarning) {
          await finishFloorAndAdvance();
          return;
        }
        const reasonsHtml = check.reasons.map((r) => `<li>${escapeHtml(r)}</li>`).join('');
        openModal({
          title: `Before finishing ${formatLocationTitle(floor)}…`,
          bodyHtml: `
            <div class="card-stack">
              <div class="banner banner-orange">
                <div class="banner-title">Still open on this floor</div>
                <ul style="margin:6px 0 0 18px;padding:0;display:flex;flex-direction:column;gap:4px">
                  ${reasonsHtml}
                </ul>
              </div>
              <div class="small muted">Unchecked items stay open so nothing is missed.</div>
              <button type="button" class="btn btn-primary btn-block" id="ff-keep-checking">Keep Checking</button>
              <button type="button" class="btn btn-secondary btn-block" id="ff-pause-next">${
                nextFloor
                  ? `Pause & Go to ${escapeHtml(formatLocationTitle(nextFloor))}`
                  : 'Pause Floor for Later'
              }</button>
              <button type="button" class="btn btn-secondary btn-block" id="ff-finish-anyway">Finish Anyway</button>
            </div>
          `,
          onMount(modalRoot, close) {
            modalRoot.querySelector('#ff-keep-checking').addEventListener('click', () => close());
            modalRoot.querySelector('#ff-pause-next').addEventListener('click', async () => {
              const nowClick = new Date();
              setFloorRunStatus(state, floor.id, activeRun, 'in_progress', nowClick);
              await commit();
              close();
              if (nextFloor) {
                showToast(`${formatLocationTitle(floor)} paused → ${formatLocationTitle(nextFloor)}`);
                navigate(`floor:${nextFloor.id}`);
              } else {
                showToast(`${formatLocationTitle(floor)} saved in progress`);
                navigate('floors');
              }
            });
            modalRoot.querySelector('#ff-finish-anyway').addEventListener('click', async () => {
              close();
              await finishFloorAndAdvance();
            });
          },
        });
      });

      // Generic floor cleaning & fruit controls
      root.querySelectorAll('[data-morning-clean]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleMorningClean(state, btn.dataset.morningClean, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
      root.querySelectorAll('[data-finishing-clean]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleFinishingClean(state, btn.dataset.finishingClean, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
      root.querySelectorAll('[data-fruit-check]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleFruitCheck(state, btn.dataset.fruitCheck, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
      root.querySelectorAll('[data-weekly-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleWeeklyClean(state, btn.dataset.weeklyFloor, nowClick);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
      root.querySelectorAll('[data-start-floor-timer]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const timer = startFloorCleanTimer(state, btn.dataset.startFloorTimer, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          if (timer) {
            showToast(`Timer started • Ready at ${timer.readyTimeLabel} — tap Pause to walk other floors`);
          }
        });
      });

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
export function renderAlertsScreen({ state, now, navigate, commit, rerender }) {
  const alerts = computeAlerts(state, now);

  if (
    alerts.totalCount === 0 &&
    alerts.waitCount === 0 &&
    alerts.reserveLow.length === 0 &&
    alerts.snoozed.length === 0
  ) {
    return {
      title: 'Alerts',
      subtitle: 'Calculated fresh now',
      html: `
        <div class="banner banner-green">
          <div class="banner-title">No alerts right now</div>
          <div class="small">All checked items, milk dates, and reminders look good.</div>
        </div>
      `,
      bind() {},
    };
  }

  const renderGroup = (title, items, variantClass, stripeClass, getTitle, renderLine) => {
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
                  <div class="list-row-title">${escapeHtml(getTitle(alert))}</div>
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

  // Tier 1: RED (Expired, Out of Milk, Needed Now Supplies & Reminders)
  const expiredHtml = renderGroup(
    'Expired',
    alerts.expired,
    'banner-red',
    'status-stripe-red',
    (a) => `${formatLocationTitle(a.location)} — ${a.item.name}`,
    (a) =>
      [formatLocalDate(a.expiration.date), a.label, a.expiration.fullness || null, a.expiration.qty ? `Qty ${a.expiration.qty}` : null]
        .filter(Boolean)
        .join(' • ')
  );

  const outHtml = renderGroup(
    'Out of Milk (0)',
    alerts.out,
    'banner-red',
    'status-stripe-red',
    (a) => `${formatLocationTitle(a.location)} — ${a.item.name}`,
    (a) => `Active: 0 / Target ${formatAmount(a.entry.activeTarget, 'count')} ${a.item.unit || ''}`.trim()
  );

  const nowChecklistAndRem = [
    ...(alerts.checklistNow || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: 'Supply flagged: Needed now',
    })),
    ...(alerts.remindersNow || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.reminder.text}`,
      sub: 'Floor reminder: Needed now',
    })),
  ];

  const neededNowHtml = renderGroup(
    'Needed Now',
    nowChecklistAndRem,
    'banner-red',
    'status-stripe-red',
    (a) => a.title,
    (a) => a.sub
  );

  // Tier 2: ORANGE (Expiring Soon, Low Milk + Skip 1d, Next Run Supplies & Reminders)
  const soonHtml = renderGroup(
    `Expiring Soon (within ${state.settings.expiringSoonDays} days)`,
    alerts.expiringSoon,
    'banner-orange',
    'status-stripe-orange',
    (a) => `${formatLocationTitle(a.location)} — ${a.item.name}`,
    (a) =>
      [formatLocalDate(a.expiration.date), a.label, a.expiration.fullness || null, a.expiration.qty ? `Qty ${a.expiration.qty}` : null]
        .filter(Boolean)
        .join(' • ')
  );

  const lowHtml = alerts.low.length
    ? `
      <section class="card-stack">
        <h3 class="section-heading">Low Milk (${alerts.low.length})</h3>
        ${alerts.low
          .map((a) => {
            const line = `${formatAmount(a.entry.activeCount, 'count')} / Target ${formatAmount(a.entry.activeTarget, 'count')} (Low ≤ ${formatAmount(a.entry.activeLowAt, 'count')})`;
            return `
              <div style="display:flex;align-items:stretch;gap:8px">
                <button type="button" class="list-row-btn banner-orange status-stripe-orange" style="flex:1;min-width:0" data-jump-floor="${escapeHtml(a.location.id)}">
                  <div class="list-row-main">
                    <div class="list-row-title">${escapeHtml(formatLocationTitle(a.location))} — ${escapeHtml(a.item.name)}</div>
                    <div class="small">${escapeHtml(line)}</div>
                  </div>
                </button>
                <button type="button" class="btn btn-secondary btn-compact" data-snooze-alert="${escapeHtml(a.location.id)}::${escapeHtml(a.item.id)}">Skip 1d</button>
              </div>
            `;
          })
          .join('')}
      </section>
    `
    : '';

  const nextChecklistAndRem = [
    ...(alerts.checklistNext || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: 'Supply flagged: Needed next run',
    })),
    ...(alerts.remindersNext || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.reminder.text}`,
      sub: 'Floor reminder: Needed next run',
    })),
  ];

  const neededNextHtml = renderGroup(
    'Needed Next Run',
    nextChecklistAndRem,
    'banner-orange',
    'status-stripe-orange',
    (a) => a.title,
    (a) => a.sub
  );

  // Tier 3: BLUE (Can Wait)
  const waitItems = [
    ...(alerts.checklistWait || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: 'Can wait',
    })),
    ...(alerts.remindersWait || []).map((a) => ({
      location: a.location,
      title: `${formatLocationTitle(a.location)} — ${a.reminder.text}`,
      sub: 'Reminder • Can wait',
    })),
  ];

  const waitHtml = renderGroup(
    'Can Wait',
    waitItems,
    'banner-info',
    'status-stripe-blue',
    (a) => a.title,
    (a) => a.sub
  );

  const snoozedHtml = alerts.snoozed.length
    ? `
      <section class="card-stack">
        <h3 class="section-heading">Skipped Until Tomorrow (${alerts.snoozed.length})</h3>
        ${alerts.snoozed
          .map((a) => `
            <div style="display:flex;align-items:stretch;gap:8px">
              <button type="button" class="list-row-btn status-stripe-gray" style="flex:1;min-width:0" data-jump-floor="${escapeHtml(a.location.id)}">
                <div class="list-row-main">
                  <div class="list-row-title">${escapeHtml(formatLocationTitle(a.location))} — ${escapeHtml(a.item.name)}</div>
                  <div class="small muted">${escapeHtml(formatAmount(a.entry.activeCount, a.item.trackMode))} • Skipped until next day</div>
                </div>
              </button>
              <button type="button" class="btn btn-secondary btn-compact" data-unsnooze-alert="${escapeHtml(a.location.id)}::${escapeHtml(a.item.id)}">Show</button>
            </div>
          `)
          .join('')}
      </section>
    `
    : '';

  const reserveHtml = renderGroup(
    'Reserve Low / Empty (Separate from Active)',
    alerts.reserveLow,
    'banner-orange',
    'status-stripe-orange',
    (a) => `${formatLocationTitle(a.location)} — ${a.item.name}`,
    (a) => `Floor reserve: ${formatAmount(a.entry.reserveCount, 'count')} / Target ${formatAmount(a.entry.reserveTarget, 'count')}`
  );

  const activeEmptyHtml =
    alerts.totalCount === 0
      ? `<div class="banner banner-green"><div class="banner-title">No urgent alerts</div><div class="small">Active milks, supplies, and reminders look clear.</div></div>`
      : '';

  return {
    title: 'Alerts',
    subtitle: `${alerts.totalCount} active${alerts.waitCount ? ` • ${alerts.waitCount} can wait` : ''}`,
    html: `${activeEmptyHtml}${expiredHtml}${outHtml}${neededNowHtml}${soonHtml}${lowHtml}${neededNextHtml}${waitHtml}${reserveHtml}${snoozedHtml}`,
    bind(root) {
      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
      root.querySelectorAll('[data-snooze-alert]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const [locId, itemId] = btn.dataset.snoozeAlert.split('::');
          snoozeLowAlertUntilNextDay(state, locId, itemId, new Date());
          await commit();
          showToast('Skipped alert until next day');
          rerender();
        });
      });
      root.querySelectorAll('[data-unsnooze-alert]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const [locId, itemId] = btn.dataset.unsnoozeAlert.split('::');
          unsnoozeLowAlert(state, locId, itemId);
          await commit();
          showToast('Alert restored');
          rerender();
        });
      });
    },
  };
}

/**
 * Screen 5: Bring List (Aligned to Morning 6:30 AM, Finishing 12:00 PM, Friday reserve + 1-tap Delivered)
 */
export function renderBringScreen({ state, now, navigate, commit, rerender }) {
  const bring = computeBringList(state, now);

  const fridayNoteHtml = !bring.showFridayReserve
    ? `<div class="card small muted"><strong>Friday reserve refill</strong> shows here on Fridays (or anytime if you turn it on in Settings).</div>`
    : '';

  const canWaitHtml =
    bring.canWaitLines && bring.canWaitLines.length
      ? `
        <section class="card card-stack banner-info">
          <h3 class="section-heading" style="margin-top:0">Can Wait (${bring.canWaitLines.length})</h3>
          ${bring.canWaitLines
            .map(
              (w) => `
                <button type="button" class="list-row-btn status-stripe-blue" data-jump-floor="${escapeHtml(w.location.id)}">
                  <div class="list-row-main">
                    <div class="list-row-title">${escapeHtml(formatLocationTitle(w.location))} — ${escapeHtml(w.isReminder ? w.reminder.text : w.item.name)}</div>
                    <div class="small muted">Flagged as Can wait</div>
                  </div>
                  <span aria-hidden="true" style="font-weight:700">›</span>
                </button>
              `
            )
            .join('')}
        </section>
      `
      : '';

  if (bring.totalLines === 0) {
    return {
      title: 'Bring List',
      subtitle: 'Built from flagged supplies, milks & reminders',
      html: `
        <div class="banner banner-green">
          <div class="banner-title">Nothing to bring right now</div>
          <div class="small">Flag supplies, low milks, Always Bring items, or reminders appear here in priority order.</div>
        </div>
        ${canWaitHtml}
        ${fridayNoteHtml}
      `,
      bind(root) {
        root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
          btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
        });
      },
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
        : `<div class="small muted">No cart items needed in this run — refills below come from floor reserves.</div>`;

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
              if (row.isAlwaysBring) statusTag = `<span class="pill pill-blue">Always</span>`;
              else if (row.isReserveRefill) statusTag = `<span class="pill pill-orange">Reserve</span>`;
              else if (row.status === 'out' || row.status === 'now') {
                statusTag = `<span class="pill pill-red">${row.status === 'out' ? 'OUT' : 'Needed now'}</span>`;
              } else {
                statusTag = `<span class="pill pill-orange">${row.status === 'next' ? 'Next run' : 'LOW'}</span>`;
              }

              let sourceText = '';
              if (row.isReminder) {
                sourceText = `Floor reminder (${row.status === 'now' ? 'Needed now' : 'Next run'})`;
              } else if (row.isChecklistSupply) {
                sourceText = row.isAlwaysBring
                  ? `Bring ${formatAmount(row.fromCart, 'count')}${unit} (Every day)`
                  : `Restock supply (${row.status === 'now' ? 'Needed now' : 'Needed next run'})`;
              } else if (row.isAlwaysBring) {
                sourceText = `Bring ${formatAmount(row.fromCart, 'count')}${unit} from cart`;
              } else if (row.isReserveRefill) {
                sourceText = `Bring ${formatAmount(row.fromCart, mode)}${unit} for reserve (${formatAmount(row.reserveCount, mode)} → ${formatAmount(row.reserveTarget, mode)})`;
              } else if (row.fromReserve > 0 && row.fromCart > 0) {
                sourceText = `Use ${formatAmount(row.fromReserve, mode)} reserve + ${formatAmount(row.fromCart, mode)} cart`;
              } else if (row.fromReserve > 0) {
                sourceText = `Move ${formatAmount(row.fromReserve, mode)} from floor reserve (0 cart)`;
              } else {
                sourceText = `Bring ${formatAmount(row.fromCart, mode)}${unit} from cart`;
              }

              const deliverBtnHtml = !row.isAlwaysBring
                ? `
                  <button
                    type="button"
                    class="deliver-btn"
                    data-deliver-line="${escapeHtml(floorGroup.location.id)}::${escapeHtml(row.item.id)}::${row.isReserveRefill ? '1' : '0'}::${row.fromReserve}::${row.isChecklistSupply ? '1' : '0'}::${row.isReminder ? '1' : '0'}"
                    aria-label="Mark ${escapeHtml(row.item.name)} delivered to ${escapeHtml(formatLocationTitle(floorGroup.location))}"
                  >${row.isReminder ? 'Done ✓' : row.fromCart === 0 && row.fromReserve > 0 ? 'Moved ✓' : 'Delivered ✓'}</button>
                `
                : '';

              return `
                <div style="display:flex;align-items:stretch;gap:8px">
                  <button type="button" class="check-row${pickedClass}" style="flex:1;min-width:0" data-toggle-key="${escapeHtml(row.key)}">
                    <span class="check-box" aria-hidden="true">${row.pickedUp ? '✓' : ''}</span>
                    <div class="check-body">
                      <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                        <span class="check-title">${escapeHtml(row.item.name)}</span>
                        ${statusTag}
                      </div>
                      <div class="small muted">${escapeHtml(sourceText)}</div>
                    </div>
                  </button>
                  ${deliverBtnHtml}
                </div>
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
            <div class="small" style="font-weight:700">CART TOTALS</div>
            ${totalsHtml}
          </div>
          ${floorsHtml}
        </section>
      `;
    })
    .join('');

  return {
    title: 'Bring List',
    subtitle: `${bring.remainingLines} remaining • ${bring.pickedUpLines} on cart`,
    html: `
      <div class="small muted">Tap an item to check it onto your cart. Tap <strong>Delivered ✓</strong> once placed on a floor to update its count to target.</div>
      <div class="btn-row">
        <button type="button" class="btn btn-secondary btn-block" id="btn-clear-picked" ${bring.pickedUpLines === 0 ? 'disabled' : ''}>
          Clear Checked Items (${bring.pickedUpLines})
        </button>
      </div>
      ${groupsHtml}
      ${canWaitHtml}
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

      root.querySelectorAll('[data-deliver-line]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, itemId, resFlag, fromResRaw, supFlag, remFlag] = btn.dataset.deliverLine.split('::');
          const snap = markBringLineDelivered(
            state,
            locId,
            itemId,
            {
              isReserveRefill: resFlag === '1',
              fromReserve: Number(fromResRaw) || 0,
              isChecklistSupply: supFlag === '1',
              isReminder: remFlag === '1',
            },
            new Date()
          );
          if (!snap) return;
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction(remFlag === '1' ? 'Reminder marked done' : 'Floor updated to stocked', 'Undo', async () => {
            if (undoBringLineDelivered(state, snap)) {
              await commit();
              rerender();
              showToast('Undone');
            }
          });
        });
      });

      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
    },
  };
}

/**
 * Screen 6: Cleaning (Simple Morning / Last Run / Fruit Check / Weekly Deep Clean — zero machine names)
 */
export function renderCleaningScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
  commit,
  rerender,
}) {
  const activeFloors = state.locations.filter((loc) => loc.active);
  const doneCount = activeFloors.filter((loc) => {
    const entry = state.cleaning[loc.id];
    return activeRun === 'finishing'
      ? isFinishingCleanDone(entry, now)
      : isMorningCleanDone(entry, now);
  }).length;
  const showFloorWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);

  const floorSectionsHtml = activeFloors.length
    ? activeFloors
        .map((loc) => {
          const entry = state.cleaning[loc.id];
          const morningDone = isMorningCleanDone(entry, now);
          const finishingDone = isFinishingCleanDone(entry, now);
          const fruitDone = isFruitCheckDone(entry, now);
          const weeklyDone = isWeeklyCleanDone(entry, now);
          const floorTimer = getFloorRunningTimers(loc, now, state)[0] || null;

          const morningRow = `
            <button type="button" class="check-row${morningDone ? ' is-checked' : ''}" data-morning-clean="${escapeHtml(loc.id)}">
              <span class="check-box" aria-hidden="true">${morningDone ? '✓' : ''}</span>
              <div class="check-body">
                <div class="check-title">Morning check &amp; clean (6:30 AM)</div>
                <div class="small muted">Last done: ${escapeHtml(entry?.lastMorningAt ? formatLocalDateTime(entry.lastMorningAt, now) : 'Never')}</div>
              </div>
              <span class="pill ${morningDone ? 'pill-green' : 'pill-gray'}">${morningDone ? 'Done' : 'To do'}</span>
            </button>
          `;

          const finishingRow = `
            <button type="button" class="check-row${finishingDone ? ' is-checked' : ''}" data-finishing-clean="${escapeHtml(loc.id)}">
              <span class="check-box" aria-hidden="true">${finishingDone ? '✓' : ''}</span>
              <div class="check-body">
                <div class="check-title">Last run check &amp; clean (12:00 PM)</div>
                <div class="small muted">Last done: ${escapeHtml(entry?.lastFinishingAt ? formatLocalDateTime(entry.lastFinishingAt, now) : 'Never')}</div>
              </div>
              <span class="pill ${finishingDone ? 'pill-green' : 'pill-gray'}">${finishingDone ? 'Done' : 'To do'}</span>
            </button>
          `;

          const fruitRow = loc.hasFruitCheck
            ? `
              <button type="button" class="check-row${fruitDone ? ' is-checked' : ''}" data-fruit-check="${escapeHtml(loc.id)}">
                <span class="check-box" aria-hidden="true">${fruitDone ? '✓' : ''}</span>
                <div class="check-body">
                  <div class="check-title">Weekly fruit check</div>
                  <div class="small muted">Last checked: ${escapeHtml(entry?.lastFruitAt ? formatLocalDateTime(entry.lastFruitAt, now) : 'Never')}</div>
                </div>
                <span class="pill ${fruitDone ? 'pill-green' : 'pill-orange'}">${fruitDone ? 'Done' : 'This week'}</span>
              </button>
            `
            : '';

          const weeklyRow = showFloorWeekly
            ? `
              <button type="button" class="check-row${weeklyDone ? ' is-checked' : ''}" data-weekly-floor="${escapeHtml(loc.id)}">
                <span class="check-box" aria-hidden="true">${weeklyDone ? '✓' : ''}</span>
                <div class="check-body">
                  <div class="check-title">Weekly deep clean</div>
                  <div class="small muted">Last done: ${escapeHtml(entry?.lastWeeklyAt ? formatLocalDateTime(entry.lastWeeklyAt, now) : 'Never')}</div>
                </div>
                <span class="pill ${weeklyDone ? 'pill-green' : 'pill-gray'}">${weeklyDone ? 'Done' : 'To do'}</span>
              </button>
            `
            : '';

          const timerRow =
            loc.cleanTimerMinutes > 0
              ? `
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 2px">
                  <div style="min-width:0;flex:1">
                    <div style="font-weight:700;font-size:0.94rem">${loc.cleanTimerMinutes}-min clean timer</div>
                    <div class="small muted">${
                      floorTimer
                        ? floorTimer.isReady
                          ? 'Timer ready — tap Morning or Last run Done above'
                          : `${floorTimer.remainingMinutes} min left (ready ${floorTimer.readyTimeLabel})`
                        : 'Optional countdown timer while walking other floors'
                    }</div>
                  </div>
                  ${
                    floorTimer
                      ? renderTimerBadgeHtml(floorTimer)
                      : `<button type="button" class="btn btn-secondary btn-compact" data-start-floor-timer="${escapeHtml(loc.id)}">Start ${loc.cleanTimerMinutes}m</button>`
                  }
                </div>
              `
              : '';

          return `
            <section class="card card-stack">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <div style="font-weight:800;font-size:1.08rem">${escapeHtml(formatLocationTitle(loc))}</div>
                <button type="button" class="btn btn-secondary btn-compact" data-open-floor="${escapeHtml(loc.id)}">Open Floor ›</button>
              </div>
              ${morningRow}
              ${finishingRow}
              ${fruitRow}
              ${weeklyRow}
              ${timerRow}
            </section>
          `;
        })
        .join('')
    : `<div class="card">No active floors.</div>`;

  const weeklyNoteHtml = !showFloorWeekly
    ? `<div class="card small muted">Weekly deep cleans appear on Fridays (or turn on "Show weekly cleaning every day" in Settings). Fruit checks stay visible all week on Floors 27 &amp; 28.</div>`
    : '';

  return {
    title: 'Cleaning',
    subtitle: `${doneCount} of ${activeFloors.length} ${activeRun === 'finishing' ? 'last run' : 'morning'} done`,
    html: `
      ${isAfterWorkdayReset(now) ? `<div class="workday-banner">After 3:00 PM Reset • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>` : ''}
      ${renderRunSwitcherHtml(activeRun)}
      <div class="small muted">Daily morning &amp; last run checks reset at 3:00 PM local time to prepare for tomorrow.</div>
      ${floorSectionsHtml}
      ${weeklyNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-select-run]').forEach((btn) => {
        btn.addEventListener('click', () => setActiveRun(btn.dataset.selectRun));
      });

      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });

      root.querySelectorAll('[data-morning-clean]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleMorningClean(state, btn.dataset.morningClean, new Date());
          touchFloorInProgress(state, btn.dataset.morningClean, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-finishing-clean]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleFinishingClean(state, btn.dataset.finishingClean, new Date());
          touchFloorInProgress(state, btn.dataset.finishingClean, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-fruit-check]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleFruitCheck(state, btn.dataset.fruitCheck, new Date());
          touchFloorInProgress(state, btn.dataset.fruitCheck, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-weekly-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleWeeklyClean(state, btn.dataset.weeklyFloor, new Date());
          touchFloorInProgress(state, btn.dataset.weeklyFloor, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-start-floor-timer]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const timer = startFloorCleanTimer(state, btn.dataset.startFloorTimer, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          if (timer) {
            showToast(`Timer started • Ready at ${timer.readyTimeLabel}`);
          }
        });
      });
    },
  };
}
