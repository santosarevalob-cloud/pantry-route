import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  formatWorkdayHeading,
  getBackupReminderStatus,
  getDefaultRunId,
  getLocalDateString,
  getMachineTaskTimerStatus,
  getWeekdayName,
  isAfterWorkdayReset,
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
  isItemAlertSnoozed,
  isItemEnabledOnLocation,
  markBringLineDelivered,
  markLocationChecked,
  setFloorRunStatus,
  setLocationItemConfig,
  setLocationItemCount,
  setLocationReserveCount,
  snoozeLowAlertUntilNextDay,
  startMachineTaskTimer,
  stepLocationItemCount,
  stepLocationReserveCount,
  toggleDailyClean,
  toggleMachineTask,
  toggleWeeklyClean,
  touchFloorInProgress,
  undoBringLineDelivered,
  unsnoozeLowAlert,
} from './logic.js';
import { getMilkGraphicHtml } from './milk-art.js';
import { createMachine, FULLNESS_OPTIONS, LEVEL_STEPS, RUN_TYPES } from './seed-data.js';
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

const expandedMachinesByFloor = new Set();
const floorFilterById = new Map();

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
 * Clean tap-to-open Supply Menu for non-milk items.
 */
function openSupplyMenuModal({ state, floor, item, activeRun, commit, rerender }) {
  const isLevel = item.trackMode === 'level';

  const renderModalHtml = () => {
    const entry = getLocationItemEntry(floor, item);
    const status = getItemStockStatus(entry, item);

    let activeBlock = '';
    if (entry.alwaysBring) {
      activeBlock = `
        <div class="banner banner-info" style="padding:10px 12px">
          <div class="small" style="font-weight:700">Always bring every day (${escapeHtml(formatAmount(entry.alwaysBringQty, 'count'))} ${escapeHtml(item.unit || 'units')})</div>
          <div class="small muted">Tap Options below if you want to count this item instead.</div>
        </div>
      `;
    } else if (isLevel) {
      activeBlock = `
        <div class="card card-stack" style="padding:12px">
          <div class="small" style="font-weight:700">How full is ${escapeHtml(item.name)}?</div>
          ${renderLevelGridHtml({ item, currentVal: entry.activeCount, isReserve: false })}
        </div>
      `;
    } else {
      const displayVal = entry.activeCount === null ? '' : formatAmount(entry.activeCount, 'count');
      activeBlock = `
        <div class="card card-stack" style="padding:12px">
          <div class="small" style="font-weight:700">${escapeHtml(item.unit || 'Count')} • Target ${escapeHtml(formatAmount(entry.activeTarget, 'count'))}</div>
          <div class="counter-controls">
            <button type="button" class="step-btn" id="sm-minus">−</button>
            <input type="text" inputmode="${item.allowHalfSteps ? 'decimal' : 'numeric'}" class="count-input" id="sm-input" value="${escapeHtml(displayVal)}" placeholder="—">
            <button type="button" class="step-btn" id="sm-plus">+</button>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sm-out">Out (0)</button>
            <button type="button" class="btn btn-primary btn-compact" style="flex:1.4" id="sm-full">Full (${escapeHtml(formatAmount(entry.activeTarget, 'count'))}) ✓</button>
          </div>
        </div>
      `;
    }

    let reserveBlock = '';
    if (entry.reserveEnabled && !entry.alwaysBring) {
      reserveBlock = isLevel
        ? `
          <div class="reserve-box">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span class="stock-sub-label" style="margin:0">Reserve</span>
              ${reserveBadgeHtml(getReserveStockStatus(entry, item))}
            </div>
            ${renderLevelGridHtml({ item, currentVal: entry.reserveCount, isReserve: true })}
          </div>
        `
        : `
          <div class="reserve-box">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <span class="stock-sub-label" style="margin:0">Reserve (target ${escapeHtml(formatAmount(entry.reserveTarget, 'count'))})</span>
              ${reserveBadgeHtml(getReserveStockStatus(entry, item))}
            </div>
            <div class="counter-controls">
              <button type="button" class="step-btn" id="sm-res-minus">−</button>
              <input type="text" inputmode="decimal" class="count-input" id="sm-res-input" value="${escapeHtml(entry.reserveCount === null ? '' : formatAmount(entry.reserveCount, 'count'))}" placeholder="—">
              <button type="button" class="step-btn" id="sm-res-plus">+</button>
            </div>
          </div>
        `;
    }

    return `
      <div class="card-stack">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <div class="small muted">${escapeHtml(item.unit || 'units')}</div>
          ${statusBadgeHtml(status, entry, item)}
        </div>
        ${activeBlock}
        ${reserveBlock}
        <div class="btn-row">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sm-more-opts">Options & Reserve ›</button>
          <button type="button" class="btn btn-primary btn-compact" style="flex:1" id="sm-done">Done</button>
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
        modalRoot.querySelectorAll('[data-active-level]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            setLocationItemCount(state, floor.id, item.id, Number(btn.dataset.activeLevel), new Date());
            await refreshAll();
          });
        });
        modalRoot.querySelectorAll('[data-reserve-level]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            setLocationReserveCount(state, floor.id, item.id, Number(btn.dataset.reserveLevel), new Date());
            await refreshAll();
          });
        });

        const minusBtn = modalRoot.querySelector('#sm-minus');
        const plusBtn = modalRoot.querySelector('#sm-plus');
        const outBtn = modalRoot.querySelector('#sm-out');
        const fullBtn = modalRoot.querySelector('#sm-full');
        const inp = modalRoot.querySelector('#sm-input');

        if (minusBtn && plusBtn && inp) {
          minusBtn.addEventListener('click', async () => {
            stepLocationItemCount(state, floor.id, item.id, -1, new Date());
            await refreshAll();
          });
          plusBtn.addEventListener('click', async () => {
            stepLocationItemCount(state, floor.id, item.id, 1, new Date());
            await refreshAll();
          });
          outBtn.addEventListener('click', async () => {
            setLocationItemCount(state, floor.id, item.id, 0, new Date());
            await refreshAll();
          });
          fullBtn.addEventListener('click', async () => {
            fillItemToTarget(state, floor.id, item.id, new Date());
            await refreshAll('Filled to target');
          });
          inp.addEventListener('focus', () => inp.select());
          inp.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') inp.blur();
          });
          inp.addEventListener('change', async () => {
            const cleaned = inp.value.trim().replace(/[^0-9.]/g, '');
            const nextVal = cleaned === '' ? null : Number(cleaned);
            setLocationItemCount(state, floor.id, item.id, nextVal, new Date());
            await refreshAll();
          });
        }

        const resMinus = modalRoot.querySelector('#sm-res-minus');
        const resPlus = modalRoot.querySelector('#sm-res-plus');
        const resInp = modalRoot.querySelector('#sm-res-input');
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

        modalRoot.querySelector('#sm-more-opts').addEventListener('click', () => {
          close();
          openItemOptionsModal({ state, floor, item, commit, rerender });
        });
        modalRoot.querySelector('#sm-done').addEventListener('click', () => close());
      };

      bindBody();
    },
  });
}

/**
 * Screen 1: Home (Focused cleanly on the Walk per user preference)
 */
export function renderHomeScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
}) {
  const alerts = computeAlerts(state, now);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const progress = getRouteProgressSummary(state, activeRun, now);
  const resumeFloor = getRecommendedResumeFloor(state, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const after3Pm = isAfterWorkdayReset(now);
  const backupReminder = getBackupReminderStatus(state.lastBackupAt, state.createdAt, now, 7);

  const activeTimerBadges = [];
  for (const loc of activeFloors) {
    for (const timer of getFloorRunningTimers(loc, now)) {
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
    const hasReadyOnResume = getFloorRunningTimers(resumeFloor, now).some((t) => t.isReady);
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
        <div class="banner-title">${escapeHtml(formatLocationTitle(readyTimer.loc))}: ${escapeHtml(readyTimer.timer.task.name)} timer ready!</div>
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

  const backupBannerHtml = backupReminder.overdue
    ? `
      <div class="banner banner-orange" data-testid="backup-reminder">
        <div class="banner-title">Backup reminder</div>
        <div class="small">
          ${
            backupReminder.neverBackedUp
              ? `Save a backup copy in Settings to protect your route.`
              : `Last backup was ${backupReminder.daysAgo} days ago.`
          }
        </div>
        <button type="button" class="btn btn-primary btn-compact" data-nav="settings">
          Open Backup
        </button>
      </div>
    `
    : '';

  let alertCardClass = 'banner banner-green';
  let alertHeadline = 'All clear — no alerts';
  if (alerts.totalCount > 0) {
    alertHeadline = `${alerts.totalCount} ${alerts.totalCount === 1 ? 'alert' : 'alerts'} to check`;
    alertCardClass =
      alerts.expired.length > 0 || alerts.out.length > 0
        ? 'banner banner-red'
        : 'banner banner-orange';
  }

  return {
    title: 'Pantry Route',
    subtitle: '',
    html: `
      <div class="home-date">${escapeHtml(formatTodayHeading(now))}</div>

      ${after3BannerHtml}
      ${renderRunSwitcherHtml(activeRun)}
      ${backupBannerHtml}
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
          const summary = getLocationStatusSummary(loc, state.items, categoryMap, alerts, now);
          const runStatus = getFloorRunStatus(state, loc.id, activeRun, now);
          const timers = getFloorRunningTimers(loc, now);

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
                ? 'Twice daily (Morning & Finishing)'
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
                <option value="twice_daily">Twice daily (Morning & Finishing)</option>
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
            startedAt: null,
            lastDoneAt: null,
            lastDoneDate: null,
            lastDoneWeekKey: null,
            lastDoneMorningDate: null,
            lastDoneFinishingDate: null,
            prevLastDoneAt: null,
            prevLastDoneDate: null,
            prevLastDoneWeekKey: null,
            prevLastDoneMorningDate: null,
            prevLastDoneFinishingDate: null,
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
  const typeMap = buildMachineTypeMap(state.machineTypes);
  const alerts = computeAlerts(state, now);
  const summary = getLocationStatusSummary(floor, state.items, categoryMap, alerts, now);
  const expiringSoonDays = state.settings.expiringSoonDays;

  const activeFloors = state.locations.filter((loc) => loc.active);
  const activeIdx = activeFloors.findIndex((loc) => loc.id === floor.id);
  const nextFloor = getNextActiveFloor(state, floor.id, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const runStatus = getFloorRunStatus(state, floor.id, activeRun, now);
  const runningTimers = getFloorRunningTimers(floor, now);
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
                <div class="banner-title">${escapeHtml(t.machine.name)} — ${escapeHtml(t.task.name)} timer ready!</div>
                <div class="small">Tap Done in Cleaning below to finish this floor.</div>
              </div>
            `
            : `
              <div class="banner banner-info">
                <div class="banner-title">${escapeHtml(t.machine.name)} — ${escapeHtml(t.task.name)} (${t.remainingMinutes} min left)</div>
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
  const dailyDone = isDailyCleanDone(cleaningEntry, now);
  const weeklyDone = isWeeklyCleanDone(cleaningEntry, now);
  const showFloorWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);

  const dueMachineTasks = [];
  for (const machine of floor.machines || []) {
    for (const task of machine.tasks || []) {
      if (!shouldShowMachineTask(task, now, state.settings.alwaysShowWeeklyClean)) continue;
      dueMachineTasks.push({
        machine,
        task,
        done: isMachineTaskDone(task, now, activeRun),
        timer: task.minutes ? getMachineTaskTimerStatus(task, now) : null,
      });
    }
  }
  const pendingCleanCount =
    (dailyDone ? 0 : 1) +
    (showFloorWeekly && !weeklyDone ? 1 : 0) +
    dueMachineTasks.filter((x) => !x.done).length;

  // Pre-scan enabled items into Milks (picture grid) vs clean Pantry/Supply rows
  const enabledAll = [];
  let needsCount = 0;

  for (const item of state.items) {
    if (!isItemEnabledOnLocation(floor, item, categoryMap)) continue;
    const entry = getLocationItemEntry(floor, item);
    const status = getItemStockStatus(entry, item);
    const resStatus = getReserveStockStatus(entry, item);
    const isSnoozed = isItemAlertSnoozed(entry, now);
    const hasExpAlert =
      item.tracksExpiration &&
      floor.expirations.some(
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

  const filterBarHtml = `
    <div class="filter-row" role="tablist" aria-label="Filter floor checklist">
      <button type="button" class="filter-chip${activeFilter === 'all' ? ' is-active' : ''}" data-floor-filter="all">All (${enabledAll.length})</button>
      <button type="button" class="filter-chip${activeFilter === 'needs' ? ' is-active' : ''}" data-floor-filter="needs">Needs check (${needsCount})</button>
      <button type="button" class="filter-chip${activeFilter === 'cleaning' ? ' is-active' : ''}" data-floor-filter="cleaning">Cleaning (${pendingCleanCount})</button>
    </div>
  `;

  // 1) Milk Picture Grid (expiration-tracked items, clean visual tiles)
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

                // Urgent date badge on tile corner if any expiration is expired or soon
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

  // 2) Clean 1-Line Coffee & Supplies List
  let categoriesHtml = '';
  if (activeFilter !== 'cleaning') {
    categoriesHtml = state.categories
      .map((cat) => {
        const catItems = state.items.filter((item) => {
          if (item.tracksExpiration) return false;
          const info = enabledById.get(item.id);
          if (!info || item.categoryId !== cat.id) return false;
          if (activeFilter === 'needs') return info.needsAttention;
          return true;
        });
        if (catItems.length === 0) return '';

        const rowsHtml = catItems
          .map((item) => {
            const { entry, status, resStatus } = enabledById.get(item.id);
            const isLevel = item.trackMode === 'level';
            let pillCls = 'pill-gray';
            let pillText = '—';

            if (status === 'always_bring') {
              pillCls = 'pill-info';
              pillText = `Always (${formatAmount(entry.alwaysBringQty, 'count')})`;
            } else if (status === 'out') {
              pillCls = 'pill-red';
              pillText = isLevel ? 'Empty' : 'OUT';
            } else if (status === 'low') {
              pillCls = 'pill-orange';
              pillText = isLevel
                ? `${formatAmount(entry.activeCount, 'level')} Low`
                : `${formatAmount(entry.activeCount, 'count')} Low`;
            } else if (status === 'ok') {
              pillCls = 'pill-green';
              pillText = isLevel
                ? `${formatAmount(entry.activeCount, 'level')} ✓`
                : `${formatAmount(entry.activeCount, 'count')}/${formatAmount(entry.activeTarget, 'count')} ✓`;
            }

            const resDot =
              resStatus === 'empty' || resStatus === 'low'
                ? `<span class="pill pill-orange" style="font-size:0.72rem;padding:2px 7px">Res</span>`
                : '';

            return `
              <button type="button" class="clean-row-btn" data-open-supply="${escapeHtml(item.id)}">
                <span style="font-weight:700;font-size:0.98rem;min-width:0">${escapeHtml(item.name)}</span>
                <div class="pill-row">
                  ${resDot}
                  <span class="pill ${pillCls}">${escapeHtml(pillText)}</span>
                </div>
              </button>
            `;
          })
          .join('');

        return `
          <section class="card-stack">
            <h3 class="section-heading">${escapeHtml(cat.name)}</h3>
            <div class="clean-list-card">${rowsHtml}</div>
          </section>
        `;
      })
      .join('');

    if (!milkGridSectionHtml && !categoriesHtml) {
      if (activeFilter === 'needs') {
        categoriesHtml = `
          <div class="banner banner-green">
            <div class="banner-title">Everything checked!</div>
            <div class="small">All enabled items here look good.</div>
          </div>
        `;
      } else {
        categoriesHtml = `<div class="card">No items enabled on this floor yet.</div>`;
      }
    }
  }

  // 3) Embedded Floor & Machine Cleaning card
  const dailyCleanRowHtml = `
    <button type="button" class="check-row${dailyDone ? ' is-checked' : ''}" data-daily-floor="${escapeHtml(floor.id)}">
      <span class="check-box" aria-hidden="true">${dailyDone ? '✓' : ''}</span>
      <div class="check-body">
        <div class="check-title">Floor daily clean</div>
        <div class="small muted">Last done: ${escapeHtml(cleaningEntry?.lastDailyAt ? formatLocalDateTime(cleaningEntry.lastDailyAt, now) : 'Never')}</div>
      </div>
      <span class="pill ${dailyDone ? 'pill-green' : 'pill-gray'}">${dailyDone ? 'Done' : 'To do'}</span>
    </button>
  `;

  const weeklyCleanRowHtml = showFloorWeekly
    ? `
      <button type="button" class="check-row${weeklyDone ? ' is-checked' : ''}" data-weekly-floor="${escapeHtml(floor.id)}">
        <span class="check-box" aria-hidden="true">${weeklyDone ? '✓' : ''}</span>
        <div class="check-body">
          <div class="check-title">Floor weekly deep clean</div>
          <div class="small muted">Last done: ${escapeHtml(cleaningEntry?.lastWeeklyAt ? formatLocalDateTime(cleaningEntry.lastWeeklyAt, now) : 'Never')}</div>
        </div>
        <span class="pill ${weeklyDone ? 'pill-green' : 'pill-gray'}">${weeklyDone ? 'Done' : 'To do'}</span>
      </button>
    `
    : '';

  const machineTaskRowsHtml = dueMachineTasks
    .map(({ machine, task, done, timer }) => {
      const schedText =
        task.schedule === 'twice_daily'
          ? `Morning & Finishing (${runMeta.shortLabel})`
          : task.schedule === 'weekly'
          ? `Weekly (${getWeekdayName(task.weeklyDay)})`
          : 'Daily';
      const minText = task.minutes ? ` • ${task.minutes} min` : '';
      const lastText = task.lastDoneAt ? formatLocalDateTime(task.lastDoneAt, now) : 'Never';
      const statusPill = done
        ? `<span class="pill pill-green">Done</span>`
        : timer
        ? `<span class="pill ${timer.isReady ? 'pill-green' : 'pill-info'}">${timer.isReady ? 'Ready' : `${timer.remainingMinutes}m`}</span>`
        : `<span class="pill pill-gray">To do</span>`;

      const timerSubHtml = !done && timer ? `<div style="margin-top:4px">${renderTimerBadgeHtml(timer)}</div>` : '';

      const startTimerBtn =
        task.minutes && !done && !timer
          ? `<button type="button" class="btn btn-secondary btn-compact" data-start-timer="${escapeHtml(floor.id)}::${escapeHtml(machine.id)}::${escapeHtml(task.id)}">Start ${task.minutes}m</button>`
          : '';

      return `
        <div style="display:flex;align-items:stretch;gap:8px">
          <button type="button" class="check-row${done ? ' is-checked' : ''}" style="flex:1;min-width:0" data-machine-task="${escapeHtml(floor.id)}::${escapeHtml(machine.id)}::${escapeHtml(task.id)}">
            <span class="check-box" aria-hidden="true">${done ? '✓' : ''}</span>
            <div class="check-body">
              <div class="check-title">${escapeHtml(machine.name)} — ${escapeHtml(task.name)}</div>
              <div class="small muted">${escapeHtml(schedText + minText)} • Last: ${escapeHtml(lastText)}</div>
              ${timerSubHtml}
            </div>
            ${statusPill}
          </button>
          ${startTimerBtn}
        </div>
      `;
    })
    .join('');

  const showCleaningCard =
    activeFilter === 'all' ||
    activeFilter === 'cleaning' ||
    (activeFilter === 'needs' && pendingCleanCount > 0);

  const cleaningSectionHtml = showCleaningCard
    ? `
      <section class="card card-stack" id="floor-cleaning-section">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="font-weight:800;font-size:1rem">Cleaning</div>
          <span class="pill ${pendingCleanCount === 0 ? 'pill-green' : 'pill-gray'}">${
            pendingCleanCount === 0 ? 'All done ✓' : `${pendingCleanCount} to do`
          }</span>
        </div>
        ${dailyCleanRowHtml}
        ${weeklyCleanRowHtml}
        ${machineTaskRowsHtml}
      </section>
    `
    : '';

  // Collapsible Machines tucked below Cleaning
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
          return `
            <button type="button" class="machine-row-btn" data-edit-machine="${escapeHtml(m.id)}">
              <div style="min-width:0;flex:1">
                <div style="font-weight:700">${escapeHtml(m.name)} <span class="small muted">(${escapeHtml(typeName)})</span></div>
              </div>
              <div class="pill-row">${confPill}<span aria-hidden="true" style="font-weight:700;color:var(--text-muted)">›</span></div>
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
      ${categoriesHtml}
      ${cleaningSectionHtml}

      <div class="route-action-bar">
        <button type="button" class="btn btn-secondary" id="btn-pause-next-floor">${escapeHtml(pauseBtnLabel)}</button>
        <button type="button" class="btn btn-primary" id="btn-finish-floor">${escapeHtml(finishBtnLabel)}</button>
      </div>

      ${machinesSectionHtml}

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

      // Top-right ••• Floor Tools modal (Fill All, Mark Checked, Run Switch, Floor Info)
      const toolsBtn = document.getElementById('btn-floor-tools');
      if (toolsBtn) {
        toolsBtn.addEventListener('click', () => {
          openModal({
            title: `${formatLocationTitle(floor)} Options`,
            bodyHtml: `
              <div class="card-stack">
                ${renderRunSwitcherHtml(activeRun)}
                <button type="button" class="btn btn-secondary btn-block" id="ft-fill-all">Fill All Items to Target</button>
                <button type="button" class="btn btn-secondary btn-block" id="ft-mark-checked">Mark Floor Checked Now</button>
                <button type="button" class="btn btn-secondary btn-block" id="ft-floor-info">Edit Floor & Enabled Items ›</button>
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
                  title: 'Fill everything to target?',
                  message: `Set every counted item on ${formatLocationTitle(floor)} to its full target?`,
                  confirmLabel: 'Fill Everything',
                  cancelLabel: 'Cancel',
                  dangerous: false,
                });
                if (!ok) return;
                const nowClick = new Date();
                fillAllLocationItemsToTarget(state, floor.id, nowClick);
                touchFloorInProgress(state, floor.id, activeRun, nowClick);
                await commit();
                showToast('Floor filled to target');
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

      // Milk Pictures -> open Milk Menu popup
      root.querySelectorAll('[data-open-milk]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openMilk);
          if (item) {
            openMilkMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      // Supply Rows -> open Supply Menu popup
      root.querySelectorAll('[data-open-supply]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openSupply);
          if (item) {
            openSupplyMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      root.querySelector('#btn-toggle-machines').addEventListener('click', () => {
        if (expandedMachinesByFloor.has(floor.id)) expandedMachinesByFloor.delete(floor.id);
        else expandedMachinesByFloor.add(floor.id);
        rerender();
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
        const check = getFloorFinishCheck(state, floor.id, new Date());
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
              <div class="small muted">Uncounted items stay marked <strong>Not counted</strong> so they won't trigger fake low alerts.</div>
              <button type="button" class="btn btn-primary btn-block" id="ff-keep-checking">Keep Checking</button>
              <button type="button" class="btn btn-secondary btn-block" id="ff-pause-next">${
                nextFloor
                  ? `Pause & Go to ${escapeHtml(formatLocationTitle(nextFloor))}`
                  : 'Pause Floor for Later'
              }</button>
              <button type="button" class="btn btn-secondary btn-block" id="ff-finish-anyway">Finish Anyway (Keep Uncounted)</button>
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

      // Floor & machine cleaning controls
      root.querySelectorAll('[data-daily-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          toggleDailyClean(state, btn.dataset.dailyFloor, nowClick);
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

      root.querySelectorAll('[data-start-timer]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, machId, taskId] = btn.dataset.startTimer.split('::');
          const timer = startMachineTaskTimer(state, locId, machId, taskId, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          if (timer) {
            showToast(`Timer started • Ready at ${timer.readyTimeLabel} — tap Pause to walk other floors`);
          }
        });
      });

      root.querySelectorAll('[data-machine-task]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, machId, taskId] = btn.dataset.machineTask.split('::');
          const nowClick = new Date();
          toggleMachineTask(state, locId, machId, taskId, nowClick, activeRun);
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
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
export function renderAlertsScreen({ state, now, navigate, commit, rerender }) {
  const alerts = computeAlerts(state, now);

  if (alerts.totalCount === 0 && alerts.reserveLow.length === 0 && alerts.snoozed.length === 0) {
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

  const lowHtml = alerts.low.length
    ? `
      <section class="card-stack">
        <h3 class="section-heading">Low (Active) (${alerts.low.length})</h3>
        ${alerts.low
          .map((a) => {
            const line =
              a.item.trackMode === 'level'
                ? 'Active: 1/4 or lower'
                : `${formatAmount(a.entry.activeCount, 'count')} / Target ${formatAmount(a.entry.activeTarget, 'count')} (Low ≤ ${formatAmount(a.entry.activeLowAt, 'count')})`;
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
      ? `<div class="banner banner-green"><div class="banner-title">No Active alerts</div><div class="small">Active counter supplies and dates look fine.</div></div>`
      : '';

  return {
    title: 'Alerts',
    subtitle: `${alerts.totalCount} active • Tap any alert to open floor`,
    html: `${activeEmptyHtml}${expiredHtml}${soonHtml}${outHtml}${lowHtml}${reserveHtml}${snoozedHtml}`,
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
              if (row.isAlwaysBring) statusTag = `<span class="pill pill-info">Always</span>`;
              else if (row.isReserveRefill) statusTag = `<span class="pill pill-orange">Reserve</span>`;
              else if (row.status === 'out') statusTag = `<span class="pill pill-red">OUT</span>`;
              else statusTag = `<span class="pill pill-orange">LOW</span>`;

              let sourceText = '';
              if (row.isAlwaysBring) {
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
                    data-deliver-line="${escapeHtml(floorGroup.location.id)}::${escapeHtml(row.item.id)}::${row.isReserveRefill ? '1' : '0'}::${row.fromReserve}"
                    aria-label="Mark ${escapeHtml(row.item.name)} delivered to ${escapeHtml(formatLocationTitle(floorGroup.location))}"
                  >${row.fromCart === 0 && row.fromReserve > 0 ? 'Moved ✓' : 'Delivered ✓'}</button>
                `
                : '';

              return `
                <div style="display:flex;align-items:stretch;gap:8px">
                  <button type="button" class="check-row${pickedClass}" style="flex:1;min-width:0" data-toggle-key="${escapeHtml(row.key)}">
                    <span class="check-box" aria-hidden="true">${row.pickedUp ? '✓' : ''}</span>
                    <div class="check-body">
                      <div class="check-title">${escapeHtml(row.item.name)}</div>
                      <div class="small muted">${escapeHtml(sourceText)}</div>
                    </div>
                    ${statusTag}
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
          const [locId, itemId, resFlag, fromResRaw] = btn.dataset.deliverLine.split('::');
          const snap = markBringLineDelivered(
            state,
            locId,
            itemId,
            {
              isReserveRefill: resFlag === '1',
              fromReserve: Number(fromResRaw) || 0,
            },
            new Date()
          );
          if (!snap) return;
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction('Floor updated to target', 'Undo', async () => {
            if (undoBringLineDelivered(state, snap)) {
              await commit();
              rerender();
              showToast('Delivery undone');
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
 * Screen 6: Cleaning (Floor Daily/Weekly + Repeating Machine Tasks under each floor)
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
  const dailyDoneCount = activeFloors.filter((loc) =>
    isDailyCleanDone(state.cleaning[loc.id], now)
  ).length;
  const showFloorWeekly = shouldShowWeeklyClean(now, state.settings.alwaysShowWeeklyClean);
  const runMeta = getRunMeta(activeRun);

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
              const done = isMachineTaskDone(task, now, activeRun);
              const timer = task.minutes ? getMachineTaskTimerStatus(task, now) : null;
              const schedText =
                task.schedule === 'twice_daily'
                  ? `Morning & Finishing (${runMeta.shortLabel})`
                  : task.schedule === 'weekly'
                  ? `Weekly (${getWeekdayName(task.weeklyDay)})`
                  : 'Daily';
              const minText = task.minutes ? ` • ${task.minutes} min` : '';
              const lastText = task.lastDoneAt ? formatLocalDateTime(task.lastDoneAt, now) : 'Never';
              const statusPill = done
                ? `<span class="pill pill-green">Done</span>`
                : timer
                ? `<span class="pill ${timer.isReady ? 'pill-green' : 'pill-info'}">${timer.isReady ? 'Ready' : `${timer.remainingMinutes}m`}</span>`
                : `<span class="pill pill-gray">To do</span>`;

              const timerSubHtml = !done && timer ? `<div style="margin-top:4px">${renderTimerBadgeHtml(timer)}</div>` : '';

              const startTimerBtn =
                task.minutes && !done && !timer
                  ? `<button type="button" class="btn btn-secondary btn-compact" data-start-timer="${escapeHtml(loc.id)}::${escapeHtml(machine.id)}::${escapeHtml(task.id)}">Start ${task.minutes}m</button>`
                  : '';

              machineRows.push(`
                <div style="display:flex;align-items:stretch;gap:8px">
                  <button type="button" class="check-row${done ? ' is-checked' : ''}" style="flex:1;min-width:0" data-machine-task="${escapeHtml(loc.id)}::${escapeHtml(machine.id)}::${escapeHtml(task.id)}">
                    <span class="check-box" aria-hidden="true">${done ? '✓' : ''}</span>
                    <div class="check-body">
                      <div class="check-title">${escapeHtml(machine.name)} — ${escapeHtml(task.name)}</div>
                      <div class="small muted">${escapeHtml(schedText + minText)} • Last: ${escapeHtml(lastText)}</div>
                      ${timerSubHtml}
                    </div>
                    ${statusPill}
                  </button>
                  ${startTimerBtn}
                </div>
              `);
            }
          }

          return `
            <section class="card card-stack">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <div style="font-weight:800;font-size:1.08rem">${escapeHtml(formatLocationTitle(loc))}</div>
                <button type="button" class="btn btn-secondary btn-compact" data-open-floor="${escapeHtml(loc.id)}">Open Floor ›</button>
              </div>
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
    subtitle: `${dailyDoneCount} of ${activeFloors.length} floors cleaned`,
    html: `
      ${isAfterWorkdayReset(now) ? `<div class="workday-banner">After 3:00 PM Reset • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>` : ''}
      ${renderRunSwitcherHtml(activeRun)}
      <div class="small muted">Daily & walk tasks reset at 3:00 PM local time to prepare for the next day.</div>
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

      root.querySelectorAll('[data-daily-floor]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          toggleDailyClean(state, btn.dataset.dailyFloor, new Date());
          touchFloorInProgress(state, btn.dataset.dailyFloor, activeRun, new Date());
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

      root.querySelectorAll('[data-start-timer]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, machId, taskId] = btn.dataset.startTimer.split('::');
          const timer = startMachineTaskTimer(state, locId, machId, taskId, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          if (timer) {
            showToast(`Timer started • Ready at ${timer.readyTimeLabel}`);
          }
        });
      });

      root.querySelectorAll('[data-machine-task]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, machId, taskId] = btn.dataset.machineTask.split('::');
          toggleMachineTask(state, locId, machId, taskId, new Date(), activeRun);
          touchFloorInProgress(state, locId, activeRun, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
        });
      });
    },
  };
}
