import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  formatWorkdayHeading,
  getDefaultRunId,
  getLocalDateString,
  isAfterWorkdayReset,
  parseFlexibleDateInput,
} from './dates.js';
import {
  addFloorReminder,
  addLocationExpiration,
  addNewMilkCarton,
  buildCategoryMap,
  buildItemMap,
  checkAllCategoryItems,
  computeAlerts,
  computeBringList,
  deleteFloorReminder,
  deleteLocationExpiration,
  fillAllLocationItemsToTarget,
  fillItemToTarget,
  formatAmount,
  formatLocationTitle,
  getAdjacentActiveFloor,
  getFloorEspressoPowderSchedule,
  getFloorFinishCheck,
  getFloorRunStatus,
  getItemStockStatus,
  getLocationItemEntry,
  getLocationStatusSummary,
  getNextActiveFloor,
  getRecommendedResumeFloor,
  getRouteProgressSummary,
  getSortedChecklistItems,
  getSortedFloorReminders,
  getSupplyChecklistStatus,
  getSupplyEffectiveSchedule,
  getUrgencyMeta,
  isEspressoOrPowderItem,
  isItemAlertSnoozed,
  isItemEnabledOnLocation,
  isItemFullyOutOfStock,
  isVisualCheckMinimalItem,
  markAllRemindersDone,
  markBringLineDelivered,
  markLocationChecked,
  recordActionHistory,
  replaceMilkExpiration,
  setFloorReminderPriority,
  setFloorRunStatus,
  setItemFullyOutOfStock,
  setLocationItemConfig,
  setLocationItemCount,
  setMilkAlertPriority,
  setSupplyPriority,
  snoozeLowAlertUntilNextDay,
  stepLocationItemCount,
  toggleFloorReminderDone,
  toggleNoteDone,
  toggleSupplyChecked,
  touchFloorInProgress,
  undoBatchAction,
  undoBringLineDelivered,
  unsnoozeLowAlert,
} from './logic.js';
import { getMilkGraphicHtml, getPodGraphicHtml, getSnackGraphicHtml, getSnackPhotoKey } from './milk-art.js';
import {
  FLAVIA_POD_ITEM_IDS,
  NESPRESSO_POD_ITEM_IDS,
  ROUGH_LEVEL_STEPS,
  RUN_TYPES,
  URGENCY_LEVELS,
  isMilkItem,
  isRoughSnackItem,
} from './seed-data.js';
import {
  confirmAction,
  escapeHtml,
  ICONS,
  openModal,
  showToast,
  showToastWithAction,
} from './ui-helpers.js';

const floorFilterById = new Map();
const expandedEspressoFloorIds = new Set();
const expandedSuppliesFloorIds = new Set();
const bringFilterState = {
  includeOut: false,
  includeLow: false,
  includeWait: false,
  includeAlways: false,
};
const alertFilterState = {
  search: '',
  floorId: 'all',
  itemId: 'all',
  type: 'all',
};
let floorSwipeAbortController = null;

function clearFloorSwipeListeners() {
  if (floorSwipeAbortController) {
    floorSwipeAbortController.abort();
    floorSwipeAbortController = null;
  }
}

const SEARCH_ICON_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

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

function statusBadgeHtml(status, entry, item) {
  if (status === 'always_bring') {
    return `<span class="pill pill-wait">Always (${formatAmount(entry.alwaysBringQty, 'count')})</span>`;
  }
  if (status === 'out') {
    return `<span class="pill pill-plum">OUT</span>`;
  }
  if (status === 'low') {
    return `<span class="pill pill-low">LOW</span>`;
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

function supplyStatusBadgeHtml(status, entry, isWeekly = false) {
  if (status === 'now') return `<span class="pill pill-now">Needed now</span>`;
  if (status === 'next') return `<span class="pill pill-next">Next run</span>`;
  if (status === 'wait') return `<span class="pill pill-wait">Can wait</span>`;
  if (status === 'ok') {
    return `<span class="pill pill-green">${isWeekly ? 'This week ✓' : 'Checked ✓'}</span>`;
  }
  if (status === 'always_bring') {
    return `<span class="pill pill-wait">Every day (${escapeHtml(formatAmount(entry.alwaysBringQty, 'count'))})</span>`;
  }
  return `<span class="pill pill-gray">To check</span>`;
}

function reminderPriorityBadgeHtml(rem) {
  if (rem.done) return `<span class="pill pill-green">Done ✓</span>`;
  if (rem.priority === 'now') return `<span class="pill pill-now">Needed now</span>`;
  if (rem.priority === 'wait') return `<span class="pill pill-wait">Can wait</span>`;
  return `<span class="pill pill-next">Next run</span>`;
}

function openPhotoPreviewModal(title, photoDataUrl, subtitle = '') {
  if (!photoDataUrl) return;
  openModal({
    title,
    bodyHtml: `
      <div class="card-stack">
        ${subtitle ? `<div class="small muted">${escapeHtml(subtitle)}</div>` : ''}
        <img src="${escapeHtml(photoDataUrl)}" alt="Saved expiration date photo" class="photo-viewer-img">
        <button type="button" class="btn btn-primary btn-block" id="photo-viewer-close">Done</button>
      </div>
    `,
    onMount(modalRoot, close) {
      modalRoot.querySelector('#photo-viewer-close').addEventListener('click', close);
    },
  });
}

function compressImageFileToDataUrl(file, maxWidth = 640, quality = 0.65) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read photo'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Could not decode photo'));
      img.onload = () => {
        const scale = img.width > maxWidth ? maxWidth / img.width : 1;
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(reader.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        try {
          resolve(canvas.toDataURL('image/jpeg', quality));
        } catch {
          resolve(String(reader.result || ''));
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function openAddReminderModal({ state, floor, commit, rerender }) {
  let chosenPriority = 'next';

  const bodyHtml = `
    <form id="add-rem-form" class="card-stack">
      <div class="field">
        <label class="field-label" for="rem-text">What is needed or reminder?</label>
        <input id="rem-text" type="text" class="input" required placeholder="e.g. Check fruit basket or wipe counter">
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
        <div class="small muted">Choose priority for ${escapeHtml(formatLocationTitle(floor))}</div>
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
          setFloorReminderPriority(state, floor.id, reminder.id, btn.dataset.pickRemPrio, new Date());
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

function openAddMilkDateModal({
  state,
  floor,
  item,
  now,
  activeRun = 'daily',
  replaceMode = false,
  addCartonMode = false,
  replaceExpirationId = null,
  commit,
  rerender,
}) {
  const expiringSoonDays = state.settings.expiringSoonDays;
  const allItemExps = (floor.expirations || [])
    .filter((e) => e.itemId === item.id)
    .sort((a, b) => a.date.localeCompare(b.date));
  const targetExp = replaceMode
    ? (replaceExpirationId ? allItemExps.find((e) => e.id === replaceExpirationId) || null : allItemExps[0] || null)
    : null;
  const currentExps = replaceMode ? (targetExp ? [targetExp] : []) : allItemExps;
  const otherSavedCount = replaceMode && targetExp ? allItemExps.filter((e) => e.id !== targetExp.id).length : 0;
  const hasExpired = currentExps.some(
    (e) => classifyExpiration(e.date, expiringSoonDays, now)?.status === 'expired'
  );

  const currentDatesHtml = currentExps.length
    ? currentExps
        .map((exp) => {
          const cls = classifyExpiration(exp.date, expiringSoonDays, now);
          const extra = cls ? ` • ${cls.label}` : '';
          return `<div class="small" style="font-weight:600">${escapeHtml(formatLocalDate(exp.date) + extra)}</div>`;
        })
        .join('') +
      (otherSavedCount > 0
        ? `<div class="small muted">${otherSavedCount === 1 ? '1 other saved date stays unchanged.' : `${otherSavedCount} other saved dates stay unchanged.`}</div>`
        : '') +
      (addCartonMode
        ? `<div class="small muted">Existing count &amp; date(s) stay saved so the older milk gets finished first.</div>`
        : '')
    : `<div class="small muted">No date saved yet</div>`;

  const isSnack = isRoughSnackItem(item);
  const modalTitle = replaceMode
    ? `Replace ${item.name} — ${formatLocationTitle(floor)}`
    : addCartonMode
    ? `Add ${item.name} Carton — ${formatLocationTitle(floor)}`
    : `${item.name} — Expiration Date`;
  const boxLabel = replaceMode
    ? 'Current date (will be replaced)'
    : addCartonMode
    ? 'Keeping existing date(s)'
    : isSnack
    ? 'Current snack date'
    : 'Current milk date';
  const submitLabel = replaceMode
    ? 'Save & Replace'
    : addCartonMode
    ? 'Add Carton (+1)'
    : 'Save Date';

  openModal({
    title: modalTitle,
    bodyHtml: `
      <form id="milk-date-form" class="card-stack">
        <div class="current-date-box${hasExpired ? ' is-expired' : ''}">
          <div class="small muted" style="font-weight:600;text-transform:uppercase;font-size:0.72rem;letter-spacing:0.05em">
            ${boxLabel}
          </div>
          ${currentDatesHtml}
        </div>

        <button type="button" class="scan-text-btn" id="md-scan-btn">
          ${ICONS.camera}
          <span>${isSnack ? 'Scan date from package (iPhone Scan Text)' : 'Scan date from jug (iPhone Scan Text)'}</span>
        </button>
        <div id="md-scan-hint" class="small muted" hidden>
          Tap inside the date box below, then tap the iPhone <strong>Scan Text</strong> icon on the keyboard or menu to read the printed date offline.
        </div>

        <div class="field">
          <label class="field-label" for="md-date-input">${replaceMode || addCartonMode ? 'New carton expiration date' : 'Expiration date'}</label>
          <div class="date-input-combo">
            <input
              id="md-date-input"
              type="text"
              class="input"
              required
              value=""
              placeholder="12/24, Dec 24, or tap 📅"
              autocomplete="off"
            >
            <label class="btn btn-secondary btn-compact date-calendar-btn" for="md-date-picker" title="Open calendar">
              <span aria-hidden="true">📅</span>
              <input id="md-date-picker" type="date" aria-label="Pick expiration date from calendar" value="${escapeHtml(getLocalDateString(now))}">
            </label>
          </div>
          <div id="md-date-preview" class="small muted"></div>
        </div>

        <button type="submit" class="btn btn-primary btn-block">${submitLabel}</button>
      </form>
    `,
    onMount(modalRoot, close) {
      const dateInput = modalRoot.querySelector('#md-date-input');
      const pickerInput = modalRoot.querySelector('#md-date-picker');
      const datePreview = modalRoot.querySelector('#md-date-preview');
      const scanBtn = modalRoot.querySelector('#md-scan-btn');
      const scanHint = modalRoot.querySelector('#md-scan-hint');

      const refreshDatePreview = () => {
        if (!dateInput.value.trim()) {
          datePreview.style.color = '';
          datePreview.textContent = 'Type 12/24, Dec 24, or pick from 📅 calendar';
          return;
        }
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

      scanBtn.addEventListener('click', () => {
        scanHint.hidden = false;
        dateInput.focus();
      });

      dateInput.addEventListener('input', refreshDatePreview);

      pickerInput.addEventListener('change', () => {
        if (pickerInput.value) {
          dateInput.value = pickerInput.value;
          refreshDatePreview();
        }
      });

      modalRoot.querySelector('#milk-date-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        const dateVal = parseFlexibleDateInput(dateInput.value, new Date());
        if (!dateVal) {
          showToast('Enter a date like 12/24, Dec 24, or tap 📅');
          return;
        }
        if (replaceMode) {
          const res = replaceMilkExpiration(state, floor.id, item.id, dateVal, new Date(), {
            expirationId: targetExp?.id || null,
          });
          if (!res) {
            showToast('Please enter a valid expiration date');
            return;
          }
          recordActionHistory(
            state,
            `${floor.name} — Replaced ${item.name} (${formatLocalDate(dateVal)})`,
            res.undoSnapshot,
            new Date()
          );
          touchFloorInProgress(state, floor.id, activeRun, new Date());
          await commit();
          close();
          rerender();
          showToastWithAction(
            `Replaced ${item.name} • ${formatLocalDate(dateVal)}`,
            'Undo',
            async () => {
              undoBatchAction(state, res.undoSnapshot);
              await commit();
              rerender();
              showToast('Undone');
            }
          );
          return;
        }

        if (addCartonMode) {
          const res = addNewMilkCarton(state, floor.id, item.id, dateVal, 1, new Date());
          if (!res) {
            showToast('Please enter a valid expiration date');
            return;
          }
          recordActionHistory(
            state,
            `${floor.name} — Added ${item.name} carton (${formatLocalDate(dateVal)})`,
            res.undoSnapshot,
            new Date()
          );
          touchFloorInProgress(state, floor.id, activeRun, new Date());
          await commit();
          close();
          rerender();
          showToastWithAction(
            `Added ${item.name} (${formatAmount(res.newCount, 'count')} total) • ${formatLocalDate(dateVal)}`,
            'Undo',
            async () => {
              undoBatchAction(state, res.undoSnapshot);
              await commit();
              rerender();
              showToast('Undone');
            }
          );
          return;
        }

        const added = addLocationExpiration(
          state,
          floor.id,
          item.id,
          dateVal,
          null,
          null,
          new Date()
        );
        if (!added) {
          showToast('Please enter a valid expiration date');
          return;
        }
        recordActionHistory(
          state,
          `${floor.name} — Added ${item.name} date (${formatLocalDate(dateVal)})`,
          { kind: 'exp_add', locationId: floor.id, expirationId: added.id },
          new Date()
        );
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

        <label class="switch-row" style="padding-top:6px;border-top:1px solid var(--border)">
          <div>
            <div class="field-label">Always bring every day</div>
            <div class="small muted">Skip counting and keep in Always bring list.</div>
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
      };

      alwaysBox.addEventListener('change', syncVisibility);

      modalRoot.querySelector('#item-opt-form').addEventListener('submit', async (e) => {
        e.preventDefault();
        setLocationItemConfig(state, floor.id, item.id, {
          alwaysBring: alwaysBox.checked,
          alwaysBringQty: Number(modalRoot.querySelector('#opt-always-qty').value) || 1,
          activeTarget: isLevel ? 1 : Number(modalRoot.querySelector('#opt-target').value),
          activeLowAt: isLevel ? 0.25 : Number(modalRoot.querySelector('#opt-low').value),
        });
        await commit();
        close();
        showToast('Saved');
        rerender();
      });

      modalRoot.querySelector('#opt-clear-counts').addEventListener('click', async () => {
        setLocationItemCount(state, floor.id, item.id, null, new Date());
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
                ${
                  exp.photoDataUrl
                    ? `<button type="button" class="btn btn-secondary btn-compact" data-mm-view-photo="${escapeHtml(exp.id)}">Photo</button>`
                    : ''
                }
                <button type="button" class="date-del-x" data-mm-del-exp="${escapeHtml(exp.id)}" aria-label="Delete ${escapeHtml(item.name)} date">×</button>
              </div>
            `;
          })
          .join('')
      : `<div class="small muted">No expiration dates saved yet.</div>`;

    const priorityChipsHtml =
      status === 'out' || status === 'low'
        ? `
          <div class="field">
            <div class="field-label">Alert priority</div>
            <div class="pick-row">
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'now' ? ' is-active' : ''}" data-mm-prio="now">Needed now</button>
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'next' ? ' is-active' : ''}" data-mm-prio="next">Next run</button>
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'wait' ? ' is-active' : ''}" data-mm-prio="wait">Can wait</button>
              ${entry.milkAlertPriority ? `<button type="button" class="pick-pill" data-mm-prio="">Default</button>` : ''}
            </div>
          </div>
        `
        : '';

    const snoozeSectionHtml =
      status === 'low' && !entry.milkAlertPriority
        ? isSnoozed
          ? `
            <div class="banner banner-info" style="padding:10px 12px">
              <div class="small" style="font-weight:700">Alert skipped until next day</div>
              <button type="button" class="btn btn-secondary btn-compact" id="mm-unskip-alert">Bring Back Alert</button>
            </div>
          `
          : `
            <button type="button" class="btn btn-secondary btn-block" id="mm-skip-alert">
              Skip Low Alert til Tomorrow
            </button>
          `
        : '';

    const isFullyOut = isItemFullyOutOfStock(state, item.id);
    const fullyOutHtml = isFullyOut
      ? `
        <div class="banner banner-plum" style="padding:10px 12px">
          <div class="small" style="font-weight:700">Fully out of stock everywhere</div>
          <div class="small muted">Missing floors are collected at the bottom of Alerts.</div>
          <button type="button" class="btn btn-secondary btn-compact" id="mm-toggle-fully-out">Mark Back in Stock</button>
        </div>
      `
      : `
        <button type="button" class="priority-choice-btn tone-plum" id="mm-toggle-fully-out">
          <span>Out of stock everywhere</span>
          <span class="small">All floors</span>
        </button>
      `;

    return `
      <div class="card-stack">
        <div style="display:flex;align-items:center;gap:12px">
          ${getMilkGraphicHtml(item, 52)}
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:1.08rem">${escapeHtml(item.name)}</div>
            <div class="small muted">${escapeHtml(item.unit || 'jugs')} • Target ${escapeHtml(formatAmount(entry.activeTarget, 'count'))}</div>
          </div>
          ${statusBadgeHtml(status, entry, item)}
        </div>

        <div class="card card-stack" style="padding:12px">
          <div class="small" style="font-weight:600">How many are here now?</div>
          <div class="counter-controls">
            <button type="button" class="step-btn" id="mm-minus" aria-label="Decrease ${escapeHtml(item.name)}">−</button>
            <input type="text" inputmode="decimal" class="count-input" id="mm-input" value="${escapeHtml(displayVal)}" placeholder="—" aria-label="Active count for ${escapeHtml(item.name)}">
            <button type="button" class="step-btn" id="mm-plus" aria-label="Increase ${escapeHtml(item.name)}">+</button>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="mm-out">Out (0)</button>
            <button type="button" class="btn btn-secondary btn-compact" style="flex:1.15" id="mm-add-carton">+ Add Carton</button>
            <button type="button" class="btn btn-primary btn-compact" style="flex:1" id="mm-full">Full ✓</button>
          </div>
        </div>

        ${priorityChipsHtml}
        ${snoozeSectionHtml}
        ${fullyOutHtml}

        <div class="milk-dates-strip">
          <div class="milk-dates-head">
            <span class="small" style="font-weight:600">Expiration Dates</span>
            <button type="button" class="date-add-btn" id="mm-add-date">+ Add date</button>
          </div>
          ${expRowsHtml}
        </div>

        <div class="btn-row" style="padding-top:4px">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="mm-more-opts">Options ›</button>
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
          const prevSlot = { ...getLocationItemEntry(floor, item) };
          const prevLastCheckedAt = floor.lastCheckedAt;
          const removedExps = floor.expirations
            .filter((e) => e.itemId === item.id)
            .map((e) => ({ ...e }));

          setLocationItemCount(state, floor.id, item.id, 0, new Date());
          recordActionHistory(
            state,
            `${floor.name} — Marked ${item.name} OUT (0)`,
            {
              kind: 'inventory',
              locationId: floor.id,
              itemId: item.id,
              prevSlot,
              prevLastCheckedAt,
              removedExpirations: removedExps,
            },
            new Date()
          );
          touchFloorInProgress(state, floor.id, activeRun, new Date());
          await commit();
          rerender();
          modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
          bindBody();

          const msg = removedExps.length
            ? `Marked OUT — cleared ${removedExps.length} old ${removedExps.length === 1 ? 'date' : 'dates'}`
            : 'Marked OUT (0)';
          showToastWithAction(msg, 'Undo', async () => {
            undoBatchAction(state, {
              kind: 'inventory',
              locationId: floor.id,
              itemId: item.id,
              prevSlot,
              prevLastCheckedAt,
              removedExpirations: removedExps,
            });
            await commit();
            rerender();
            if (document.body.contains(modalRoot)) {
              modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
              bindBody();
            }
            showToast('Undone');
          });
        });
        modalRoot.querySelector('#mm-full').addEventListener('click', async () => {
          const prevSlot = { ...getLocationItemEntry(floor, item) };
          const prevLastCheckedAt = floor.lastCheckedAt;
          fillItemToTarget(state, floor.id, item.id, new Date());
          recordActionHistory(
            state,
            `${floor.name} — Set ${item.name} Full`,
            { kind: 'inventory', locationId: floor.id, itemId: item.id, prevSlot, prevLastCheckedAt },
            new Date()
          );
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

        modalRoot.querySelectorAll('[data-mm-prio]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const p = btn.dataset.mmPrio || null;
            setMilkAlertPriority(state, floor.id, item.id, p, new Date());
            await refreshAll(p ? `Priority: ${getUrgencyMeta(p).label}` : 'Priority reset');
          });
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

        modalRoot.querySelector('#mm-toggle-fully-out')?.addEventListener('click', async () => {
          const nextOut = !isItemFullyOutOfStock(state, item.id);
          const { changed, undoSnapshot } = setItemFullyOutOfStock(state, item.id, nextOut);
          if (!changed) return;
          await commit();
          rerender();
          modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
          bindBody();
          showToastWithAction(
            nextOut ? `${item.name} marked fully out of stock` : `${item.name} back in stock`,
            'Undo',
            async () => {
              undoBatchAction(state, undoSnapshot);
              await commit();
              rerender();
              if (document.body.contains(modalRoot)) {
                modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
                bindBody();
              }
              showToast('Undone');
            }
          );
        });

        modalRoot.querySelector('#mm-add-carton')?.addEventListener('click', () => {
          close();
          openAddMilkDateModal({
            state,
            floor,
            item,
            now: new Date(),
            activeRun,
            addCartonMode: true,
            commit,
            rerender,
          });
        });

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

        modalRoot.querySelectorAll('[data-mm-view-photo]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const exp = floor.expirations.find((x) => x.id === btn.dataset.mmViewPhoto);
            if (exp?.photoDataUrl) {
              openPhotoPreviewModal(
                `${item.name} Date Photo`,
                exp.photoDataUrl,
                `${formatLocationTitle(floor)} • ${formatLocalDate(exp.date)}`
              );
            }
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
            const deletedCopy = exp ? { ...exp } : null;
            deleteLocationExpiration(state, floor.id, expId);
            if (deletedCopy) {
              recordActionHistory(
                state,
                `${floor.name} — Deleted ${item.name} date (${formatLocalDate(deletedCopy.date)})`,
                { kind: 'exp_delete', locationId: floor.id, expiration: deletedCopy },
                new Date()
              );
            }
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

function openSupplyMenuModal({ state, floor, item, activeRun, commit, rerender }) {
  const sched = getSupplyEffectiveSchedule(floor, item);
  const isWeekly = sched === 'weekly';
  const scheduleNote =
    isWeekly
      ? 'Big containers • Checked weekly (week ends Fri 3 PM)'
      : sched === 'last_run'
      ? 'Usually checked on Last run (12:00 PM)'
      : '';

  const renderModalHtml = () => {
    const now = new Date();
    const entry = getLocationItemEntry(floor, item);
    const cStatus = getSupplyChecklistStatus(entry, item, now, { location: floor });
    const isFullyOut = isItemFullyOutOfStock(state, item.id);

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

        <button type="button" class="priority-choice-btn tone-plum" id="sm-toggle-fully-out">
          <span>${isFullyOut ? 'Mark Back in Stock (all floors)' : 'Out of stock everywhere'}</span>
          <span class="small">${isFullyOut ? 'Currently out' : 'All floors'}</span>
        </button>

        <label class="switch-row" style="padding-top:6px;border-top:1px solid var(--border)">
          <div>
            <div class="field-label">Always bring every day</div>
            <div class="small muted">Keep in the Always bring filter on Bring List.</div>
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
          const prevSlot = { ...getLocationItemEntry(floor, item) };
          const prevLastCheckedAt = floor.lastCheckedAt;
          setSupplyPriority(state, floor.id, item.id, prio, nowClick);
          recordActionHistory(
            state,
            `${floor.name} — ${item.name}: ${getUrgencyMeta(prio).label}`,
            { kind: 'inventory', locationId: floor.id, itemId: item.id, prevSlot, prevLastCheckedAt },
            nowClick
          );
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          close();
          showToast(`${item.name}: ${getUrgencyMeta(prio).label}`);
          rerender();
        });
      });

      modalRoot.querySelector('#sm-toggle-fully-out').addEventListener('click', async () => {
        const nextOut = !isItemFullyOutOfStock(state, item.id);
        const { changed, undoSnapshot } = setItemFullyOutOfStock(state, item.id, nextOut);
        if (!changed) return;
        recordActionHistory(
          state,
          nextOut ? `${item.name} marked fully out of stock` : `${item.name} back in stock`,
          undoSnapshot,
          new Date()
        );
        await commit();
        close();
        rerender();
        showToastWithAction(
          nextOut ? `${item.name} marked fully out of stock` : `${item.name} back in stock`,
          'Undo',
          async () => {
            undoBatchAction(state, undoSnapshot);
            await commit();
            rerender();
            showToast('Undone');
          }
        );
      });

      modalRoot.querySelector('#sm-always-bring').addEventListener('change', async (e) => {
        setLocationItemConfig(state, floor.id, item.id, { alwaysBring: Boolean(e.target.checked) });
        await commit();
        showToast(e.target.checked ? 'Added to Always bring' : 'Always bring turned off');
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

function getPodBrand(item) {
  if (!item) return null;
  if (item.podBrand === 'flavia' || item.podBrand === 'nespresso') return item.podBrand;
  const id = String(item.id || '').toLowerCase();
  const name = String(item.name || '').toLowerCase();
  if (id.includes('flavia') || name.includes('flavia')) return 'flavia';
  if (id.includes('nesp') || name.includes('nespresso')) return 'nespresso';
  return null;
}

function openSnackMenuModal({ state, floor, item, activeRun, commit, rerender }) {
  const expiringSoonDays = state.settings.expiringSoonDays;

  const renderModalHtml = () => {
    const now = new Date();
    const entry = getLocationItemEntry(floor, item);
    const status = getItemStockStatus(entry, item);
    const curVal = entry.activeCount;
    const itemExps = (floor.expirations || []).filter((exp) => exp.itemId === item.id);
    const isFullyOut = isItemFullyOutOfStock(state, item.id);

    const statusPill =
      curVal === null
        ? `<span class="pill pill-gray">Not counted</span>`
        : curVal <= 0
        ? `<span class="pill pill-plum">Out</span>`
        : curVal <= 0.25
        ? `<span class="pill pill-low">Almost out</span>`
        : curVal < 1
        ? `<span class="pill pill-wait">Half</span>`
        : `<span class="pill pill-green">Full</span>`;

    const expRowsHtml = itemExps.length
      ? itemExps
          .map((exp) => {
            const expStatus = classifyExpiration(exp.date, expiringSoonDays, now);
            let rowClass = 'milk-date-row';
            if (expStatus?.status === 'expired') rowClass = 'milk-date-row is-expired';
            else if (expStatus?.status === 'expiring_soon') rowClass = 'milk-date-row is-soon';
            return `
              <div class="${rowClass}">
                <div style="min-width:0;flex:1">
                  <div style="font-weight:700;font-size:0.93rem">${escapeHtml(formatLocalDate(exp.date))}</div>
                  <div class="small muted">${escapeHtml(expStatus ? expStatus.label : '')}</div>
                </div>
                <button type="button" class="date-del-x" data-sn-del-exp="${escapeHtml(exp.id)}" aria-label="Delete ${escapeHtml(item.name)} date">×</button>
              </div>
            `;
          })
          .join('')
      : `<div class="small muted">No expiration dates saved yet.</div>`;

    const priorityChipsHtml =
      status === 'out' || status === 'low'
        ? `
          <div class="field">
            <div class="field-label">Alert priority</div>
            <div class="pick-row">
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'now' ? ' is-active' : ''}" data-sn-prio="now">Needed now</button>
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'next' ? ' is-active' : ''}" data-sn-prio="next">Next run</button>
              <button type="button" class="pick-pill${entry.milkAlertPriority === 'wait' ? ' is-active' : ''}" data-sn-prio="wait">Can wait</button>
              ${entry.milkAlertPriority ? `<button type="button" class="pick-pill" data-sn-prio="">Default</button>` : ''}
            </div>
          </div>
        `
        : '';

    return `
      <div class="card-stack">
        <div style="display:flex;align-items:center;gap:12px">
          ${getSnackGraphicHtml(item, 56)}
          <div style="flex:1;min-width:0">
            <div style="font-weight:700;font-size:1.08rem">${escapeHtml(item.name)}</div>
            <div class="small muted">Rough count &amp; expiration date</div>
          </div>
          ${statusPill}
        </div>

        <div class="rough-level-grid" role="group" aria-label="Rough snack level">
          ${ROUGH_LEVEL_STEPS.map(
            (step) => `
              <button
                type="button"
                class="rough-level-btn tone-${step.tone}${curVal !== null && Math.abs(curVal - step.value) < 0.02 ? ' is-active' : ''}"
                data-sn-level="${step.value}"
              >${escapeHtml(step.label)}</button>
            `
          ).join('')}
        </div>

        ${priorityChipsHtml}

        ${
          isFullyOut
            ? `
              <div class="banner banner-plum" style="padding:10px 12px">
                <div class="small" style="font-weight:700">Fully out of stock everywhere</div>
                <button type="button" class="btn btn-secondary btn-compact" id="sn-toggle-fully-out">Mark Back in Stock</button>
              </div>
            `
            : `
              <button type="button" class="priority-choice-btn tone-plum" id="sn-toggle-fully-out">
                <span>Out of stock everywhere</span>
                <span class="small">All floors</span>
              </button>
            `
        }

        <div class="milk-dates-strip">
          <div class="milk-dates-head">
            <span class="small" style="font-weight:600">Expiration Dates</span>
            <button type="button" class="date-add-btn" id="sn-add-date">+ Add date</button>
          </div>
          ${expRowsHtml}
        </div>

        <div class="btn-row" style="padding-top:4px">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sn-reset">Reset</button>
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="sn-hide">Hide Here</button>
          <button type="button" class="btn btn-primary btn-compact" style="flex:1" id="sn-done">Done</button>
        </div>
      </div>
    `;
  };

  openModal({
    title: `${item.name} — ${formatLocationTitle(floor)}`,
    bodyHtml: renderModalHtml(),
    onMount(modalRoot, close) {
      const bindBody = () => {
        modalRoot.querySelectorAll('[data-sn-level]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const val = Number(btn.dataset.snLevel);
            const prevSlot = { ...getLocationItemEntry(floor, item) };
            const prevLastCheckedAt = floor.lastCheckedAt;
            const removedExps =
              val === 0
                ? (floor.expirations || []).filter((e) => e.itemId === item.id).map((e) => ({ ...e }))
                : [];
            setLocationItemCount(state, floor.id, item.id, val, new Date());
            touchFloorInProgress(state, floor.id, activeRun, new Date());
            await commit();
            rerender();
            modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
            bindBody();

            if (val === 0 && removedExps.length) {
              recordActionHistory(
                state,
                `${floor.name} — ${item.name}: Out`,
                {
                  kind: 'inventory',
                  locationId: floor.id,
                  itemId: item.id,
                  prevSlot,
                  prevLastCheckedAt,
                  removedExpirations: removedExps,
                },
                new Date()
              );
              showToastWithAction(
                `Marked Out — cleared ${removedExps.length} old ${removedExps.length === 1 ? 'date' : 'dates'}`,
                'Undo',
                async () => {
                  undoBatchAction(state, {
                    kind: 'inventory',
                    locationId: floor.id,
                    itemId: item.id,
                    prevSlot,
                    prevLastCheckedAt,
                    removedExpirations: removedExps,
                  });
                  await commit();
                  rerender();
                  if (document.body.contains(modalRoot)) {
                    modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
                    bindBody();
                  }
                  showToast('Undone');
                }
              );
            } else {
              recordActionHistory(
                state,
                `${floor.name} — ${item.name}: ${formatAmount(val, 'rough')}`,
                {
                  kind: 'inventory',
                  locationId: floor.id,
                  itemId: item.id,
                  prevSlot,
                  prevLastCheckedAt,
                  removedExpirations: removedExps,
                },
                new Date()
              );
              showToast(`${item.name}: ${formatAmount(val, 'rough')}`);
            }
          });
        });

        modalRoot.querySelectorAll('[data-sn-prio]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const p = btn.dataset.snPrio || null;
            setMilkAlertPriority(state, floor.id, item.id, p, new Date());
            await commit();
            rerender();
            modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
            bindBody();
            showToast(p ? `Priority: ${getUrgencyMeta(p).label}` : 'Priority reset');
          });
        });

        modalRoot.querySelector('#sn-toggle-fully-out')?.addEventListener('click', async () => {
          const nextOut = !isItemFullyOutOfStock(state, item.id);
          const { changed, undoSnapshot } = setItemFullyOutOfStock(state, item.id, nextOut);
          if (!changed) return;
          await commit();
          rerender();
          modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
          bindBody();
          showToastWithAction(
            nextOut ? `${item.name} marked out everywhere` : `${item.name} back in stock`,
            'Undo',
            async () => {
              undoBatchAction(state, undoSnapshot);
              await commit();
              rerender();
              if (document.body.contains(modalRoot)) {
                modalRoot.querySelector('#modal-body').innerHTML = renderModalHtml();
                bindBody();
              }
              showToast('Undone');
            }
          );
        });

        modalRoot.querySelector('#sn-add-date').addEventListener('click', () => {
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

        modalRoot.querySelectorAll('[data-sn-del-exp]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const expId = btn.dataset.snDelExp;
            const exp = floor.expirations.find((x) => x.id === expId);
            const ok = await confirmAction({
              title: 'Delete expiration date?',
              message: `Remove ${item.name} date (${exp ? formatLocalDate(exp.date) : ''})?`,
              confirmLabel: 'Delete Date',
            });
            if (!ok) return;
            const deletedCopy = exp ? { ...exp } : null;
            deleteLocationExpiration(state, floor.id, expId);
            if (deletedCopy) {
              recordActionHistory(
                state,
                `${floor.name} — Deleted ${item.name} date (${formatLocalDate(deletedCopy.date)})`,
                { kind: 'exp_delete', locationId: floor.id, expiration: deletedCopy },
                new Date()
              );
            }
            touchFloorInProgress(state, floor.id, activeRun, new Date());
            await commit();
            rerender();
            showToast('Date deleted');
          });
        });

        modalRoot.querySelector('#sn-reset').addEventListener('click', async () => {
          setLocationItemCount(state, floor.id, item.id, null, new Date());
          await commit();
          close();
          rerender();
          showToast('Reset to not counted');
        });

        modalRoot.querySelector('#sn-hide').addEventListener('click', async () => {
          if (!floor.disabledItemIds.includes(item.id)) {
            floor.disabledItemIds.push(item.id);
          }
          floor.enabledItemIds = (floor.enabledItemIds || []).filter((id) => id !== item.id);
          await commit();
          close();
          rerender();
          showToast(`${item.name} hidden on this floor`);
        });

        modalRoot.querySelector('#sn-done').addEventListener('click', close);
      };

      bindBody();
    },
  });
}

function openManageFloorPodsModal({ state, floor, podBrand = 'nespresso', commit, rerender }) {
  const brandLabel = podBrand === 'flavia' ? 'Flavia' : 'Nespresso';
  const podItems = (state.items || []).filter((it) => getPodBrand(it) === podBrand);

  const renderRows = () =>
    podItems
      .map((it) => {
        const isOn = !(floor.disabledItemIds || []).includes(it.id);
        return `
          <label class="pod-manage-row${isOn ? ' is-on' : ''}">
            ${getPodGraphicHtml(it, 42)}
            <span style="flex:1;min-width:0;font-weight:650;font-size:0.94rem">${escapeHtml(it.name)}</span>
            <input type="checkbox" class="switch-input" data-toggle-pod-id="${escapeHtml(it.id)}" ${isOn ? 'checked' : ''}>
          </label>
        `;
      })
      .join('');

  openModal({
    title: `${brandLabel} Flavors — ${formatLocationTitle(floor)}`,
    bodyHtml: `
      <div class="card-stack">
        <div class="small muted">Switch ON only the ${escapeHtml(brandLabel)} flavors stocked on this floor right now.</div>
        <div class="card-stack" id="pod-manage-list">${renderRows()}</div>
        <button type="button" class="btn btn-primary btn-block" id="pod-manage-done">Done</button>
      </div>
    `,
    onMount(modalRoot, close) {
      modalRoot.querySelectorAll('[data-toggle-pod-id]').forEach((box) => {
        box.addEventListener('change', async () => {
          const id = box.dataset.togglePodId;
          if (!Array.isArray(floor.disabledItemIds)) floor.disabledItemIds = [];
          if (!Array.isArray(floor.enabledItemIds)) floor.enabledItemIds = [];
          if (box.checked) {
            floor.disabledItemIds = floor.disabledItemIds.filter((x) => x !== id);
            if (!floor.enabledItemIds.includes(id)) floor.enabledItemIds.push(id);
          } else {
            if (!floor.disabledItemIds.includes(id)) floor.disabledItemIds.push(id);
            floor.enabledItemIds = floor.enabledItemIds.filter((x) => x !== id);
          }
          box.closest('.pod-manage-row')?.classList.toggle('is-on', box.checked);
          await commit();
          rerender();
        });
      });
      modalRoot.querySelector('#pod-manage-done').addEventListener('click', close);
    },
  });
}

function openAlertPriorityModal({ state, target, commit, rerender }) {
  const loc = state.locations.find((l) => l.id === target.locationId);
  if (!loc) return;

  const isLowMilk = target.kind === 'milk' && target.milkStatus === 'low';
  const currentPrio = target.currentPriority || '';

  openModal({
    title: `${target.title}`,
    bodyHtml: `
      <div class="card-stack">
        <div class="small muted">${escapeHtml(formatLocationTitle(loc))} • Change when this shows</div>
        <div class="priority-choice-stack">
          ${URGENCY_LEVELS.map(
            (u) => `
              <button type="button" class="priority-choice-btn tone-${u.tone}" data-alert-prio="${u.id}">
                <span>${escapeHtml(u.label)}</span>
                <span>${currentPrio === u.id ? '✓' : ''}</span>
              </button>
            `
          ).join('')}
          ${
            isLowMilk
              ? `
                <button type="button" class="priority-choice-btn tone-muted" id="alert-skip-1d">
                  <span>Skip until tomorrow</span>
                  <span></span>
                </button>
              `
              : ''
          }
          <button type="button" class="priority-choice-btn tone-green" id="alert-mark-resolved">
            <span>${target.kind === 'milk' ? 'Mark Full ✓' : 'Mark Done / Stocked ✓'}</span>
            <span></span>
          </button>
          ${
            target.kind === 'milk' || target.kind === 'supply'
              ? `
                <button type="button" class="priority-choice-btn tone-plum" id="alert-mark-fully-out">
                  <span>Fully out of stock (all floors)</span>
                  <span class="small">Move down</span>
                </button>
              `
              : ''
          }
        </div>
      </div>
    `,
    onMount(modalRoot, close) {
      modalRoot.querySelectorAll('[data-alert-prio]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const prio = btn.dataset.alertPrio;
          const nowClick = new Date();
          let undoSnapshot = null;
          if (target.kind === 'supply') {
            const item = state.items.find((i) => i.id === target.itemId);
            if (item) {
              undoSnapshot = {
                kind: 'inventory',
                locationId: loc.id,
                itemId: item.id,
                prevSlot: { ...getLocationItemEntry(loc, item) },
                prevLastCheckedAt: loc.lastCheckedAt,
              };
            }
            setSupplyPriority(state, target.locationId, target.itemId, prio, nowClick);
          } else if (target.kind === 'reminder') {
            setFloorReminderPriority(state, target.locationId, target.reminderId, prio, nowClick);
          } else if (target.kind === 'milk') {
            const item = state.items.find((i) => i.id === target.itemId);
            if (item) {
              undoSnapshot = {
                kind: 'inventory',
                locationId: loc.id,
                itemId: item.id,
                prevSlot: { ...getLocationItemEntry(loc, item) },
                prevLastCheckedAt: loc.lastCheckedAt,
              };
            }
            setMilkAlertPriority(state, target.locationId, target.itemId, prio, nowClick);
          }
          if (undoSnapshot) {
            recordActionHistory(
              state,
              `${loc.name} — ${target.title}: ${getUrgencyMeta(prio).label}`,
              undoSnapshot,
              nowClick
            );
          }
          await commit();
          close();
          showToast(`Moved to ${getUrgencyMeta(prio).label}`);
          rerender();
        });
      });

      modalRoot.querySelector('#alert-skip-1d')?.addEventListener('click', async () => {
        const item = state.items.find((i) => i.id === target.itemId);
        const undoSnapshot = item
          ? {
              kind: 'inventory',
              locationId: loc.id,
              itemId: item.id,
              prevSlot: { ...getLocationItemEntry(loc, item) },
              prevLastCheckedAt: loc.lastCheckedAt,
            }
          : null;
        setMilkAlertPriority(state, target.locationId, target.itemId, null, new Date());
        snoozeLowAlertUntilNextDay(state, target.locationId, target.itemId, new Date());
        if (undoSnapshot) {
          recordActionHistory(state, `${loc.name} — Skipped ${target.title} until tomorrow`, undoSnapshot, new Date());
        }
        await commit();
        close();
        showToast('Skipped alert until tomorrow');
        rerender();
      });

      modalRoot.querySelector('#alert-mark-resolved').addEventListener('click', async () => {
        const nowClick = new Date();
        let undoSnapshot = null;
        if (target.kind === 'supply') {
          const item = state.items.find((i) => i.id === target.itemId);
          if (item) {
            undoSnapshot = {
              kind: 'inventory',
              locationId: loc.id,
              itemId: item.id,
              prevSlot: { ...getLocationItemEntry(loc, item) },
              prevLastCheckedAt: loc.lastCheckedAt,
            };
          }
          setSupplyPriority(state, target.locationId, target.itemId, 'ok', nowClick);
        } else if (target.kind === 'reminder') {
          const rem = (loc.reminders || []).find((r) => r.id === target.reminderId);
          if (rem) {
            undoSnapshot = {
              kind: 'multi_reminders',
              locationId: loc.id,
              prevStates: [{ id: rem.id, done: Boolean(rem.done), doneAt: rem.doneAt || null }],
            };
          }
          toggleFloorReminderDone(state, target.locationId, target.reminderId, nowClick);
        } else if (target.kind === 'milk') {
          const item = state.items.find((i) => i.id === target.itemId);
          if (item) {
            undoSnapshot = {
              kind: 'inventory',
              locationId: loc.id,
              itemId: item.id,
              prevSlot: { ...getLocationItemEntry(loc, item) },
              prevLastCheckedAt: loc.lastCheckedAt,
            };
          }
          fillItemToTarget(state, target.locationId, target.itemId, nowClick);
        }
        if (undoSnapshot) {
          recordActionHistory(state, `${loc.name} — Resolved ${target.title}`, undoSnapshot, nowClick);
        }
        await commit();
        close();
        showToast('Resolved ✓');
        rerender();
      });

      modalRoot.querySelector('#alert-mark-fully-out')?.addEventListener('click', async () => {
        const { changed, undoSnapshot } = setItemFullyOutOfStock(state, target.itemId, true);
        if (!changed) {
          close();
          return;
        }
        recordActionHistory(state, `${target.title} marked fully out of stock`, undoSnapshot, new Date());
        await commit();
        close();
        rerender();
        showToastWithAction(`${target.title} marked fully out of stock`, 'Undo', async () => {
          undoBatchAction(state, undoSnapshot);
          await commit();
          rerender();
          showToast('Undone');
        });
      });
    },
  });
}

function openPickFullyOutItemModal({ state, commit, rerender }) {
  let query = '';
  const categoryMap = buildCategoryMap(state.categories);

  const renderListHtml = () => {
    const q = query.trim().toLowerCase();
    const sortedItems = [...(state.items || [])].sort((a, b) => {
      if (Boolean(a.tracksExpiration) !== Boolean(b.tracksExpiration)) {
        return a.tracksExpiration ? -1 : 1;
      }
      const aOut = isItemFullyOutOfStock(state, a.id);
      const bOut = isItemFullyOutOfStock(state, b.id);
      if (aOut !== bOut) return aOut ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    const filtered = q
      ? sortedItems.filter((it) => {
          const catName = categoryMap.get(it.categoryId)?.name || '';
          return it.name.toLowerCase().includes(q) || catName.toLowerCase().includes(q);
        })
      : sortedItems;

    if (!filtered.length) {
      return `<div class="small muted" style="padding:8px 2px">No items match "${escapeHtml(query)}".</div>`;
    }

    return filtered
      .map((it) => {
        const out = isItemFullyOutOfStock(state, it.id);
        const catName = categoryMap.get(it.categoryId)?.name || '';
        return `
          <button type="button" class="pick-item-row${out ? ' is-out-all' : ''}" data-pick-out-item="${escapeHtml(it.id)}">
            <span style="min-width:0;display:flex;flex-direction:column;gap:2px">
              <span>${escapeHtml(it.name)}</span>
              <span class="small muted" style="font-weight:500">${escapeHtml(catName)}</span>
            </span>
            <span class="pill ${out ? 'pill-plum' : 'pill-gray'}">${out ? 'Out everywhere ✓' : 'Mark out'}</span>
          </button>
        `;
      })
      .join('');
  };

  openModal({
    title: 'Fully Out of Stock',
    bodyHtml: `
      <div class="card-stack">
        <div class="small muted">Tap an item to mark it out of stock across all floors. Missing floors collect at the bottom of Alerts.</div>
        <div class="alert-search-wrap">
          <span class="alert-search-icon">${SEARCH_ICON_SVG}</span>
          <input type="search" id="pick-out-search" class="alert-search-input" placeholder="Search items (e.g. oat milk)..." autocomplete="off">
        </div>
        <div id="pick-out-list" class="card-stack">${renderListHtml()}</div>
        <button type="button" class="btn btn-primary btn-block" id="pick-out-done">Done</button>
      </div>
    `,
    onMount(modalRoot, close) {
      const searchEl = modalRoot.querySelector('#pick-out-search');
      const listEl = modalRoot.querySelector('#pick-out-list');

      const bindRows = () => {
        listEl.querySelectorAll('[data-pick-out-item]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const itemId = btn.dataset.pickOutItem;
            const item = state.items.find((it) => it.id === itemId);
            if (!item) return;
            const nextOut = !isItemFullyOutOfStock(state, itemId);
            const { changed, undoSnapshot } = setItemFullyOutOfStock(state, itemId, nextOut);
            if (!changed) return;
            await commit();
            rerender();
            listEl.innerHTML = renderListHtml();
            bindRows();
            showToastWithAction(
              nextOut ? `${item.name} marked out everywhere` : `${item.name} back in stock`,
              'Undo',
              async () => {
                undoBatchAction(state, undoSnapshot);
                await commit();
                rerender();
                if (document.body.contains(listEl)) {
                  listEl.innerHTML = renderListHtml();
                  bindRows();
                }
                showToast('Undone');
              }
            );
          });
        });
      };

      searchEl.addEventListener('input', () => {
        query = searchEl.value;
        listEl.innerHTML = renderListHtml();
        bindRows();
      });
      modalRoot.querySelector('#pick-out-done').addEventListener('click', close);
      bindRows();
    },
  });
}

/**
 * Screen 1: Home (Alerts is now the main Home screen)
 */
export function renderHomeScreen(ctx) {
  return renderAlertsScreen(ctx);
}

/**
 * Screen 2: Floors List (clean numbered stop cards matching Today's route aesthetic)
 */
export function renderFloorsScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
}) {
  clearFloorSwipeListeners();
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

  const minimalView = Boolean(state.settings?.minimalFloorView);
  const rowsHtml = activeFloors.length
    ? activeFloors
        .map((loc, idx) => {
          const summary = getLocationStatusSummary(loc, state.items, categoryMap, alerts, now, activeRun, {
            minimalFloorView: minimalView,
          });
          const runStatus = getFloorRunStatus(state, loc.id, activeRun, now);
          const stopNum = String(idx + 1).padStart(2, '0');

          const alertPill =
            summary.alertCount > 0
              ? `<span class="pill ${summary.color === 'red' ? 'pill-now' : summary.color === 'plum' ? 'pill-plum' : 'pill-next'}">${summary.alertCount} ${summary.alertCount === 1 ? 'alert' : 'alerts'}</span>`
              : '';
          const waitPill =
            summary.waitCount > 0
              ? `<span class="pill pill-wait">${summary.waitCount} wait</span>`
              : '';
          const cartPill =
            loc.needsCart === 'yes'
              ? `<span class="pill pill-gray" title="Needs cart">${ICONS.cart} Cart</span>`
              : '';
          const donePill =
            runStatus === 'done'
              ? `<span class="pill pill-green">Done ✓</span>`
              : runStatus === 'in_progress'
              ? `<span class="pill pill-wait">In progress</span>`
              : '';

          const subBits = [];
          if (loc.lastCheckedAt) subBits.push(formatLocalDateTime(loc.lastCheckedAt, now));
          if (summary.checkedCount > 0 && summary.totalCountable > 0) {
            subBits.push(`${summary.checkedCount}/${summary.totalCountable} counted`);
          }

          const isFloorDone = runStatus === 'done';
          return `
            <button type="button" class="stop-row status-row-${summary.color}${isFloorDone ? ' is-floor-done' : ''}" data-open-floor="${escapeHtml(loc.id)}">
              <span class="stop-num-box ${isFloorDone ? 'is-done' : ''}">${isFloorDone ? '✓' : escapeHtml(stopNum)}</span>
              <span class="stop-row-body">
                <span class="stop-row-title">
                  <span class="status-dot dot-${summary.color}" aria-hidden="true"></span>
                  <span>${escapeHtml(formatLocationTitle(loc))}</span>
                </span>
                ${subBits.length ? `<span class="stop-row-sub">${escapeHtml(subBits.join(' • '))}</span>` : ''}
                ${
                  donePill || alertPill || waitPill || cartPill
                    ? `<span class="pill-row" style="margin-top:4px">${donePill}${alertPill}${waitPill}${cartPill}</span>`
                    : ''
                }
              </span>
              <span class="stop-chevron" aria-hidden="true">${ICONS.chevron}</span>
            </button>
          `;
        })
        .join('')
    : `<div class="empty-inline">No active floors. Turn on a floor in Settings.</div>`;

  const inactiveNoteHtml =
    inactiveCount > 0
      ? `
        <div class="card card-stack" style="padding:13px 16px">
          <div class="small muted">${inactiveCount} inactive ${inactiveCount === 1 ? 'floor is' : 'floors are'} hidden.</div>
          <button type="button" class="btn btn-secondary btn-compact" id="btn-manage-floors">Edit Floors in Settings</button>
        </div>
      `
      : '';

  return {
    title: 'Floors',
    subtitle: `${progress.doneCount} of ${activeFloors.length} done`,
    html: `
      ${after3BannerHtml}
      ${
        resumeFloor
          ? `
            <button type="button" class="hero-cta-btn" id="btn-continue-route" data-open-floor="${escapeHtml(resumeFloor.id)}">
              <span>${
                progress.doneCount >= progress.totalActive && progress.totalActive > 0
                  ? `All done — Open ${escapeHtml(resumeFloor.name)}`
                  : `Continue Walk • ${escapeHtml(resumeFloor.name)}`
              }</span>
              <span aria-hidden="true">→</span>
            </button>
          `
          : ''
      }
      <div class="stops-card">${rowsHtml}</div>
      ${inactiveNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });
      root.querySelector('#btn-manage-floors')?.addEventListener('click', () => {
        navigate('settings-floors');
      });
    },
  };
}

/**
 * Screen 3: Floor Checklist (NO cleaning checklist, NO 30-min timer, NO inline quick log;
 * Check all ✓ on every category & choice, plus lightweight Weekly fruit check on 27 Front & 28)
 */
export function renderFloorDetailScreen({
  state,
  floorId,
  openMilkItemId = null,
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
  const minimalView = Boolean(state.settings?.minimalFloorView);
  const alerts = computeAlerts(state, now);
  const summary = getLocationStatusSummary(floor, state.items, categoryMap, alerts, now, activeRun, {
    minimalFloorView: minimalView,
  });
  const expiringSoonDays = state.settings.expiringSoonDays;
  const espressoSchedule = getFloorEspressoPowderSchedule(floor);

  const activeFloors = state.locations.filter((loc) => loc.active);
  const activeIdx = activeFloors.findIndex((loc) => loc.id === floor.id);
  const prevAdjFloor = getAdjacentActiveFloor(state, floor.id, -1);
  const nextAdjFloor = getAdjacentActiveFloor(state, floor.id, 1);
  const nextFloor = getNextActiveFloor(state, floor.id, activeRun, now);
  const runStatus = getFloorRunStatus(state, floor.id, activeRun, now);
  const savedFilter = floorFilterById.get(floor.id);
  const activeFilter = savedFilter === 'needs' ? 'needs' : 'all';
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
    ? `<div class="workday-banner">After 3:00 PM • Ready for ${escapeHtml(formatWorkdayHeading(now))}</div>`
    : '';

  const completedBannerHtml =
    runStatus === 'done'
      ? `<div class="floor-completed-banner" data-testid="floor-completed-banner"><span>Floor completed ✓</span><span class="small" style="font-weight:500">Tap any item to update</span></div>`
      : '';

  const floorPagerHtml =
    activeIdx >= 0 && activeFloors.length > 1
      ? `
        <nav class="floor-pager-bar" aria-label="Move between floors" data-testid="floor-pager-bar">
          <button type="button" class="floor-pager-btn" id="btn-prev-floor" ${prevAdjFloor ? '' : 'disabled'} aria-label="${prevAdjFloor ? `Previous floor ${escapeHtml(prevAdjFloor.name)}` : 'No previous floor'}">
            ${prevAdjFloor ? `‹ ${escapeHtml(prevAdjFloor.name)}` : '‹ Start'}
          </button>
          <span class="floor-pager-center">${activeIdx + 1} / ${activeFloors.length}</span>
          <button type="button" class="floor-pager-btn" id="btn-next-floor" ${nextAdjFloor ? '' : 'disabled'} aria-label="${nextAdjFloor ? `Next floor ${escapeHtml(nextAdjFloor.name)}` : 'No next floor'}">
            ${nextAdjFloor ? `${escapeHtml(nextAdjFloor.name)} ›` : 'End ›'}
          </button>
        </nav>
      `
      : '';

  const pinnedNoteHtml = floor.notes?.trim()
    ? `
      <div class="banner banner-info" style="padding:11px 14px">
        <div class="small">${escapeHtml(floor.notes)}</div>
      </div>
    `
    : '';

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
    const isSnoozed = isItemAlertSnoozed(entry, now);
    const hasExpAlert = floor.expirations.some(
      (exp) => exp.itemId === item.id && Boolean(classifyExpiration(exp.date, expiringSoonDays, now))
    );
    const needsAttention =
      (!entry.alwaysBring && status !== 'ok' && !(status === 'low' && isSnoozed)) ||
      hasExpAlert;
    if (needsAttention) needsCount += 1;
    enabledAll.push({ item, entry, status, isSnoozed, needsAttention });
  }
  const enabledById = new Map(enabledAll.map((x) => [x.item.id, x]));
  const openReminders = getSortedFloorReminders(floor).filter((r) => !r.done);
  needsCount += openReminders.filter((r) => r.priority === 'now' || r.priority === 'next').length;

  const filterBarHtml = `
    <div class="filter-row" role="tablist" aria-label="Filter floor checklist">
      <button type="button" class="filter-chip${activeFilter === 'all' ? ' is-active' : ''}" data-floor-filter="all">All (${enabledAll.length})</button>
      <button type="button" class="filter-chip${activeFilter === 'needs' ? ' is-active' : ''}" data-floor-filter="needs">Needs check (${needsCount})</button>
    </div>
  `;

  // 1) Milk: Dates-first native inset list in minimalView (or classic grid if minimalView is turned off)
  const milkInfos = enabledAll.filter((x) => {
    if (!isMilkItem(x.item)) return false;
    if (activeFilter === 'needs') return x.needsAttention;
    return true;
  });
  const uncountedMilkIds = milkInfos
    .filter((x) => !x.entry.alwaysBring && x.entry.activeCount === null)
    .map((x) => x.item.id);

  const milkGridSectionHtml =
    milkInfos.length > 0
      ? minimalView
        ? `
          <section class="card-stack" data-testid="milk-dates-list">
            <div class="section-header-row">
              <h3 class="section-heading" style="margin:0">MILK • DATES FIRST</h3>
              ${
                uncountedMilkIds.length > 0
                  ? `<button type="button" class="section-link-btn" data-check-all-items="${escapeHtml(uncountedMilkIds.join(','))}" data-check-all-label="Milks">All Full</button>`
                  : `<span class="small muted">All counted</span>`
              }
            </div>
            <div class="inset-glass-list">
              ${milkInfos
                .map(({ item, entry, status, isSnoozed }) => {
                  const isOut = status === 'out';
                  let qtyLabel = '—';
                  let qtyTone = 'gray';
                  if (status === 'out') {
                    qtyLabel = 'OUT';
                    qtyTone = 'purple';
                  } else if (status === 'low') {
                    qtyLabel = `${formatAmount(entry.activeCount, 'count')}`;
                    qtyTone = 'orange';
                  } else if (status === 'ok') {
                    const cnt = formatAmount(entry.activeCount, 'count');
                    qtyLabel = entry.activeCount === 1 ? '1 jug' : `${cnt}`;
                    qtyTone = 'green';
                  }

                  const itemExps = (floor.expirations || [])
                    .filter((e) => e.itemId === item.id)
                    .sort((a, b) => a.date.localeCompare(b.date));

                  const dateChipsHtml = itemExps
                    .map((exp) => {
                      const cls = classifyExpiration(exp.date, expiringSoonDays, now);
                      const shortDate = formatLocalDate(exp.date).replace(/,\s*\d{4}$/, '');
                      let tone = 'gray';
                      let suffix = '';
                      if (cls?.status === 'expired') {
                        tone = 'red';
                        suffix = ' • Exp';
                      } else if (cls?.status === 'expiring_soon') {
                        tone = 'orange';
                        suffix = cls.isWeekend ? ' • Wknd' : ` • ${Math.max(0, cls.daysLeft)}d`;
                      } else if (cls && Number.isFinite(cls.daysLeft)) {
                        suffix = ` • ${cls.daysLeft}d`;
                      }
                      return `<span class="lg-date-chip tone-${tone}">${escapeHtml(shortDate + suffix)}</span>`;
                    })
                    .join('');

                  const hintHtml = isOut
                    ? `<span class="small muted">No carton • Tap + Add</span>`
                    : itemExps.length === 0
                    ? `<span class="small muted">No date saved</span>`
                    : '';

                  const snoozeMini = status === 'low' && isSnoozed ? `<span class="lg-date-chip tone-gray">Skipped</span>` : '';

                  return `
                    <div class="milk-date-row${isOut ? ' is-out' : ''}" data-milk-row="${escapeHtml(item.id)}">
                      <button type="button" class="milk-date-main" data-open-milk="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                        <span class="milk-row-thumb">${getMilkGraphicHtml(item, 36)}</span>
                        <span class="milk-date-mid">
                          <span class="milk-date-title-line">
                            <span class="milk-date-name">${escapeHtml(item.name)}</span>
                            <span class="lg-qty-pill tone-${qtyTone}">${escapeHtml(qtyLabel)}</span>
                            ${snoozeMini}
                          </span>
                          <span class="milk-date-chips-line">${dateChipsHtml}${hintHtml}</span>
                        </span>
                      </button>
                      <button type="button" class="milk-add-chip-btn" data-add-milk-carton="${escapeHtml(item.id)}" aria-label="Add new ${escapeHtml(item.name)} carton">+ Add</button>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </section>
          <button type="button" class="out-everywhere-pill" id="btn-out-everywhere-floor" data-testid="btn-out-everywhere-floor">
            <span class="oe-icon">${ICONS.ban}</span>
            <span>Mark an item out everywhere</span>
            <span aria-hidden="true">${ICONS.chevron}</span>
          </button>
        `
        : `
        <section class="card-stack">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">Milks (${milkInfos.length})</h3>
            ${
              uncountedMilkIds.length > 0
                ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncountedMilkIds.join(','))}" data-check-all-label="Milks">Check all ✓</button>`
                : `<span class="small muted">All counted</span>`
            }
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
                    urgentExpBadge = `<span class="milk-tile-exp">${cls.isWeekend ? 'WKND' : `${Math.max(0, cls.daysLeft)}d`}</span>`;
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

  // 2) Floor Reminders & Needed (OPEN ONLY — fulfilled/checked items leave this list immediately!)
  const openOnlyReminders = getSortedFloorReminders(floor).filter((rem) => !rem.done);
  const floorOpenNotesTop = (state.notes || []).filter((n) => n.locationId === floor.id && !n.done);

  // 3) Supplies & Snacks Checklist + Check all on EVERY category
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

  const regularSections = [];
  const minimalFlaggedInfos = [];
  const minimalManualGroups = [];
  let minimalManualCount = 0;
  const deferredEspressoSections = [];
  const flaggedEspressoInfos = [];
  let espressoTotalCount = 0;
  let espressoCheckedCount = 0;
  const espressoUncheckedIds = [];

  for (const cat of state.categories) {
    const catItemsRaw = state.items.filter((item) => {
      if (isMilkItem(item)) return false;
      const info = enabledById.get(item.id);
      return Boolean(info && item.categoryId === cat.id);
    });
    const isPodCategoryRow = cat.id === 'cat-pods' || cat.name.toLowerCase().includes('pod');
    const hasNespressoMachine = (floor.machines || []).some((m) => m.typeId === 'mt-nespresso');
    if (catItemsRaw.length === 0 && !(isPodCategoryRow && hasNespressoMachine && activeFilter === 'all')) {
      continue;
    }

    const isSnackCatRaw =
      cat.id === 'cat-snacks' ||
      (catItemsRaw.length > 0 && catItemsRaw.some((it) => isRoughSnackItem(it) || Boolean(getSnackPhotoKey(it))));

    // Minimal Liquid Glass mode:
    // - Hide Sugar, Supplies, Tableware, Powders, Espresso, Water, Tea, Straws, AND Nespresso pods!
    // - Keep Date-first Milk rows, compact Flavia strip, and 2130 Snacks!
    // - Any flagged item from ANY hidden category surfaces at the TOP in Needed & Reminders.
    if (minimalView && !isSnackCatRaw && catItemsRaw.length > 0) {
      if (isPodCategoryRow) {
        const flaviaOnly = catItemsRaw.filter((it) => getPodBrand(it) === 'flavia');
        const hiddenPodItems = catItemsRaw.filter((it) => getPodBrand(it) !== 'flavia');
        for (const it of hiddenPodItems) {
          const info = enabledById.get(it.id);
          if (info && (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait')) {
            minimalFlaggedInfos.push(info);
          }
        }
        for (const it of flaviaOnly) {
          const info = enabledById.get(it.id);
          if (info && (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait')) {
            minimalFlaggedInfos.push(info);
          }
        }
        if (hiddenPodItems.length > 0 && activeFilter === 'all') {
          minimalManualGroups.push({
            cat: { id: 'cat-nespresso-hidden', name: 'Nespresso Pods' },
            items: getSortedChecklistItems(floor, hiddenPodItems, now),
          });
          minimalManualCount += hiddenPodItems.length;
        }
        if (flaviaOnly.length > 0) {
          const flaviaOrder = new Map(FLAVIA_POD_ITEM_IDS.map((id, idx) => [id, idx]));
          const sortedFlavia = [...flaviaOnly].sort(
            (a, b) => (flaviaOrder.get(a.id) ?? 99) - (flaviaOrder.get(b.id) ?? 99)
          );
          regularSections.push(`
            <section class="card-stack" data-testid="flavia-pods-grid">
              <div class="section-header-row">
                <h3 class="section-heading" style="margin:0">FLAVIA PODS</h3>
                <span class="small muted">Visual check • tap if needed</span>
              </div>
              <div class="pod-strip-grid">
                ${sortedFlavia
                  .map((item) => {
                    const { cStatus } = enabledById.get(item.id);
                    const isFlag = cStatus === 'now' || cStatus === 'next' || cStatus === 'wait';
                    const flagCls = cStatus === 'now' ? ' is-now' : cStatus === 'wait' ? ' is-wait' : isFlag ? ' is-next' : '';
                    const shortLabel = item.name
                      .replace(/^Peet's\s+/i, '')
                      .replace(/^Alterra\s+/i, '')
                      .replace(/^Starbucks\s+/i, '')
                      .replace(/^Lavazza\s+/i, '')
                      .replace(/^Bright\s+/i, '');
                    return `
                      <button type="button" class="glass-pod-mini${flagCls}" data-open-supply="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                        ${isFlag ? `<span class="mini-flag-dot tone-${escapeHtml(cStatus)}"></span>` : ''}
                        ${getPodGraphicHtml(item, 36)}
                        <span class="pod-mini-label">${escapeHtml(shortLabel)}</span>
                      </button>
                    `;
                  })
                  .join('')}
              </div>
            </section>
          `);
        }
        continue;
      }

      for (const item of catItemsRaw) {
        const info = enabledById.get(item.id);
        if (!info || !isVisualCheckMinimalItem(item)) continue;
        if (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait') {
          minimalFlaggedInfos.push(info);
        }
      }
      if (activeFilter === 'all') {
        minimalManualGroups.push({ cat, items: getSortedChecklistItems(floor, catItemsRaw, now) });
        minimalManualCount += catItemsRaw.length;
      }
      continue;
    }

    if (catItemsRaw.length > 0) {
      const isSpecialEspressoCat =
        isEspressoOrPowderItem(catItemsRaw[0]) &&
        (espressoSchedule === 'weekly' || (espressoSchedule === 'last_run' && activeRun === 'morning'));

      if (isSpecialEspressoCat) {
        const sortedSpecial = getSortedChecklistItems(floor, catItemsRaw, now);
        for (const item of sortedSpecial) {
          const info = enabledById.get(item.id);
          espressoTotalCount += 1;
          if (info.cStatus === 'ok' || info.cStatus === 'always_bring') espressoCheckedCount += 1;
          else if (info.cStatus === null) espressoUncheckedIds.push(item.id);
          if (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait') {
            flaggedEspressoInfos.push(info);
          }
        }
        deferredEspressoSections.push({ cat, items: sortedSpecial });
        continue;
      }
    }

    const visibleCatItems = catItemsRaw.filter((item) => {
      const info = enabledById.get(item.id);
      if (activeFilter === 'needs') return info.needsAttention;
      return true;
    });
    if (visibleCatItems.length === 0 && !(isPodCategoryRow && hasNespressoMachine && activeFilter === 'all')) {
      continue;
    }

    const isSnackCat =
      cat.id === 'cat-snacks' ||
      (visibleCatItems.length > 0 && visibleCatItems.some((it) => isRoughSnackItem(it) || Boolean(getSnackPhotoKey(it))));

    if (isSnackCat) {
      const uncountedIds = visibleCatItems
        .filter((item) => {
          const info = enabledById.get(item.id);
          return isRoughSnackItem(item)
            ? !info.entry.alwaysBring && info.entry.activeCount === null
            : info.cStatus === null;
        })
        .map((item) => item.id);

      regularSections.push(`
        <section class="card-stack" data-testid="snacks-grid-section">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">${escapeHtml(cat.name)} (${visibleCatItems.length})</h3>
            ${
              uncountedIds.length > 0
                ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncountedIds.join(','))}" data-check-all-label="${escapeHtml(cat.name)}">Check all ✓</button>`
                : `<span class="small muted">All counted</span>`
            }
          </div>
          <div class="snack-grid">
            ${visibleCatItems
              .map((item) => {
                const info = enabledById.get(item.id);
                const graphic = getSnackGraphicHtml(item, 68);
                if (isRoughSnackItem(item)) {
                  const val = info.entry.activeCount;
                  let tileCls = '';
                  let badgeText = '—';
                  if (val !== null) {
                    if (val <= 0) { tileCls = 'is-out'; badgeText = 'OUT'; }
                    else if (val <= 0.25) { tileCls = 'is-low'; badgeText = 'Almost'; }
                    else if (val < 1) { tileCls = 'is-half'; badgeText = 'Half'; }
                    else { tileCls = 'is-ok'; badgeText = 'Full'; }
                  }
                  const itemExps = (floor.expirations || []).filter((e) => e.itemId === item.id);
                  let urgentExpBadge = '';
                  for (const exp of itemExps) {
                    const cls = classifyExpiration(exp.date, expiringSoonDays, now);
                    if (!cls) continue;
                    if (cls.status === 'expired') {
                      urgentExpBadge = `<span class="milk-tile-exp is-expired">EXP</span>`;
                      break;
                    }
                    if (cls.status === 'expiring_soon' && !urgentExpBadge) {
                      urgentExpBadge = `<span class="milk-tile-exp">${cls.isWeekend ? 'WKND' : `${Math.max(0, cls.daysLeft)}d`}</span>`;
                    }
                  }
                  return `
                    <button type="button" class="snack-tile ${tileCls}" data-open-snack="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                      ${urgentExpBadge}
                      <span class="milk-tile-badge">${escapeHtml(badgeText)}</span>
                      ${graphic || `<span class="snack-tile-fallback">${escapeHtml(item.name)}</span>`}
                      <span class="snack-tile-name">${escapeHtml(item.name)}</span>
                    </button>
                  `;
                }
                const { cStatus } = info;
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
                  cStatus === 'now' ? 'NOW' : cStatus === 'next' ? 'Next' : cStatus === 'wait' ? 'Wait' : cStatus === 'ok' ? '✓' : '—';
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
    } else if (isPodCategoryRow) {
      const flaviaOrder = new Map(FLAVIA_POD_ITEM_IDS.map((id, idx) => [id, idx]));
      const flaviaItems = visibleCatItems
        .filter((it) => getPodBrand(it) === 'flavia')
        .sort((a, b) => (flaviaOrder.get(a.id) ?? 99) - (flaviaOrder.get(b.id) ?? 99));
      const nespOrder = new Map(NESPRESSO_POD_ITEM_IDS.map((id, idx) => [id, idx]));
      const nespItems = visibleCatItems
        .filter((it) => getPodBrand(it) === 'nespresso')
        .sort((a, b) => (nespOrder.get(a.id) ?? 99) - (nespOrder.get(b.id) ?? 99));
      const otherPodItems = visibleCatItems.filter((it) => !getPodBrand(it));

      const renderPodGridTiles = (list) =>
        list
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
              cStatus === 'now' ? 'NOW' : cStatus === 'next' ? 'Next' : cStatus === 'wait' ? 'Wait' : cStatus === 'ok' ? '✓' : '—';
            const graphic = getPodGraphicHtml(item, 68);
            return `
              <button type="button" class="snack-tile ${tileCls}" data-open-supply="${escapeHtml(item.id)}" aria-label="${escapeHtml(item.name)}">
                <span class="milk-tile-badge">${escapeHtml(badgeText)}</span>
                ${graphic}
                <span class="snack-tile-name">${escapeHtml(item.name)}</span>
              </button>
            `;
          })
          .join('');

      const blocks = [];
      if (flaviaItems.length > 0) {
        const uncheckedFlavia = flaviaItems
          .filter((item) => enabledById.get(item.id)?.cStatus === null)
          .map((item) => item.id);
        blocks.push(`
          <div class="pod-brand-block" data-testid="flavia-pods-grid">
            <div class="section-header-row">
              <h3 class="section-heading" style="margin:0">Flavia Pods (${flaviaItems.length})</h3>
              ${
                uncheckedFlavia.length > 0
                  ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncheckedFlavia.join(','))}" data-check-all-label="Flavia Pods">Check all ✓</button>`
                  : `<span class="small muted">Checked</span>`
              }
            </div>
            <div class="snack-grid">${renderPodGridTiles(flaviaItems)}</div>
          </div>
        `);
      }

      if (nespItems.length > 0 || (hasNespressoMachine && activeFilter === 'all')) {
        const uncheckedNesp = nespItems
          .filter((item) => enabledById.get(item.id)?.cStatus === null)
          .map((item) => item.id);
        blocks.push(`
          <div class="pod-brand-block" data-testid="nespresso-pods-grid">
            <div class="section-header-row">
              <h3 class="section-heading" style="margin:0">Nespresso Pods (${nespItems.length})</h3>
              <div style="display:flex;align-items:center;gap:6px">
                <button type="button" class="date-add-btn" data-manage-pods="nespresso">Flavors</button>
                ${
                  uncheckedNesp.length > 0
                    ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncheckedNesp.join(','))}" data-check-all-label="Nespresso Pods">Check all ✓</button>`
                    : nespItems.length > 0
                    ? `<span class="small muted">Checked</span>`
                    : ''
                }
              </div>
            </div>
            ${
              nespItems.length > 0
                ? `<div class="snack-grid">${renderPodGridTiles(nespItems)}</div>`
                : `<div class="small muted">No Nespresso flavors turned on here yet. Tap "Flavors" to choose which ones are stocked.</div>`
            }
          </div>
        `);
      }

      if (otherPodItems.length > 0) {
        const uncheckedOther = otherPodItems
          .filter((item) => enabledById.get(item.id)?.cStatus === null)
          .map((item) => item.id);
        blocks.push(`
          <div class="pod-brand-block">
            <div class="section-header-row">
              <h3 class="section-heading" style="margin:0">${escapeHtml(cat.name)} (${otherPodItems.length})</h3>
              ${
                uncheckedOther.length > 0
                  ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncheckedOther.join(','))}" data-check-all-label="${escapeHtml(cat.name)}">Check all ✓</button>`
                  : `<span class="small muted">Checked</span>`
              }
            </div>
            <div class="snack-grid">${renderPodGridTiles(otherPodItems)}</div>
          </div>
        `);
      }

      if (blocks.length > 0) {
        regularSections.push(
          `<section class="card-stack" data-testid="pods-grid-section">${blocks.join('')}</section>`
        );
      }
    } else {
      const sortedItems = getSortedChecklistItems(floor, visibleCatItems, now);
      const uncheckedIds = sortedItems
        .filter((item) => enabledById.get(item.id)?.cStatus === null)
        .map((item) => item.id);
      regularSections.push(`
        <section class="card-stack">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">${escapeHtml(cat.name)}</h3>
            ${
              uncheckedIds.length > 0
                ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncheckedIds.join(','))}" data-check-all-label="${escapeHtml(cat.name)}">Check all ✓</button>`
                : `<span class="small muted">Checked</span>`
            }
          </div>
          <div class="clean-list-card">${renderSupplyRowsHtml(sortedItems, false)}</div>
        </section>
      `);
    }
  }

  let flaggedEspressoHtml = '';
  if (flaggedEspressoInfos.length > 0) {
    flaggedEspressoHtml = `
      <section class="card-stack" data-testid="flagged-espresso-section">
        <h3 class="section-heading">Flagged Espresso &amp; Powders</h3>
        <div class="clean-list-card">${renderSupplyRowsHtml(flaggedEspressoInfos.map((x) => x.item), espressoSchedule === 'weekly')}</div>
      </section>
    `;
  }

  let specialEspressoCardHtml = '';
  if (deferredEspressoSections.length > 0 && activeFilter === 'all') {
    const isExpanded = expandedEspressoFloorIds.has(floor.id);
    const isWeeklyGroup = espressoSchedule === 'weekly';
    let headerPillHtml = `<span class="pill pill-wait">Last run (12:00 PM)</span>`;
    if (isWeeklyGroup) {
      if (flaggedEspressoInfos.length > 0) {
        headerPillHtml = `<span class="pill pill-next">${flaggedEspressoInfos.length} flagged</span>`;
      } else if (espressoTotalCount > 0 && espressoCheckedCount >= espressoTotalCount) {
        headerPillHtml = `<span class="pill pill-green">This week ✓</span>`;
      } else if (espressoCheckedCount > 0) {
        headerPillHtml = `<span class="pill pill-wait">${espressoCheckedCount}/${espressoTotalCount} this week</span>`;
      } else {
        headerPillHtml = `<span class="pill pill-gray">Weekly (${espressoTotalCount})</span>`;
      }
    }

    const bodySectionsHtml = isExpanded
      ? `
        <div class="espresso-schedule-body">
          ${
            espressoUncheckedIds.length > 0
              ? `<button type="button" class="check-all-btn" style="align-self:flex-start" data-check-all-items="${escapeHtml(espressoUncheckedIds.join(','))}" data-check-all-label="Espresso &amp; Powders">${isWeeklyGroup ? 'Check all good this week ✓' : 'Check all ✓'}</button>`
              : ''
          }
          ${deferredEspressoSections
            .map(
              ({ cat, items: secItems }) => `
                <div class="card-stack">
                  <div class="small muted" style="font-weight:600">${escapeHtml(cat.name)}</div>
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
              <strong style="font-size:0.96rem">${isWeeklyGroup ? 'Espresso & Powders • Weekly' : 'Espresso & Powders • Last run'}</strong>
              ${headerPillHtml}
            </div>
            <div class="small muted" style="margin-top:3px">
              ${
                isWeeklyGroup
                  ? 'Bigger containers — week concludes Fri 3 PM'
                  : 'Checked on Last run (12:00 PM)'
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

  // Combined top NEEDED & REMINDERS section (ONLY open items — fulfilled items vanish immediately!)
  const rankOrder = { now: 1, next: 2, wait: 3 };
  const sortedFlaggedSupplies = [...minimalFlaggedInfos].sort(
    (a, b) => (rankOrder[a.cStatus] || 9) - (rankOrder[b.cStatus] || 9)
  );
  const topNeededCount =
    openOnlyReminders.length +
    floorOpenNotesTop.length +
    (minimalView ? sortedFlaggedSupplies.length : 0);

  const combinedFlaggedHtml = minimalView
    ? sortedFlaggedSupplies
        .map((info) => {
          const rowCls = info.cStatus === 'now' ? 'is-now' : info.cStatus === 'wait' ? 'is-wait' : 'is-next';
          return `
            <div class="need-inset-row ${rowCls}" data-testid="flagged-supply-row">
              <button type="button" class="supply-check-tap" data-quick-fill-supply="${escapeHtml(info.item.id)}" aria-label="Mark ${escapeHtml(info.item.name)} filled">
                <span class="supply-circle"></span>
              </button>
              <button type="button" class="supply-main-btn" data-open-supply="${escapeHtml(info.item.id)}">
                <span class="supply-name">${escapeHtml(info.item.name)}</span>
                ${supplyStatusBadgeHtml(info.cStatus, info.entry, false)}
              </button>
            </div>
          `;
        })
        .join('')
    : '';

  const openRemindersRowsHtml = openOnlyReminders
    .map((rem) => {
      const cls = rem.priority === 'now' ? 'is-now' : rem.priority === 'wait' ? 'is-wait' : 'is-next';
      return `
        <div class="need-inset-row ${cls}">
          <button type="button" class="supply-check-tap" data-rem-done="${escapeHtml(rem.id)}" aria-label="Fulfill reminder ${escapeHtml(rem.text)}">
            <span class="supply-circle"></span>
          </button>
          <button type="button" class="supply-main-btn" data-rem-menu="${escapeHtml(rem.id)}">
            <span class="reminder-text" style="font-weight:600;font-size:0.95rem">${escapeHtml(rem.text)}</span>
            ${reminderPriorityBadgeHtml(rem)}
          </button>
          <button type="button" class="date-del-x" data-rem-del="${escapeHtml(rem.id)}" aria-label="Delete reminder">×</button>
        </div>
      `;
    })
    .join('');

  const floorNotesRowsHtml = floorOpenNotesTop
    .map(
      (n) => `
        <div class="need-inset-row">
          <button type="button" class="supply-check-tap" data-toggle-floor-note="${escapeHtml(n.id)}" aria-label="Complete note ${escapeHtml(n.text)}">
            <span class="supply-circle"></span>
          </button>
          <button type="button" class="supply-main-btn" id="btn-floor-note-open-${escapeHtml(n.id)}" data-go-notes-tab="1">
            <span class="supply-name">${escapeHtml(n.text)}</span>
            <span class="pill pill-wait">Note</span>
          </button>
        </div>
      `
    )
    .join('');

  const remindersSectionHtml =
    minimalView && topNeededCount === 0
      ? `
        <div class="minimal-reminder-bar" data-testid="floor-reminders">
          <button type="button" class="section-link-btn" id="btn-add-reminder">+ Add reminder or note</button>
        </div>
      `
      : `
        <section class="card-stack" data-testid="floor-reminders">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">NEEDED &amp; REMINDERS (${topNeededCount})</h3>
            <div style="display:flex;align-items:center;gap:10px">
              ${
                openOnlyReminders.length > 1
                  ? `<button type="button" class="section-link-btn" id="btn-check-all-reminders">Clear all</button>`
                  : ''
              }
              <button type="button" class="section-link-btn" id="btn-add-reminder">+ Add</button>
            </div>
          </div>
          <div class="inset-glass-list" data-testid="flagged-supplies-section">
            ${combinedFlaggedHtml}${openRemindersRowsHtml}${floorNotesRowsHtml}
          </div>
        </section>
      `;

  let minimalSuppliesHtml = '';
  if (minimalView && minimalManualCount > 0 && activeFilter === 'all') {
    const isSuppliesExpanded = expandedSuppliesFloorIds.has(floor.id);
    minimalSuppliesHtml += `
      <section class="card-stack" data-testid="manual-supplies-card">
        <button type="button" class="disclosure-glass-pill" data-toggle-supplies-card="${escapeHtml(floor.id)}">
          <span>All sugars, Nespresso &amp; supplies (${minimalManualCount})</span>
          <span class="small muted">${isSuppliesExpanded ? 'Hide' : 'Show ›'}</span>
        </button>
        ${
          isSuppliesExpanded
            ? `
              <div class="inset-glass-list" style="padding:12px">
                <div class="card-stack">
                ${minimalManualGroups
                  .map(
                    ({ cat, items: grpItems }) => `
                      <div class="card-stack">
                        <div class="small muted" style="font-weight:700">${escapeHtml(cat.name)}</div>
                        <div class="clean-list-card">${renderSupplyRowsHtml(grpItems, false)}</div>
                      </div>
                    `
                  )
                  .join('')}
                </div>
              </div>
            `
            : ''
        }
      </section>
    `;
  }

  let categoriesHtml = regularSections.join('') + minimalSuppliesHtml + flaggedEspressoHtml + specialEspressoCardHtml;
  if (!milkGridSectionHtml && !categoriesHtml) {
    categoriesHtml =
      activeFilter === 'needs'
        ? `<div class="banner banner-green"><div class="banner-title">Everything checked!</div><div class="small">All items on this floor are handled.</div></div>`
        : `<div class="card">No items enabled on this floor yet.</div>`;
  }

  const notesLastEdited = floor.notesUpdatedAt
    ? `Last edited: ${formatLocalDateTime(floor.notesUpdatedAt, now)}`
    : floor.notes?.trim()
    ? 'Preloaded note'
    : 'Not edited yet';

  const pauseBtnLabel = nextFloor ? 'Pause → Next' : 'Pause Floor';
  const finishBtnLabel = nextFloor
    ? `Finish → ${formatLocationTitle(nextFloor).replace(/^Floor /, 'F')}`
    : 'Finish Floor ✓';

  return {
    title: formatLocationTitle(floor),
    subtitle: `${stopLabel}${cartSubtitle}${statusSubtitle}`,
    backTo: 'floors',
    headerActionHtml: `<button type="button" class="glass-header-pill-btn" id="btn-floor-tools" aria-label="Floor options">•••</button>`,
    html: `
      ${after3BannerHtml}
      ${completedBannerHtml}
      ${floorPagerHtml}
      ${pinnedNoteHtml}
      ${minimalView ? '' : filterBarHtml}

      ${remindersSectionHtml}
      ${milkGridSectionHtml}
      ${categoriesHtml}

      <div class="route-action-bar">
        <button type="button" class="btn btn-secondary" id="btn-pause-next-floor">${escapeHtml(pauseBtnLabel)}</button>
        <button type="button" class="btn btn-primary" id="btn-finish-floor">${escapeHtml(finishBtnLabel)}</button>
      </div>

      <section class="card card-stack">
        <div class="section-header-row" style="padding:0">
          <label class="field-label" for="floor-notes-box" style="margin:0">Floor Info Notes</label>
          <button type="button" class="section-link-btn" id="btn-floor-open-notes">All Notes ›</button>
        </div>
        <textarea id="floor-notes-box" class="textarea" placeholder="Add notes about keys, cabinet layout, or timing...">${escapeHtml(floor.notes)}</textarea>
        <div id="floor-notes-updated" class="small muted">${escapeHtml(notesLastEdited)}</div>
      </section>
    `,
    bind(root) {
      clearFloorSwipeListeners();
      root.dataset.floorSwipeId = floor.id;

      root.querySelector('#btn-prev-floor')?.addEventListener('click', () => {
        if (prevAdjFloor) navigate(`floor:${prevAdjFloor.id}`, { slideDir: 'right' });
      });
      root.querySelector('#btn-next-floor')?.addEventListener('click', () => {
        if (nextAdjFloor) navigate(`floor:${nextAdjFloor.id}`, { slideDir: 'left' });
      });

      // Horizontal touch swipe between adjacent active floors (clamped, no accidental triggers)
      if (prevAdjFloor || nextAdjFloor) {
        floorSwipeAbortController = new AbortController();
        const { signal } = floorSwipeAbortController;
        let startX = 0;
        let startY = 0;
        let tracking = false;
        let lockedHorizontal = false;
        let lastDx = 0;
        let lastDy = 0;

        const resetTransform = (smooth = true) => {
          if (smooth) {
            root.style.transition = 'transform 160ms ease-out';
            root.style.transform = '';
            setTimeout(() => {
              if (root.dataset.floorSwipeId === floor.id) {
                root.style.transition = '';
              }
            }, 170);
          } else {
            root.style.transition = '';
            root.style.transform = '';
          }
        };

        root.addEventListener(
          'touchstart',
          (e) => {
            if (root.dataset.floorSwipeId !== floor.id) return;
            if (!e.touches || e.touches.length !== 1) return;
            const modalRoot = document.getElementById('modal-root');
            if (modalRoot && !modalRoot.hidden) return;
            if (e.target.closest('input, textarea, select, [contenteditable], .alert-filter-pills, .bring-filter-chips')) {
              return;
            }
            startX = e.touches[0].clientX;
            startY = e.touches[0].clientY;
            lastDx = 0;
            lastDy = 0;
            tracking = true;
            lockedHorizontal = false;
            root.style.transition = '';
          },
          { passive: true, signal }
        );

        root.addEventListener(
          'touchmove',
          (e) => {
            if (!tracking || !e.touches || e.touches.length !== 1) return;
            lastDx = e.touches[0].clientX - startX;
            lastDy = e.touches[0].clientY - startY;
            const absDx = Math.abs(lastDx);
            const absDy = Math.abs(lastDy);
            if (!lockedHorizontal) {
              if (absDy > 14 && absDy >= absDx) {
                tracking = false;
                return;
              }
              if (absDx > 14 && absDx > absDy * 1.4) {
                lockedHorizontal = true;
              } else {
                return;
              }
            }
            const hasTarget = (lastDx < 0 && Boolean(nextAdjFloor)) || (lastDx > 0 && Boolean(prevAdjFloor));
            const maxShift = hasTarget ? 54 : 18;
            const shift = Math.max(-maxShift, Math.min(maxShift, lastDx * (hasTarget ? 0.28 : 0.1)));
            root.style.transform = `translateX(${shift}px)`;
          },
          { passive: true, signal }
        );

        const finishTouch = (cancelled) => {
          if (!tracking) return;
          tracking = false;
          const absDx = Math.abs(lastDx);
          const absDy = Math.abs(lastDy);
          if (!cancelled && lockedHorizontal && absDx > 65 && absDx > absDy * 1.4) {
            if (lastDx < 0 && nextAdjFloor) {
              resetTransform(false);
              navigate(`floor:${nextAdjFloor.id}`, { slideDir: 'left' });
              return;
            }
            if (lastDx > 0 && prevAdjFloor) {
              resetTransform(false);
              navigate(`floor:${prevAdjFloor.id}`, { slideDir: 'right' });
              return;
            }
          }
          if (lockedHorizontal) resetTransform(true);
        };

        root.addEventListener('touchend', () => finishTouch(false), { passive: true, signal });
        root.addEventListener('touchcancel', () => finishTouch(true), { passive: true, signal });
      }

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

      document.getElementById('btn-floor-tools')?.addEventListener('click', () => {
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

      root.querySelectorAll('[data-floor-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          floorFilterById.set(floor.id, btn.dataset.floorFilter);
          rerender();
        });
      });

      if (openMilkItemId) {
        const autoItem = itemMap.get(openMilkItemId);
        if (autoItem) {
          setTimeout(() => {
            if (isRoughSnackItem(autoItem)) {
              openSnackMenuModal({ state, floor, item: autoItem, activeRun, commit, rerender });
            } else {
              openMilkMenuModal({ state, floor, item: autoItem, activeRun, commit, rerender });
            }
          }, 0);
        }
      }

      root.querySelectorAll('[data-check-all-items]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const itemIds = btn.dataset.checkAllItems.split(',').filter(Boolean);
          const label = btn.dataset.checkAllLabel || 'Items';
          const nowClick = new Date();
          const { updatedIds, undoSnapshot } = checkAllCategoryItems(
            state,
            floor.id,
            null,
            nowClick,
            { itemIds }
          );
          if (!updatedIds.length) return;
          recordActionHistory(
            state,
            `${floor.name} — Check all (${updatedIds.length} in ${label})`,
            undoSnapshot,
            nowClick
          );
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction(
            `Checked ${updatedIds.length} in ${label}`,
            'Undo',
            async () => {
              undoBatchAction(state, undoSnapshot);
              await commit();
              rerender();
              window.scrollTo(0, scrollY);
              showToast('Undone');
            }
          );
        });
      });

      root.querySelector('#btn-check-all-reminders')?.addEventListener('click', async () => {
        const scrollY = window.scrollY;
        const { updatedIds, undoSnapshot } = markAllRemindersDone(state, floor.id, new Date());
        if (!updatedIds.length) return;
        recordActionHistory(
          state,
          `${floor.name} — Marked ${updatedIds.length} reminders done`,
          undoSnapshot,
          new Date()
        );
        await commit();
        rerender();
        window.scrollTo(0, scrollY);
        showToastWithAction(
          `Marked ${updatedIds.length} reminders done`,
          'Undo',
          async () => {
            undoBatchAction(state, undoSnapshot);
            await commit();
            rerender();
            window.scrollTo(0, scrollY);
            showToast('Undone');
          }
        );
      });

      root.querySelectorAll('[data-open-milk]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openMilk);
          if (item) {
            openMilkMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      root.querySelectorAll('[data-add-milk-carton]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.addMilkCarton);
          if (item) {
            openAddMilkDateModal({
              state,
              floor,
              item,
              now: new Date(),
              activeRun,
              addCartonMode: true,
              commit,
              rerender,
            });
          }
        });
      });

      root.querySelector('#btn-out-everywhere-floor')?.addEventListener('click', () => {
        openMarkItemFullyOutModal({ state, commit, rerender });
      });

      root.querySelectorAll('[data-toggle-floor-note]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const note = (state.notes || []).find((n) => n.id === btn.dataset.toggleFloorNote);
          if (!note) return;
          const prevDone = Boolean(note.done);
          const prevDoneAt = note.doneAt || null;
          toggleNoteDone(state, note.id, new Date());
          recordActionHistory(
            state,
            `Completed note: ${note.text.slice(0, 36)}`,
            { kind: 'note_toggle', noteId: note.id, prevDone, prevDoneAt },
            new Date()
          );
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction('Note fulfilled', 'Undo', async () => {
            toggleNoteDone(state, note.id, new Date());
            await commit();
            rerender();
            window.scrollTo(0, scrollY);
          });
        });
      });

      root.querySelectorAll('[data-go-notes-tab]').forEach((btn) => {
        btn.addEventListener('click', () => navigate('notes'));
      });

      root.querySelectorAll('[data-open-snack]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const item = itemMap.get(btn.dataset.openSnack);
          if (item) {
            openSnackMenuModal({ state, floor, item, activeRun, commit, rerender });
          }
        });
      });

      root.querySelectorAll('[data-manage-pods]').forEach((btn) => {
        btn.addEventListener('click', () => {
          openManageFloorPodsModal({
            state,
            floor,
            podBrand: btn.dataset.managePods,
            commit,
            rerender,
          });
        });
      });

      root.querySelectorAll('[data-toggle-supply]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          const item = itemMap.get(btn.dataset.toggleSupply);
          const prevSlot = item ? { ...getLocationItemEntry(floor, item) } : null;
          const prevLastCheckedAt = floor.lastCheckedAt;
          toggleSupplyChecked(state, floor.id, btn.dataset.toggleSupply, nowClick);
          if (item && prevSlot) {
            recordActionHistory(
              state,
              `${floor.name} — Toggled ${item.name}`,
              { kind: 'inventory', locationId: floor.id, itemId: item.id, prevSlot, prevLastCheckedAt },
              nowClick
            );
          }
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

      root.querySelectorAll('[data-toggle-supplies-card]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const scrollY = window.scrollY;
          const id = btn.dataset.toggleSuppliesCard;
          if (expandedSuppliesFloorIds.has(id)) expandedSuppliesFloorIds.delete(id);
          else expandedSuppliesFloorIds.add(id);
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelectorAll('[data-quick-fill-supply]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const nowClick = new Date();
          const item = itemMap.get(btn.dataset.quickFillSupply);
          if (!item) return;
          const prevSlot = { ...getLocationItemEntry(floor, item) };
          const prevLastCheckedAt = floor.lastCheckedAt;
          setSupplyPriority(state, floor.id, item.id, 'ok', nowClick);
          recordActionHistory(
            state,
            `${floor.name} — Filled ${item.name}`,
            { kind: 'inventory', locationId: floor.id, itemId: item.id, prevSlot, prevLastCheckedAt },
            nowClick
          );
          touchFloorInProgress(state, floor.id, activeRun, nowClick);
          await commit();
          showToast(`${item.name} marked filled`);
          rerender();
          window.scrollTo(0, scrollY);
        });
      });

      root.querySelector('#btn-floor-open-notes')?.addEventListener('click', () => {
        navigate('notes');
      });

      root.querySelector('#btn-add-reminder')?.addEventListener('click', () => {
        openAddReminderModal({ state, floor, commit, rerender });
      });
      root.querySelectorAll('[data-rem-done]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const remId = btn.dataset.remDone;
          const rem = (floor.reminders || []).find((r) => r.id === remId);
          if (!rem) return;
          const prevDone = Boolean(rem.done);
          const prevDoneAt = rem.doneAt || null;
          toggleFloorReminderDone(state, floor.id, remId, new Date());
          const undoSnap = {
            kind: 'multi_reminders',
            locationId: floor.id,
            prevStates: [{ id: rem.id, done: prevDone, doneAt: prevDoneAt }],
          };
          recordActionHistory(state, `${floor.name} — Fulfilled "${rem.text}"`, undoSnap, new Date());
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction(`Fulfilled "${rem.text}"`, 'Undo', async () => {
            undoBatchAction(state, undoSnap);
            await commit();
            rerender();
            window.scrollTo(0, scrollY);
            showToast('Undone');
          });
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
          const remCopy = { ...rem };
          deleteFloorReminder(state, floor.id, rem.id);
          recordActionHistory(
            state,
            `${floor.name} — Deleted reminder "${remCopy.text}"`,
            { kind: 'reminder_restore', locationId: floor.id, reminder: remCopy },
            new Date()
          );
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
 * Screen 1 (Home): Alerts
 * Exact hierarchy: Expired -> Needed now -> Expiring soon (incl. weekend)
 * -> Needed next run -> Out of milk (plum) -> Low milk -> Can wait.
 * Tapping a milk alert opens that floor's milk menu directly; Replace opens the date swap modal right here.
 */
export function renderAlertsScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  navigate,
  commit,
  rerender,
}) {
  clearFloorSwipeListeners();
  const alerts = computeAlerts(state, now);
  const after3Pm = isAfterWorkdayReset(now);
  const eyebrowText = after3Pm
    ? `After 3 PM • Prep for ${formatWorkdayHeading(now)}`
    : formatTodayHeading(now);

  const activeFloors = (state.locations || []).filter((l) => l.active);
  const categoryMap = buildCategoryMap(state.categories);

  // If a previously selected floor/item was deleted, safely reset to 'all'
  if (alertFilterState.floorId !== 'all' && !activeFloors.some((f) => f.id === alertFilterState.floorId)) {
    alertFilterState.floorId = 'all';
  }
  if (alertFilterState.itemId !== 'all' && !(state.items || []).some((it) => it.id === alertFilterState.itemId)) {
    alertFilterState.itemId = 'all';
  }

  const nowEntriesAll = [...(alerts.checklistNow || []), ...(alerts.remindersNow || [])];
  const nextEntriesAll = [...(alerts.checklistNext || []), ...(alerts.remindersNext || [])];
  const waitEntriesAll = [...(alerts.checklistWait || []), ...(alerts.remindersWait || [])];
  const fullyOutAll = alerts.fullyOutOfStock || [];

  // Only expose floors, items, and alert types that actually appear on screen right now
  const presentFloorIds = new Set();
  const presentItemIds = new Set();
  const allVisibleEntries = [
    ...alerts.expired,
    ...nowEntriesAll,
    ...alerts.expiringSoon,
    ...nextEntriesAll,
    ...alerts.out,
    ...alerts.low,
    ...waitEntriesAll,
    ...alerts.snoozed,
  ];
  for (const entry of allVisibleEntries) {
    if (entry.location?.id) presentFloorIds.add(entry.location.id);
    if (entry.item?.id) presentItemIds.add(entry.item.id);
  }
  for (const summary of fullyOutAll) {
    if (summary.item?.id) presentItemIds.add(summary.item.id);
    for (const m of summary.missingFloors) {
      if (m.location?.id) presentFloorIds.add(m.location.id);
    }
  }

  const filterableFloors = activeFloors.filter((f) => presentFloorIds.has(f.id));
  const totalPresentCount = alerts.totalCount + alerts.waitCount + alerts.snoozed.length + fullyOutAll.length;

  // Reset any stale filter automatically when its matching alerts clear
  if (alertFilterState.floorId !== 'all' && !presentFloorIds.has(alertFilterState.floorId)) {
    alertFilterState.floorId = 'all';
  }
  if (alertFilterState.itemId !== 'all' && !presentItemIds.has(alertFilterState.itemId)) {
    alertFilterState.itemId = 'all';
  }

  const allTypePills = [
    { id: 'all', label: 'All', count: alerts.totalCount + alerts.waitCount + fullyOutAll.length, tone: '' },
    { id: 'expired', label: 'Expired', count: alerts.expired.length, tone: 'expired' },
    { id: 'now', label: 'Now', count: nowEntriesAll.length, tone: 'now' },
    { id: 'soon', label: 'Soon', count: alerts.expiringSoon.length, tone: 'next' },
    { id: 'next', label: 'Next run', count: nextEntriesAll.length, tone: 'next' },
    { id: 'out', label: 'Out of milk', count: alerts.out.length, tone: 'plum' },
    { id: 'low', label: 'Low milk', count: alerts.low.length, tone: 'low' },
    { id: 'wait', label: 'Can wait', count: waitEntriesAll.length, tone: 'wait' },
    { id: 'fully_out', label: 'Fully out', count: fullyOutAll.length, tone: 'plum' },
  ];
  const activeSelectedPill = allTypePills.find((p) => p.id === alertFilterState.type);
  if (alertFilterState.type !== 'all' && (!activeSelectedPill || activeSelectedPill.count === 0)) {
    alertFilterState.type = 'all';
  }
  const typePills = allTypePills.filter((p) => p.id === 'all' || p.count > 0);

  // Build <optgroup> item filter options containing ONLY items currently present in alerts (Milks first)
  const sortedCategories = [...(state.categories || [])].sort((a, b) => {
    const aMilk = a.id === 'cat-milk' || a.name.toLowerCase() === 'milk';
    const bMilk = b.id === 'cat-milk' || b.name.toLowerCase() === 'milk';
    if (aMilk !== bMilk) return aMilk ? -1 : 1;
    return 0;
  });
  const itemOptGroupsHtml = sortedCategories
    .map((cat) => {
      const catItems = (state.items || []).filter(
        (it) => it.categoryId === cat.id && presentItemIds.has(it.id)
      );
      if (!catItems.length) return '';
      return `<optgroup label="${escapeHtml(cat.name)}">${catItems
        .map(
          (it) =>
            `<option value="${escapeHtml(it.id)}"${alertFilterState.itemId === it.id ? ' selected' : ''}>${escapeHtml(it.name)}</option>`
        )
        .join('')}</optgroup>`;
    })
    .join('');

  const headingHtml = `
    <div class="home-heading-block">
      <div class="eyebrow">${escapeHtml(eyebrowText)}</div>
      <h2 class="page-display-title">Alerts</h2>
    </div>
  `;

  const filtersHtml =
    totalPresentCount > 0
      ? `
    <section class="alert-filters-card" aria-label="Filter alerts" data-testid="alert-filters">
      <div class="alert-search-wrap">
        <span class="alert-search-icon">${SEARCH_ICON_SVG}</span>
        <input
          type="search"
          id="alert-search-input"
          class="alert-search-input"
          value="${escapeHtml(alertFilterState.search)}"
          placeholder="Search items, floors, or notes..."
          aria-label="Search alerts"
          autocomplete="off"
        >
        <button type="button" class="alert-search-clear" id="alert-search-clear" aria-label="Clear search" ${alertFilterState.search ? '' : 'hidden'}>×</button>
      </div>
      <div class="alert-filter-selects">
        <select id="alert-filter-floor" class="alert-filter-select" aria-label="Filter by floor">
          <option value="all"${alertFilterState.floorId === 'all' ? ' selected' : ''}>All floors</option>
          ${filterableFloors
            .map(
              (f) =>
                `<option value="${escapeHtml(f.id)}"${alertFilterState.floorId === f.id ? ' selected' : ''}>${escapeHtml(formatLocationTitle(f))}</option>`
            )
            .join('')}
        </select>
        <select id="alert-filter-item" class="alert-filter-select" aria-label="Filter by item">
          <option value="all"${alertFilterState.itemId === 'all' ? ' selected' : ''}>All items</option>
          ${itemOptGroupsHtml}
        </select>
      </div>
      ${
        typePills.length > 1
          ? `
            <div class="alert-filter-pills" role="tablist" aria-label="Filter by alert type">
              ${typePills
                .map(
                  (p) => `
                    <button
                      type="button"
                      role="tab"
                      aria-selected="${alertFilterState.type === p.id ? 'true' : 'false'}"
                      class="alert-filter-pill${p.tone ? ` tone-${p.tone}` : ''}${alertFilterState.type === p.id ? ' is-active' : ''}"
                      data-alert-type="${escapeHtml(p.id)}"
                    >${escapeHtml(p.label)} (${p.count})</button>
                  `
                )
                .join('')}
            </div>
          `
          : ''
      }
      <div class="alert-filter-meta" id="alert-filter-meta" hidden></div>
    </section>
  `
      : '';

  let priorityTargets = new Map();
  let photoTargets = new Map();

  const buildResults = () => {
    priorityTargets = new Map();
    let targetCounter = 0;
    const regTarget = (target) => {
      const id = `t${++targetCounter}`;
      priorityTargets.set(id, target);
      return id;
    };

    photoTargets = new Map();
    let photoCounter = 0;
    const regPhoto = (data) => {
      const id = `p${++photoCounter}`;
      photoTargets.set(id, data);
      return id;
    };

    const q = alertFilterState.search.trim().toLowerCase();
    const selFloor = alertFilterState.floorId;
    const selItem = alertFilterState.itemId;
    const selType = alertFilterState.type;
    const hasFilter =
      Boolean(q) || selFloor !== 'all' || selItem !== 'all' || selType !== 'all';

    const matchesEntry = (entry, extraText = '') => {
      if (selFloor !== 'all' && entry.location?.id !== selFloor) return false;
      if (selItem !== 'all' && entry.item?.id !== selItem) return false;
      if (q) {
        const hay = [
          entry.location ? formatLocationTitle(entry.location) : '',
          entry.location?.name || '',
          entry.item?.name || '',
          entry.item?.categoryId ? categoryMap.get(entry.item.categoryId)?.name || '' : '',
          entry.reminder?.text || '',
          entry.label || '',
          entry.expiration?.date ? formatLocalDate(entry.expiration.date) : '',
          extraText,
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const matchesFullyOut = (summary) => {
      if (selItem !== 'all' && summary.item.id !== selItem) return false;
      if (selFloor !== 'all') {
        const missingHere = summary.missingFloors.some((m) => m.location.id === selFloor);
        if (!missingHere) return false;
      }
      if (q) {
        const catName = categoryMap.get(summary.item.categoryId)?.name || '';
        const floorNames = summary.missingFloors.map((m) => formatLocationTitle(m.location)).join(' ');
        const hay = `${summary.item.name} ${catName} ${floorNames} fully out of stock`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    };

    const renderGroup = (title, items, variantClass, stripeClass, getRow) => {
      if (!items.length) return '';
      return `
        <section class="card-stack" data-alert-section="${escapeHtml(title)}">
          <h3 class="section-heading">${escapeHtml(title)} (${items.length})</h3>
          ${items
            .map((item) => {
              const row = getRow(item);
              const jumpAttr = row.milkItemId
                ? `data-jump-milk="${escapeHtml(row.locationId)}::${escapeHtml(row.milkItemId)}"`
                : `data-jump-floor="${escapeHtml(row.locationId)}"`;
              const hasActions = Boolean(
                row.fulfillTargetId || row.replaceMilkId || row.priorityTargetId || row.photoTargetId
              );
              return `
                <div class="alert-card-row">
                  <button type="button" class="list-row-btn ${variantClass} ${stripeClass}" style="flex:1;min-width:0" ${jumpAttr}>
                    <div class="list-row-main">
                      <div class="list-row-title">${escapeHtml(row.title)}</div>
                      <div class="small">${escapeHtml(row.sub)}</div>
                    </div>
                  </button>
                  ${
                    hasActions
                      ? `
                        <div class="alert-row-actions">
                          ${
                            row.replaceMilkId
                              ? `<button type="button" class="btn btn-primary btn-compact alert-action-btn" data-replace-milk="${escapeHtml(row.locationId)}::${escapeHtml(row.replaceMilkId)}::${escapeHtml(row.replaceExpirationId || '')}">Replace</button>`
                              : row.fulfillTargetId
                              ? `<button type="button" class="btn btn-compact alert-action-btn alert-fulfill-btn" data-fulfill-alert="${escapeHtml(row.fulfillTargetId)}">${escapeHtml(row.fulfillLabel || '✓ Filled')}</button>`
                              : ''
                          }
                          ${
                            row.addCartonMilkId
                              ? `<button type="button" class="btn btn-secondary btn-compact alert-action-btn" data-add-carton="${escapeHtml(row.locationId)}::${escapeHtml(row.addCartonMilkId)}">+ Add</button>`
                              : ''
                          }
                          ${
                            row.priorityTargetId
                              ? `<button type="button" class="btn btn-secondary btn-compact alert-action-btn" data-change-priority="${escapeHtml(row.priorityTargetId)}">Priority</button>`
                              : ''
                          }
                          ${
                            row.photoTargetId
                              ? `<button type="button" class="btn btn-secondary btn-compact alert-action-btn" data-view-alert-photo="${escapeHtml(row.photoTargetId)}">Photo</button>`
                              : ''
                          }
                        </div>
                      `
                      : ''
                  }
                </div>
              `;
            })
            .join('')}
        </section>
      `;
    };

    const mapChecklistOrRemEntry = (a, fallbackLabel) => {
      if (a.type === 'milk_priority') {
        const isSnack = isRoughSnackItem(a.item);
        const targetObj = {
          kind: 'milk',
          locationId: a.location.id,
          itemId: a.item.id,
          milkStatus: a.milkStatus,
          currentPriority: a.priority,
          title: a.item.name,
        };
        const tid = regTarget(targetObj);
        return {
          locationId: a.location.id,
          milkItemId: a.item.id,
          replaceMilkId: isSnack ? '' : a.item.id,
          fulfillTargetId: tid,
          fulfillLabel: '✓ Full',
          title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
          sub: isSnack
            ? `${a.milkStatus === 'out' ? 'Out' : 'Almost out'} • ${fallbackLabel}`
            : `${a.milkStatus === 'out' ? 'Out of milk (0)' : `Low milk (${formatAmount(a.entry.activeCount, 'count')})`} • ${fallbackLabel}`,
          priorityTargetId: tid,
        };
      }
      if (a.reminder) {
        const tid = regTarget({
          kind: 'reminder',
          locationId: a.location.id,
          reminderId: a.reminder.id,
          currentPriority: a.reminder.priority,
          title: a.reminder.text,
        });
        return {
          locationId: a.location.id,
          fulfillTargetId: tid,
          fulfillLabel: '✓ Done',
          title: `${formatLocationTitle(a.location)} — ${a.reminder.text}`,
          sub: `Reminder • ${fallbackLabel}`,
          priorityTargetId: tid,
        };
      }
      const tid = regTarget({
        kind: 'supply',
        locationId: a.location.id,
        itemId: a.item.id,
        currentPriority: a.priority,
        title: a.item.name,
      });
      return {
        locationId: a.location.id,
        fulfillTargetId: tid,
        fulfillLabel: '✓ Filled',
        title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
        sub: `Supply • ${fallbackLabel}`,
        priorityTargetId: tid,
      };
    };

    const expiredList = selType === 'all' || selType === 'expired' ? alerts.expired.filter((a) => matchesEntry(a, 'expired')) : [];
    const nowList = selType === 'all' || selType === 'now' ? nowEntriesAll.filter((a) => matchesEntry(a, 'needed now urgent')) : [];
    const soonList = selType === 'all' || selType === 'soon' ? alerts.expiringSoon.filter((a) => matchesEntry(a, 'expiring soon weekend')) : [];
    const nextList = selType === 'all' || selType === 'next' ? nextEntriesAll.filter((a) => matchesEntry(a, 'needed next run')) : [];
    const outList = selType === 'all' || selType === 'out' ? alerts.out.filter((a) => matchesEntry(a, 'out of milk empty')) : [];
    const lowList = selType === 'all' || selType === 'low' ? alerts.low.filter((a) => matchesEntry(a, 'low milk')) : [];
    const waitList = selType === 'all' || selType === 'wait' ? waitEntriesAll.filter((a) => matchesEntry(a, 'can wait')) : [];
    const snoozedList = selType === 'all' ? alerts.snoozed.filter((a) => matchesEntry(a, 'skipped snoozed')) : [];
    const fullyOutList = selType === 'all' || selType === 'fully_out' ? fullyOutAll.filter(matchesFullyOut) : [];

    const matchedAlertRows =
      expiredList.length +
      nowList.length +
      soonList.length +
      nextList.length +
      outList.length +
      lowList.length +
      waitList.length +
      snoozedList.length;

    const expiredHtml = renderGroup('Expired', expiredList, 'banner-expired', 'status-stripe-red', (a) => ({
      locationId: a.location.id,
      milkItemId: a.source === 'shelf' ? a.item.id : '',
      replaceMilkId: a.source === 'shelf' ? a.item.id : '',
      addCartonMilkId: a.source === 'shelf' && !isRoughSnackItem(a.item) ? a.item.id : '',
      replaceExpirationId: a.source === 'shelf' ? a.expiration.id : '',
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: [
        formatLocalDate(a.expiration.date),
        a.label,
        a.expiration.fullness || null,
        a.expiration.qty ? `Qty ${a.expiration.qty}` : null,
      ]
        .filter(Boolean)
        .join(' • '),
      photoTargetId: a.expiration?.photoDataUrl
        ? regPhoto({
            title: `${a.item.name} Date Photo`,
            url: a.expiration.photoDataUrl,
            sub: `${formatLocationTitle(a.location)} • ${formatLocalDate(a.expiration.date)}`,
          })
        : '',
    }));

    const neededNowHtml = renderGroup('Needed Now', nowList, 'banner-now', 'status-stripe-now', (a) =>
      mapChecklistOrRemEntry(a, 'Needed now')
    );

    const soonHtml = renderGroup(
      `Expiring Soon (${state.settings.expiringSoonDays}d + weekend)`,
      soonList,
      'banner-next',
      'status-stripe-orange',
      (a) => ({
        locationId: a.location.id,
        milkItemId: a.source === 'shelf' ? a.item.id : '',
        replaceMilkId: a.source === 'shelf' ? a.item.id : '',
        addCartonMilkId: a.source === 'shelf' && !isRoughSnackItem(a.item) ? a.item.id : '',
        replaceExpirationId: a.source === 'shelf' ? a.expiration.id : '',
        title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
        sub: [
          formatLocalDate(a.expiration.date),
          a.label,
          a.expiration.fullness || null,
          a.expiration.qty ? `Qty ${a.expiration.qty}` : null,
        ]
          .filter(Boolean)
          .join(' • '),
        photoTargetId: a.expiration?.photoDataUrl
          ? regPhoto({
              title: `${a.item.name} Date Photo`,
              url: a.expiration.photoDataUrl,
              sub: `${formatLocationTitle(a.location)} • ${formatLocalDate(a.expiration.date)}`,
            })
          : '',
      })
    );

    const neededNextHtml = renderGroup('Needed Next Run', nextList, 'banner-next', 'status-stripe-orange', (a) =>
      mapChecklistOrRemEntry(a, 'Needed next run')
    );

    const hasOutSnack = outList.some((a) => isRoughSnackItem(a.item));
    const outHtml = renderGroup(hasOutSnack ? 'Out' : 'Out of Milk', outList, 'banner-plum', 'status-stripe-plum', (a) => {
      const isSnack = isRoughSnackItem(a.item);
      const tid = regTarget({
        kind: 'milk',
        locationId: a.location.id,
        itemId: a.item.id,
        milkStatus: 'out',
        currentPriority: a.entry.milkAlertPriority,
        title: a.item.name,
      });
      return {
        locationId: a.location.id,
        milkItemId: a.item.id,
        replaceMilkId: isSnack ? '' : a.item.id,
        fulfillTargetId: tid,
        fulfillLabel: '✓ Full',
        title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
        sub: isSnack
          ? 'Snack • Out'
          : `Active: 0 / Target ${formatAmount(a.entry.activeTarget, 'count')} ${a.item.unit || ''}`.trim(),
        priorityTargetId: tid,
      };
    });

    const hasLowSnack = lowList.some((a) => isRoughSnackItem(a.item));
    const lowHtml = renderGroup(hasLowSnack ? 'Low / Almost Out' : 'Low Milk', lowList, 'banner-low', 'status-stripe-low', (a) => {
      const isSnack = isRoughSnackItem(a.item);
      const tid = regTarget({
        kind: 'milk',
        locationId: a.location.id,
        itemId: a.item.id,
        milkStatus: 'low',
        currentPriority: a.entry.milkAlertPriority,
        title: a.item.name,
      });
      return {
        locationId: a.location.id,
        milkItemId: a.item.id,
        replaceMilkId: isSnack ? '' : a.item.id,
        addCartonMilkId: isSnack ? '' : a.item.id,
        fulfillTargetId: tid,
        fulfillLabel: '✓ Full',
        title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
        sub: isSnack
          ? 'Snack • Almost out'
          : `${formatAmount(a.entry.activeCount, 'count')} / Target ${formatAmount(a.entry.activeTarget, 'count')}`,
        priorityTargetId: tid,
      };
    });

    const waitHtml = renderGroup('Can Wait', waitList, 'banner-info', 'status-stripe-blue', (a) =>
      mapChecklistOrRemEntry(a, 'Can wait (moves up after 1 day)')
    );

    const snoozedHtml = snoozedList.length
      ? `
        <section class="card-stack">
          <h3 class="section-heading">Skipped Until Tomorrow (${snoozedList.length})</h3>
          ${snoozedList
            .map(
              (a) => `
                <div class="alert-card-row">
                  <button type="button" class="list-row-btn status-stripe-gray" style="flex:1;min-width:0" data-jump-milk="${escapeHtml(a.location.id)}::${escapeHtml(a.item.id)}">
                    <div class="list-row-main">
                      <div class="list-row-title">${escapeHtml(formatLocationTitle(a.location))} — ${escapeHtml(a.item.name)}</div>
                      <div class="small muted">${escapeHtml(formatAmount(a.entry.activeCount, a.item.trackMode))} • Skipped until next day</div>
                    </div>
                  </button>
                  <div class="alert-row-actions">
                    <button type="button" class="btn btn-secondary btn-compact alert-action-btn" data-unsnooze-alert="${escapeHtml(a.location.id)}::${escapeHtml(a.item.id)}">Show</button>
                  </div>
                </div>
              `
            )
            .join('')}
        </section>
      `
      : '';

    // Fully Out of Stock section — ALWAYS at the bottom of Alerts/Home
    const showFullyOutSection = selType === 'all' || selType === 'fully_out';
    const fullyOutCardsHtml = fullyOutList.length
      ? fullyOutList
          .map((summary) => {
            const isMilk = isMilkItem(summary.item);
            const isSnack = isRoughSnackItem(summary.item);
            const graphicHtml = isMilk
              ? getMilkGraphicHtml(summary.item, 36)
              : isSnack || getSnackPhotoKey(summary.item)
              ? getSnackGraphicHtml(summary.item, 36)
              : '';
            const missingFiltered =
              selFloor !== 'all'
                ? summary.missingFloors.filter((m) => m.location.id === selFloor)
                : summary.missingFloors;
            const chipsHtml = missingFiltered.length
              ? `
                <div class="small" style="font-weight:650">Missing on ${missingFiltered.length} ${missingFiltered.length === 1 ? 'floor' : 'floors'}:</div>
                <div class="fully-out-chips">
                  ${missingFiltered
                    .map((m) => {
                      const jumpAttr =
                        isMilk || isSnack
                          ? `data-jump-milk="${escapeHtml(m.location.id)}::${escapeHtml(summary.item.id)}"`
                          : `data-jump-floor="${escapeHtml(m.location.id)}"`;
                      return `
                        <button type="button" class="fully-out-floor-chip tone-${escapeHtml(m.status)}" ${jumpAttr}>
                          <span>${escapeHtml(formatLocationTitle(m.location))}</span>
                          <span class="fully-out-floor-reason">${escapeHtml(m.reason)}</span>
                        </button>
                      `;
                    })
                    .join('')}
                </div>
              `
              : `<div class="small muted">No floors marked missing for ${escapeHtml(summary.item.name)} yet.</div>`;

            const extraParts = [];
            if (summary.uncountedFloors.length > 0) {
              const names =
                summary.uncountedFloors.length <= 6
                  ? summary.uncountedFloors.map((u) => u.location.name).join(', ')
                  : `${summary.uncountedFloors.length} floors`;
              extraParts.push(`Not checked: ${names}`);
            }
            if (summary.stockedFloors.length > 0) {
              extraParts.push(`Still stocked: ${summary.stockedFloors.length}`);
            }

            return `
              <div class="fully-out-card" data-fully-out-item="${escapeHtml(summary.item.id)}">
                <div class="fully-out-head">
                  <div class="fully-out-title-wrap">
                    ${graphicHtml}
                    <div style="min-width:0">
                      <div style="font-weight:750;font-size:1rem">${escapeHtml(summary.item.name)}</div>
                      <span class="pill pill-plum">Out everywhere</span>
                    </div>
                  </div>
                  <button type="button" class="btn btn-secondary btn-compact" data-back-in-stock="${escapeHtml(summary.item.id)}">Back in stock</button>
                </div>
                ${chipsHtml}
                ${extraParts.length ? `<div class="small muted">${escapeHtml(extraParts.join(' • '))}</div>` : ''}
              </div>
            `;
          })
          .join('')
      : `<div class="small muted">None marked out of stock right now. Tap "+ Mark Item Out" if the building runs out of something (like oat milk).</div>`;

    const fullyOutHtml = showFullyOutSection
      ? `
        <section class="card-stack fully-out-section" data-testid="fully-out-section">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">Fully Out of Stock (${fullyOutList.length})</h3>
            <button type="button" class="date-add-btn" id="btn-mark-item-fully-out">+ Mark Item Out</button>
          </div>
          ${fullyOutCardsHtml}
        </section>
      `
      : '';

    const activeEmptyHtml =
      matchedAlertRows === 0
        ? hasFilter
          ? selType === 'fully_out' && fullyOutList.length > 0
            ? ''
            : `<div class="card"><div class="small muted">No alerts match your current filters.</div></div>`
          : `<div class="banner banner-green"><div class="banner-title">No alerts right now</div><div class="small">All checked items, milk dates, and reminders look clear.</div></div>`
        : '';

    return {
      html: `${activeEmptyHtml}${expiredHtml}${neededNowHtml}${soonHtml}${neededNextHtml}${outHtml}${lowHtml}${waitHtml}${snoozedHtml}${fullyOutHtml}`,
      hasFilter,
      shownCount: matchedAlertRows + (showFullyOutSection ? fullyOutList.length : 0),
    };
  };

  const initialResults = buildResults();

  return {
    title: 'Pantry Route',
    subtitle: `${alerts.totalCount} active${alerts.waitCount ? ` • ${alerts.waitCount} can wait` : ''}${fullyOutAll.length ? ` • ${fullyOutAll.length} out all` : ''}`,
    html: `${headingHtml}${filtersHtml}<div id="alerts-results" class="card-stack">${initialResults.html}</div>`,
    bind(root) {
      const resultsEl = root.querySelector('#alerts-results');
      const searchInput = root.querySelector('#alert-search-input');
      const searchClear = root.querySelector('#alert-search-clear');
      const floorSelect = root.querySelector('#alert-filter-floor');
      const itemSelect = root.querySelector('#alert-filter-item');
      const metaEl = root.querySelector('#alert-filter-meta');

      const updateMeta = (hasFilter, shownCount) => {
        if (!metaEl) return;
        if (!hasFilter) {
          metaEl.hidden = true;
          metaEl.innerHTML = '';
          return;
        }
        metaEl.hidden = false;
        metaEl.innerHTML = `
          <span class="small muted">Showing ${shownCount} ${shownCount === 1 ? 'result' : 'results'}</span>
          <button type="button" class="alert-clear-btn" id="btn-clear-alert-filters">Clear filters</button>
        `;
        metaEl.querySelector('#btn-clear-alert-filters')?.addEventListener('click', () => {
          alertFilterState.search = '';
          alertFilterState.floorId = 'all';
          alertFilterState.itemId = 'all';
          alertFilterState.type = 'all';
          if (searchInput) searchInput.value = '';
          if (searchClear) searchClear.hidden = true;
          if (floorSelect) floorSelect.value = 'all';
          if (itemSelect) itemSelect.value = 'all';
          root.querySelectorAll('[data-alert-type]').forEach((b) => {
            const active = b.dataset.alertType === 'all';
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          refreshResults();
        });
      };

      const bindResultListeners = () => {
        resultsEl.querySelectorAll('[data-jump-floor]').forEach((btn) => {
          btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
        });
        resultsEl.querySelectorAll('[data-jump-milk]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const [locId, itemId] = btn.dataset.jumpMilk.split('::');
            navigate(`floor:${locId}`, { openMilkItemId: itemId });
          });
        });
        resultsEl.querySelectorAll('[data-replace-milk]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const [locId, itemId, expId] = btn.dataset.replaceMilk.split('::');
            const floor = state.locations.find((l) => l.id === locId);
            const item = state.items.find((i) => i.id === itemId);
            if (floor && item) {
              openAddMilkDateModal({
                state,
                floor,
                item,
                now: new Date(),
                activeRun,
                replaceMode: true,
                replaceExpirationId: expId || null,
                commit,
                rerender,
              });
            }
          });
        });
        resultsEl.querySelectorAll('[data-add-carton]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const [locId, itemId] = btn.dataset.addCarton.split('::');
            const floor = state.locations.find((l) => l.id === locId);
            const item = state.items.find((i) => i.id === itemId);
            if (floor && item) {
              openAddMilkDateModal({
                state,
                floor,
                item,
                now: new Date(),
                activeRun,
                addCartonMode: true,
                commit,
                rerender,
              });
            }
          });
        });
        const fulfillTarget = async (target) => {
          if (!target) return;
          const loc = state.locations.find((l) => l.id === target.locationId);
          if (!loc) return;
          const nowClick = new Date();
          let undoSnapshot = null;
          let toastMsg = `${target.title} marked filled`;

          if (target.kind === 'supply') {
            const item = state.items.find((i) => i.id === target.itemId);
            if (!item) return;
            undoSnapshot = {
              kind: 'inventory',
              locationId: loc.id,
              itemId: item.id,
              prevSlot: { ...getLocationItemEntry(loc, item) },
              prevLastCheckedAt: loc.lastCheckedAt,
            };
            setSupplyPriority(state, loc.id, item.id, 'ok', nowClick);
            toastMsg = `${item.name} filled on ${loc.name}`;
          } else if (target.kind === 'reminder') {
            const rem = (loc.reminders || []).find((r) => r.id === target.reminderId);
            if (!rem) return;
            undoSnapshot = {
              kind: 'multi_reminders',
              locationId: loc.id,
              prevStates: [{ id: rem.id, done: Boolean(rem.done), doneAt: rem.doneAt || null }],
            };
            rem.done = true;
            rem.doneAt = nowClick.toISOString();
            toastMsg = `Done: ${rem.text}`;
          } else if (target.kind === 'milk') {
            const item = state.items.find((i) => i.id === target.itemId);
            if (!item) return;
            undoSnapshot = {
              kind: 'inventory',
              locationId: loc.id,
              itemId: item.id,
              prevSlot: { ...getLocationItemEntry(loc, item) },
              prevLastCheckedAt: loc.lastCheckedAt,
            };
            fillItemToTarget(state, loc.id, item.id, nowClick);
            toastMsg = `${item.name} marked Full on ${loc.name}`;
          }

          if (undoSnapshot) {
            recordActionHistory(state, toastMsg, undoSnapshot, nowClick);
          }

          await commit();
          rerender();
          showToastWithAction(toastMsg, 'Undo', async () => {
            if (undoSnapshot && undoBatchAction(state, undoSnapshot)) {
              await commit();
              rerender();
              showToast('Undone');
            }
          });
        };

        resultsEl.querySelectorAll('[data-fulfill-alert]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const target = priorityTargets.get(btn.dataset.fulfillAlert);
            fulfillTarget(target);
          });
        });

        resultsEl.querySelectorAll('[data-change-priority]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const target = priorityTargets.get(btn.dataset.changePriority);
            if (target) openAlertPriorityModal({ state, target, commit, rerender });
          });
        });
        resultsEl.querySelectorAll('[data-view-alert-photo]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const p = photoTargets.get(btn.dataset.viewAlertPhoto);
            if (p) openPhotoPreviewModal(p.title, p.url, p.sub);
          });
        });
        resultsEl.querySelectorAll('[data-unsnooze-alert]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const [locId, itemId] = btn.dataset.unsnoozeAlert.split('::');
            unsnoozeLowAlert(state, locId, itemId);
            await commit();
            showToast('Alert restored');
            rerender();
          });
        });
        resultsEl.querySelector('#btn-mark-item-fully-out')?.addEventListener('click', () => {
          openPickFullyOutItemModal({ state, commit, rerender });
        });
        resultsEl.querySelectorAll('[data-back-in-stock]').forEach((btn) => {
          btn.addEventListener('click', async () => {
            const itemId = btn.dataset.backInStock;
            const item = state.items.find((it) => it.id === itemId);
            const { changed, undoSnapshot } = setItemFullyOutOfStock(state, itemId, false);
            if (!changed) return;
            recordActionHistory(
              state,
              `${item ? item.name : 'Item'} back in stock`,
              undoSnapshot,
              new Date()
            );
            await commit();
            rerender();
            showToastWithAction(
              `${item ? item.name : 'Item'} back in stock`,
              'Undo',
              async () => {
                undoBatchAction(state, undoSnapshot);
                await commit();
                rerender();
                showToast('Undone');
              }
            );
          });
        });
      };

      const refreshResults = () => {
        const res = buildResults();
        resultsEl.innerHTML = res.html;
        updateMeta(res.hasFilter, res.shownCount);
        bindResultListeners();
      };

      updateMeta(initialResults.hasFilter, initialResults.shownCount);
      bindResultListeners();

      // Update only #alerts-results while typing so the iPhone keyboard never drops focus
      searchInput?.addEventListener('input', () => {
        alertFilterState.search = searchInput.value;
        if (searchClear) searchClear.hidden = !alertFilterState.search;
        refreshResults();
      });
      searchClear?.addEventListener('click', () => {
        alertFilterState.search = '';
        if (searchInput) searchInput.value = '';
        searchClear.hidden = true;
        refreshResults();
        searchInput?.focus();
      });
      floorSelect?.addEventListener('change', () => {
        alertFilterState.floorId = floorSelect.value;
        refreshResults();
      });
      itemSelect?.addEventListener('change', () => {
        alertFilterState.itemId = itemSelect.value;
        refreshResults();
      });
      root.querySelectorAll('[data-alert-type]').forEach((btn) => {
        btn.addEventListener('click', () => {
          alertFilterState.type = btn.dataset.alertType;
          root.querySelectorAll('[data-alert-type]').forEach((b) => {
            const active = b.dataset.alertType === alertFilterState.type;
            b.classList.toggle('is-active', active);
            b.setAttribute('aria-selected', active ? 'true' : 'false');
          });
          refreshResults();
        });
      });
    },
  };
}

/**
 * Screen 5: Bring List ("What to bring" -> "Packing checklist" card matching reference #2)
 * Default ON: Needed now + Needed next run. Optional 1-tap toggle pills for everything else.
 */
export function renderBringScreen({ state, now, navigate, commit, rerender }) {
  clearFloorSwipeListeners();
  const bring = computeBringList(state, now, bringFilterState);

  const toggleChips = [
    { key: 'includeOut', label: 'Out of milk', count: bring.counts.out, tone: 'plum' },
    { key: 'includeLow', label: 'Low milk', count: bring.counts.low, tone: 'low' },
    { key: 'includeWait', label: 'Can wait', count: bring.counts.wait, tone: 'wait' },
    { key: 'includeAlways', label: 'Always bring', count: bring.counts.always, tone: 'gray' },
  ];

  const filterChipsHtml = `
    <div class="bring-filter-chips" role="group" aria-label="Include extra items">
      <span class="bring-chip is-locked">Now &amp; Next (${bring.counts.primary})</span>
      ${toggleChips
        .map(
          (chip) => `
            <button
              type="button"
              class="bring-chip${bringFilterState[chip.key] ? ` is-on tone-${chip.tone}` : ''}"
              data-bring-toggle="${escapeHtml(chip.key)}"
              aria-pressed="${bringFilterState[chip.key] ? 'true' : 'false'}"
            >${escapeHtml(chip.label)} (${chip.count})</button>
          `
        )
        .join('')}
    </div>
  `;

  const lineBadgeHtml = (row) => {
    if (row.isAlwaysBring) return `<span class="pill pill-gray">Always</span>`;
    if (row.status === 'now') return `<span class="pill pill-now">Now</span>`;
    if (row.status === 'out') return `<span class="pill pill-plum">Out</span>`;
    if (row.status === 'next') return `<span class="pill pill-next">Next</span>`;
    if (row.status === 'low') return `<span class="pill pill-low">Low</span>`;
    if (row.status === 'wait') return `<span class="pill pill-wait">Wait</span>`;
    return '';
  };

  const formatLineSub = (row) => {
    const mode = row.item.trackMode;
    const unit = row.item.unit ? ` ${row.item.unit}` : '';
    const floorName = formatLocationTitle(row.location);
    const cartTag = row.location.needsCart === 'yes' ? ' • Cart' : '';
    if (row.isReminder) return `${floorName} • Reminder${cartTag}`;
    if (row.isChecklistSupply) {
      return row.isAlwaysBring
        ? `${floorName} • ${formatAmount(row.fromCart, 'count')}${unit}${cartTag}`
        : `${floorName}${cartTag}`;
    }
    return `${floorName} • ${formatAmount(row.fromCart, mode)}${unit}${cartTag}`;
  };

  const packingBodyHtml =
    bring.lines.length > 0
      ? bring.lines
          .map((row) => {
            const pickedCls = row.pickedUp ? ' is-picked' : '';
            const deliverBtnHtml = !row.isAlwaysBring
              ? `
                <button
                  type="button"
                  class="deliver-mini-btn"
                  data-deliver-line="${escapeHtml(row.location.id)}::${escapeHtml(row.item.id)}::0::0::${row.isChecklistSupply ? '1' : '0'}::${row.isReminder ? '1' : '0'}"
                  aria-label="Mark ${escapeHtml(row.item.name)} done on ${escapeHtml(formatLocationTitle(row.location))}"
                >${row.isReminder ? 'Done' : 'Placed'}</button>
              `
              : '';
            return `
              <div class="packing-row${pickedCls}">
                <button type="button" class="packing-check-btn" data-toggle-key="${escapeHtml(row.key)}">
                  <span class="check-box" aria-hidden="true">${row.pickedUp ? '✓' : ''}</span>
                  <span class="packing-row-text">
                    <span class="packing-row-title">
                      <span>${escapeHtml(row.item.name)}</span>
                      ${lineBadgeHtml(row)}
                    </span>
                    <span class="packing-row-sub">${escapeHtml(formatLineSub(row))}</span>
                  </span>
                </button>
                ${deliverBtnHtml}
              </div>
            `;
          })
          .join('')
      : `<div class="empty-inline">Nothing flagged for Needed now or Next run. Toggle chips above to include more.</div>`;

  const heldBackNoteHtml =
    bring.fullyOutSkippedItems?.length > 0
      ? `<div class="small muted" style="padding:0 4px">Held back (fully out of stock): ${escapeHtml(bring.fullyOutSkippedItems.map((it) => it.name).join(', '))}</div>`
      : '';

  return {
    title: 'Bring',
    subtitle: '',
    html: `
      <h2 class="page-display-title">What to bring</h2>
      ${filterChipsHtml}

      <section class="packing-card" data-testid="packing-card">
        <div class="packing-card-head">
          <span class="packing-card-title">Packing checklist</span>
          <span class="packing-card-count">${bring.pickedUpLines} of ${bring.totalLines} packed</span>
        </div>
        <div class="packing-list">${packingBodyHtml}</div>
      </section>

      ${
        bring.pickedUpLines > 0
          ? `<button type="button" class="btn btn-secondary btn-block" id="btn-clear-picked">Clear packed checkmarks (${bring.pickedUpLines})</button>`
          : ''
      }
      ${heldBackNoteHtml}
    `,
    bind(root) {
      root.querySelectorAll('[data-bring-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = btn.dataset.bringToggle;
          bringFilterState[key] = !bringFilterState[key];
          rerender();
        });
      });

      root.querySelector('#btn-clear-picked')?.addEventListener('click', async () => {
        state.bringPickedUp = {};
        await commit();
        showToast('Cleared packed checkmarks');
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

      root.querySelectorAll('[data-deliver-line]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const scrollY = window.scrollY;
          const [locId, itemId, , , supFlag, remFlag] = btn.dataset.deliverLine.split('::');
          const snap = markBringLineDelivered(
            state,
            locId,
            itemId,
            {
              isChecklistSupply: supFlag === '1',
              isReminder: remFlag === '1',
            },
            new Date()
          );
          if (!snap) return;
          recordActionHistory(
            state,
            remFlag === '1' ? 'Bring list — Reminder done' : 'Bring list — Marked placed on floor',
            snap,
            new Date()
          );
          await commit();
          rerender();
          window.scrollTo(0, scrollY);
          showToastWithAction(remFlag === '1' ? 'Reminder done' : 'Marked placed on floor', 'Undo', async () => {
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
