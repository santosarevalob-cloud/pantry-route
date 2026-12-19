import {
  classifyExpiration,
  formatLocalDate,
  formatLocalDateTime,
  formatTodayHeading,
  formatWorkdayHeading,
  getDefaultRunId,
  getLocalDateString,
  isAfterWorkdayReset,
  isFruitCheckDone,
  parseFlexibleDateInput,
} from './dates.js';
import {
  addFloorReminder,
  addLocationExpiration,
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
  getFloorEspressoPowderSchedule,
  getFloorFinishCheck,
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
  markAllRemindersDone,
  markBringLineDelivered,
  markLocationChecked,
  setFloorReminderPriority,
  setFloorRunStatus,
  setLocationItemConfig,
  setLocationItemCount,
  setLocationReserveCount,
  setMilkAlertPriority,
  setSupplyPriority,
  snoozeLowAlertUntilNextDay,
  stepLocationItemCount,
  stepLocationReserveCount,
  toggleFloorReminderDone,
  toggleFruitCheck,
  toggleSupplyChecked,
  touchFloorInProgress,
  undoBatchAction,
  undoBringLineDelivered,
  unsnoozeLowAlert,
} from './logic.js';
import { getMilkGraphicHtml, getSnackGraphicHtml, getSnackPhotoKey } from './milk-art.js';
import { FULLNESS_OPTIONS, RUN_TYPES, URGENCY_LEVELS } from './seed-data.js';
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
const bringFilterState = {
  includeOut: false,
  includeLow: false,
  includeWait: false,
  includeAlways: false,
  includeReserve: false,
};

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

function reserveBadgeHtml(resStatus) {
  if (resStatus === 'empty') return `<span class="pill pill-next">Reserve empty</span>`;
  if (resStatus === 'low') return `<span class="pill pill-next">Reserve low</span>`;
  if (resStatus === 'ok') return `<span class="pill pill-green">Reserve fine</span>`;
  return `<span class="pill pill-gray">Reserve uncounted</span>`;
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
  activeRun = getDefaultRunId(now),
  commit,
  rerender,
}) {
  const addDaysStr = (days) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, 12, 0, 0, 0);
    return getLocalDateString(d);
  };

  let selectedFullness = '';
  let capturedPhotoDataUrl = null;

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
          <div class="field-label">Snap date photo (optional)</div>
          <div class="small muted">Saves a quick snapshot next to the date while you type it.</div>
          <div id="md-photo-preview-wrap" hidden>
            <img id="md-photo-preview" alt="Date photo preview" class="date-photo-preview">
            <button type="button" class="btn btn-secondary btn-compact" id="md-photo-remove">Remove Photo</button>
          </div>
          <label class="btn btn-secondary btn-block photo-snap-btn" for="md-photo-input">
            ${ICONS.camera}
            <span id="md-photo-label">Snap Date Photo</span>
            <input id="md-photo-input" type="file" accept="image/*" capture="environment" class="sr-only-input">
          </label>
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
              placeholder="12/24, Dec 24, or 2026-12-24"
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
      const photoInput = modalRoot.querySelector('#md-photo-input');
      const photoPreviewWrap = modalRoot.querySelector('#md-photo-preview-wrap');
      const photoPreviewImg = modalRoot.querySelector('#md-photo-preview');
      const photoLabel = modalRoot.querySelector('#md-photo-label');
      const photoRemoveBtn = modalRoot.querySelector('#md-photo-remove');

      photoInput.addEventListener('change', async () => {
        const file = photoInput.files?.[0];
        if (!file) return;
        try {
          capturedPhotoDataUrl = await compressImageFileToDataUrl(file, 640, 0.65);
          photoPreviewImg.src = capturedPhotoDataUrl;
          photoPreviewWrap.hidden = false;
          photoLabel.textContent = 'Retake Date Photo';
          dateInput.focus();
        } catch {
          showToast('Could not read that photo');
        }
      });

      photoRemoveBtn.addEventListener('click', () => {
        capturedPhotoDataUrl = null;
        photoInput.value = '';
        photoPreviewImg.removeAttribute('src');
        photoPreviewWrap.hidden = true;
        photoLabel.textContent = 'Snap Date Photo';
      });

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
          new Date(),
          capturedPhotoDataUrl
        );
        if (!added) {
          showToast('Please enter a valid expiration date');
          return;
        }
        touchFloorInProgress(state, floor.id, activeRun, new Date());
        await commit();
        close();
        showToast(capturedPhotoDataUrl ? 'Expiration date & photo saved' : 'Expiration date saved');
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
            <button type="button" class="btn btn-primary btn-compact" style="flex:1.4" id="mm-full">Full (${escapeHtml(formatAmount(entry.activeTarget, 'count'))}) ✓</button>
          </div>
        </div>

        ${priorityChipsHtml}
        ${snoozeSectionHtml}
        ${reserveQuickHtml}

        <div class="milk-dates-strip">
          <div class="milk-dates-head">
            <span class="small" style="font-weight:600">Expiration Dates</span>
            <button type="button" class="date-add-btn" id="mm-add-date">+ Add date</button>
          </div>
          ${expRowsHtml}
        </div>

        <div class="btn-row" style="padding-top:4px">
          <button type="button" class="btn btn-secondary btn-compact" style="flex:1" id="mm-more-opts">Options &amp; Reserve ›</button>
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
        </div>
      </div>
    `,
    onMount(modalRoot, close) {
      modalRoot.querySelectorAll('[data-alert-prio]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const prio = btn.dataset.alertPrio;
          const nowClick = new Date();
          if (target.kind === 'supply') {
            setSupplyPriority(state, target.locationId, target.itemId, prio, nowClick);
          } else if (target.kind === 'reminder') {
            setFloorReminderPriority(state, target.locationId, target.reminderId, prio, nowClick);
          } else if (target.kind === 'milk') {
            setMilkAlertPriority(state, target.locationId, target.itemId, prio, nowClick);
          }
          await commit();
          close();
          showToast(`Moved to ${getUrgencyMeta(prio).label}`);
          rerender();
        });
      });

      modalRoot.querySelector('#alert-skip-1d')?.addEventListener('click', async () => {
        setMilkAlertPriority(state, target.locationId, target.itemId, null, new Date());
        snoozeLowAlertUntilNextDay(state, target.locationId, target.itemId, new Date());
        await commit();
        close();
        showToast('Skipped alert until tomorrow');
        rerender();
      });

      modalRoot.querySelector('#alert-mark-resolved').addEventListener('click', async () => {
        const nowClick = new Date();
        if (target.kind === 'supply') {
          setSupplyPriority(state, target.locationId, target.itemId, 'ok', nowClick);
        } else if (target.kind === 'reminder') {
          toggleFloorReminderDone(state, target.locationId, target.reminderId, nowClick);
        } else if (target.kind === 'milk') {
          fillItemToTarget(state, target.locationId, target.itemId, nowClick);
        }
        await commit();
        close();
        showToast('Resolved ✓');
        rerender();
      });
    },
  });
}

function buildStopSubtitle(loc, summary, runStatus, now) {
  const parts = [];
  if (runStatus === 'done') parts.push('Done');
  else if (runStatus === 'in_progress') parts.push('In progress');
  if (loc.needsCart === 'yes') parts.push('Cart');
  if (summary.alertCount > 0) parts.push(`${summary.alertCount} ${summary.alertCount === 1 ? 'alert' : 'alerts'}`);
  else if (summary.waitCount > 0) parts.push(`${summary.waitCount} wait`);
  else if (summary.checkedCount > 0 && summary.totalCountable > 0) {
    parts.push(`${summary.checkedCount}/${summary.totalCountable} checked`);
  } else if (loc.lastCheckedAt) {
    parts.push(formatLocalDateTime(loc.lastCheckedAt, now));
  } else {
    parts.push('Ready to check');
  }
  return parts.join(' • ');
}

/**
 * Screen 1: Home ("Today's route" — soft forest aesthetic, NO map, NO Quick Log box)
 */
export function renderHomeScreen({
  state,
  now,
  activeRun = getDefaultRunId(now),
  setActiveRun = () => {},
  navigate,
}) {
  const alerts = computeAlerts(state, now);
  const categoryMap = buildCategoryMap(state.categories);
  const activeFloors = state.locations.filter((loc) => loc.active);
  const progress = getRouteProgressSummary(state, activeRun, now);
  const resumeFloor = getRecommendedResumeFloor(state, activeRun, now);
  const runMeta = getRunMeta(activeRun);
  const after3Pm = isAfterWorkdayReset(now);

  const eyebrowText = after3Pm
    ? `After 3 PM • Prep for ${formatWorkdayHeading(now)}`
    : formatTodayHeading(now);

  let heroTitle = runMeta.label;
  let ctaLabel = 'Start route';
  if (resumeFloor) {
    const resumeStatus = getFloorRunStatus(state, resumeFloor.id, activeRun, now);
    if (progress.totalActive > 0 && progress.doneCount >= progress.totalActive) {
      heroTitle = `${runMeta.shortLabel} complete`;
      ctaLabel = `Review ${formatLocationTitle(resumeFloor)}`;
    } else if (resumeStatus === 'in_progress') {
      heroTitle = formatLocationTitle(resumeFloor);
      ctaLabel = `Continue ${resumeFloor.name}`;
    } else if (progress.doneCount === 0 && progress.inProgressCount === 0) {
      heroTitle = runMeta.label;
      ctaLabel = 'Start route';
    } else {
      heroTitle = `Next: ${formatLocationTitle(resumeFloor)}`;
      ctaLabel = `Go to ${resumeFloor.name}`;
    }
  }

  const stopsRowsHtml = activeFloors.length
    ? activeFloors
        .map((loc, idx) => {
          const summary = getLocationStatusSummary(loc, state.items, categoryMap, alerts, now, activeRun);
          const runStatus = getFloorRunStatus(state, loc.id, activeRun, now);
          const stopNum = String(idx + 1).padStart(2, '0');
          const sub = buildStopSubtitle(loc, summary, runStatus, now);
          const dotColor = runStatus === 'done' && summary.color === 'gray' ? 'green' : summary.color;
          return `
            <button type="button" class="stop-row" data-open-floor="${escapeHtml(loc.id)}">
              <span class="stop-num-box ${runStatus === 'done' ? 'is-done' : ''}">${escapeHtml(stopNum)}</span>
              <span class="stop-row-body">
                <span class="stop-row-title">${escapeHtml(formatLocationTitle(loc))}</span>
                <span class="stop-row-sub">
                  <span class="status-dot dot-${dotColor}" aria-hidden="true"></span>
                  <span>${escapeHtml(sub)}</span>
                </span>
              </span>
              <span class="stop-chevron" aria-hidden="true">${ICONS.chevron}</span>
            </button>
          `;
        })
        .join('')
    : `<div class="empty-inline">No active floors yet. Turn on a floor in Settings.</div>`;

  return {
    title: 'Pantry Route',
    subtitle: '',
    html: `
      <div class="home-heading-block">
        <div class="eyebrow">${escapeHtml(eyebrowText)}</div>
        <h2 class="page-display-title">Today&rsquo;s route</h2>
      </div>

      ${renderRunSwitcherHtml(activeRun)}

      <section class="route-hero-card" data-testid="route-hero">
        <div class="route-hero-head">
          <span class="route-hero-icon" aria-hidden="true">${ICONS.building}</span>
          <div style="min-width:0;flex:1">
            <div class="route-hero-title">${escapeHtml(heroTitle)}</div>
            <div class="route-hero-sub">${activeFloors.length} stops &bull; ${progress.doneCount} of ${progress.totalActive} complete${alerts.totalCount ? ` &bull; ${alerts.totalCount} ${alerts.totalCount === 1 ? 'alert' : 'alerts'}` : ''}</div>
          </div>
        </div>
        ${
          resumeFloor
            ? `
              <button type="button" class="hero-cta-btn" id="btn-home-start-route" data-open-floor="${escapeHtml(resumeFloor.id)}">
                <span>${escapeHtml(ctaLabel)}</span>
                <span aria-hidden="true">→</span>
              </button>
            `
            : ''
        }
      </section>

      <section class="stops-section">
        <div class="stops-header">
          <span class="stops-title">Stops</span>
          <span class="stops-meta">${progress.doneCount} of ${progress.totalActive} complete</span>
        </div>
        <div class="stops-card">${stopsRowsHtml}</div>
      </section>
    `,
    bind(root) {
      root.querySelectorAll('[data-select-run]').forEach((btn) => {
        btn.addEventListener('click', () => setActiveRun(btn.dataset.selectRun));
      });
      root.querySelectorAll('[data-open-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.openFloor}`));
      });
    },
  };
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
          const stopNum = String(idx + 1).padStart(2, '0');

          const alertPill =
            summary.alertCount > 0
              ? `<span class="pill ${summary.color === 'red' ? 'pill-now' : summary.color === 'plum' ? 'pill-plum' : 'pill-next'}">${summary.alertCount} ${summary.alertCount === 1 ? 'alert' : 'alerts'}</span>`
              : '';
          const waitPill =
            summary.waitCount > 0
              ? `<span class="pill pill-wait">${summary.waitCount} wait</span>`
              : '';
          const fruitPill =
            loc.hasFruitCheck && !isFruitCheckDone(state.cleaning[loc.id], now)
              ? `<span class="pill pill-low">Fruit due</span>`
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

          return `
            <button type="button" class="stop-row status-row-${summary.color}" data-open-floor="${escapeHtml(loc.id)}">
              <span class="stop-num-box ${runStatus === 'done' ? 'is-done' : ''}">${escapeHtml(stopNum)}</span>
              <span class="stop-row-body">
                <span class="stop-row-title">
                  <span class="status-dot dot-${summary.color}" aria-hidden="true"></span>
                  <span>${escapeHtml(formatLocationTitle(loc))}</span>
                </span>
                ${subBits.length ? `<span class="stop-row-sub">${escapeHtml(subBits.join(' • '))}</span>` : ''}
                ${
                  donePill || alertPill || waitPill || fruitPill || cartPill
                    ? `<span class="pill-row" style="margin-top:4px">${donePill}${alertPill}${waitPill}${fruitPill}${cartPill}</span>`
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
    subtitle: `${progress.doneCount} of ${activeFloors.length} done • ${runMeta.shortLabel}`,
    html: `
      ${after3BannerHtml}
      ${renderRunSwitcherHtml(activeRun)}
      ${
        resumeFloor
          ? `
            <button type="button" class="hero-cta-btn" id="btn-continue-route" data-open-floor="${escapeHtml(resumeFloor.id)}">
              <span>${
                progress.doneCount >= progress.totalActive && progress.totalActive > 0
                  ? `Run complete — Open ${escapeHtml(resumeFloor.name)}`
                  : `Continue ${escapeHtml(runMeta.shortLabel)} Walk • ${escapeHtml(resumeFloor.name)}`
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
      root.querySelectorAll('[data-select-run]').forEach((btn) => {
        btn.addEventListener('click', () => setActiveRun(btn.dataset.selectRun));
      });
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

  const pinnedNoteHtml = floor.notes?.trim()
    ? `
      <div class="banner banner-info" style="padding:11px 14px">
        <div class="small">${escapeHtml(floor.notes)}</div>
      </div>
    `
    : '';

  const cleaningEntry = state.cleaning[floor.id];
  const fruitDone = isFruitCheckDone(cleaningEntry, now);
  const fruitCheckBannerHtml = floor.hasFruitCheck
    ? `
      <button type="button" class="fruit-row${fruitDone ? ' is-checked' : ''}" data-fruit-check="${escapeHtml(floor.id)}">
        <span class="check-box" aria-hidden="true">${fruitDone ? '✓' : ''}</span>
        <span style="min-width:0;flex:1;text-align:left">
          <span style="display:block;font-weight:600;font-size:0.95rem">Weekly fruit check</span>
          <span class="small muted">Last checked: ${escapeHtml(cleaningEntry?.lastFruitAt ? formatLocalDateTime(cleaningEntry.lastFruitAt, now) : 'Never')}</span>
        </span>
        <span class="pill ${fruitDone ? 'pill-green' : 'pill-low'}">${fruitDone ? 'Done' : 'This week'}</span>
      </button>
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
    </div>
  `;

  // 1) Milk Picture Grid + Check all
  const milkInfos = enabledAll.filter((x) => {
    if (!x.item.tracksExpiration) return false;
    if (activeFilter === 'needs') return x.needsAttention;
    return true;
  });
  const uncountedMilkIds = milkInfos
    .filter((x) => !x.entry.alwaysBring && x.entry.activeCount === null)
    .map((x) => x.item.id);

  const milkGridSectionHtml =
    milkInfos.length > 0
      ? `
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

  // 2) Floor Reminders & Needed + Check all
  const sortedReminders = getSortedFloorReminders(floor).filter((rem) => {
    if (activeFilter === 'needs') return !rem.done;
    return true;
  });

  const remindersSectionHtml = `
    <section class="card card-stack" data-testid="floor-reminders">
      <div class="section-header-row">
        <h3 class="section-heading" style="margin:0">Reminders &amp; Needed (${openReminders.length})</h3>
        <div style="display:flex;align-items:center;gap:6px">
          ${
            openReminders.length > 0
              ? `<button type="button" class="check-all-btn" id="btn-check-all-reminders">Check all ✓</button>`
              : ''
          }
          <button type="button" class="date-add-btn" id="btn-add-reminder">+ Add</button>
        </div>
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
                      <span class="reminder-text" style="font-weight:600;font-size:0.95rem">${escapeHtml(rem.text)}</span>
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
  `;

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
  const deferredEspressoSections = [];
  const flaggedEspressoInfos = [];
  let espressoTotalCount = 0;
  let espressoCheckedCount = 0;
  const espressoUncheckedIds = [];

  for (const cat of state.categories) {
    const catItemsRaw = state.items.filter((item) => {
      if (item.tracksExpiration) return false;
      const info = enabledById.get(item.id);
      return Boolean(info && item.categoryId === cat.id);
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
        else if (info.cStatus === null) espressoUncheckedIds.push(item.id);
        if (info.cStatus === 'now' || info.cStatus === 'next' || info.cStatus === 'wait') {
          flaggedEspressoInfos.push(info);
        }
      }
      deferredEspressoSections.push({ cat, items: sortedSpecial });
      continue;
    }

    const visibleCatItems = catItemsRaw.filter((item) => {
      const info = enabledById.get(item.id);
      if (activeFilter === 'needs') return info.needsAttention;
      return true;
    });
    if (visibleCatItems.length === 0) continue;

    const sortedItems = getSortedChecklistItems(floor, visibleCatItems, now);
    const uncheckedIds = sortedItems
      .filter((item) => enabledById.get(item.id)?.cStatus === null)
      .map((item) => item.id);

    const isSnackCat =
      cat.id === 'cat-snacks' ||
      (sortedItems.length > 0 && sortedItems.some((it) => Boolean(getSnackPhotoKey(it))));

    if (isSnackCat) {
      regularSections.push(`
        <section class="card-stack" data-testid="snacks-grid-section">
          <div class="section-header-row">
            <h3 class="section-heading" style="margin:0">${escapeHtml(cat.name)} (${sortedItems.length})</h3>
            ${
              uncheckedIds.length > 0
                ? `<button type="button" class="check-all-btn" data-check-all-items="${escapeHtml(uncheckedIds.join(','))}" data-check-all-label="${escapeHtml(cat.name)}">Check all ✓</button>`
                : `<span class="small muted">Checked</span>`
            }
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

  let categoriesHtml = regularSections.join('') + flaggedEspressoHtml + specialEspressoCardHtml;
  if (!milkGridSectionHtml && !categoriesHtml) {
    categoriesHtml =
      activeFilter === 'needs'
        ? `<div class="banner banner-green"><div class="banner-title">Everything checked!</div><div class="small">All items for this run on this floor are handled.</div></div>`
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
    subtitle: `${stopLabel} • ${summary.checkedCount}/${summary.totalCountable} checked${cartSubtitle}${statusSubtitle}`,
    backTo: 'floors',
    headerActionHtml: `<button type="button" class="btn btn-secondary btn-compact" id="btn-floor-tools" aria-label="Floor options">•••</button>`,
    html: `
      ${after3BannerHtml}
      ${pinnedNoteHtml}
      ${filterBarHtml}
      ${fruitCheckBannerHtml}

      ${milkGridSectionHtml}
      ${remindersSectionHtml}
      ${categoriesHtml}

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

      root.querySelector('#btn-add-reminder')?.addEventListener('click', () => {
        openAddReminderModal({ state, floor, commit, rerender });
      });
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
 * Exact hierarchy: Expired -> Needed now -> Out of milk (plum) -> Expiring soon (incl. weekend)
 * -> Needed next run -> Low milk -> Can wait. Every actionable row has Priority control.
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
          <div class="small">All checked items, milk dates, and reminders look clear.</div>
        </div>
      `,
      bind() {},
    };
  }

  const priorityTargets = new Map();
  let targetCounter = 0;
  const regTarget = (target) => {
    const id = `t${++targetCounter}`;
    priorityTargets.set(id, target);
    return id;
  };

  const photoTargets = new Map();
  let photoCounter = 0;
  const regPhoto = (data) => {
    const id = `p${++photoCounter}`;
    photoTargets.set(id, data);
    return id;
  };

  const renderGroup = (title, items, variantClass, stripeClass, getRow) => {
    if (!items.length) return '';
    return `
      <section class="card-stack" data-alert-section="${escapeHtml(title)}">
        <h3 class="section-heading">${escapeHtml(title)} (${items.length})</h3>
        ${items
          .map((item) => {
            const row = getRow(item);
            return `
              <div class="alert-card-row">
                <button type="button" class="list-row-btn ${variantClass} ${stripeClass}" style="flex:1;min-width:0" data-jump-floor="${escapeHtml(row.locationId)}">
                  <div class="list-row-main">
                    <div class="list-row-title">${escapeHtml(row.title)}</div>
                    <div class="small">${escapeHtml(row.sub)}</div>
                  </div>
                </button>
                ${
                  row.photoTargetId
                    ? `<button type="button" class="btn btn-secondary btn-compact" data-view-alert-photo="${escapeHtml(row.photoTargetId)}">Photo</button>`
                    : ''
                }
                ${
                  row.priorityTargetId
                    ? `<button type="button" class="btn btn-secondary btn-compact alert-prio-btn" data-change-priority="${escapeHtml(row.priorityTargetId)}">Priority</button>`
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
      const tid = regTarget({
        kind: 'milk',
        locationId: a.location.id,
        itemId: a.item.id,
        milkStatus: a.milkStatus,
        currentPriority: a.priority,
        title: a.item.name,
      });
      return {
        locationId: a.location.id,
        title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
        sub: `${a.milkStatus === 'out' ? 'Out of milk (0)' : `Low milk (${formatAmount(a.entry.activeCount, 'count')})`} • ${fallbackLabel}`,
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
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: `Supply • ${fallbackLabel}`,
      priorityTargetId: tid,
    };
  };

  // 1. Expired (most critical — crimson)
  const expiredHtml = renderGroup(
    'Expired',
    alerts.expired,
    'banner-expired',
    'status-stripe-red',
    (a) => ({
      locationId: a.location.id,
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

  // 2. Needed Now (coral-red)
  const nowEntries = [...(alerts.checklistNow || []), ...(alerts.remindersNow || [])];
  const neededNowHtml = renderGroup(
    'Needed Now',
    nowEntries,
    'banner-now',
    'status-stripe-now',
    (a) => mapChecklistOrRemEntry(a, 'Needed now')
  );

  // 3. Out of Milk — DISTINCT muted plum color
  const outHtml = renderGroup(
    'Out of Milk',
    alerts.out,
    'banner-plum',
    'status-stripe-plum',
    (a) => ({
      locationId: a.location.id,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: `Active: 0 / Target ${formatAmount(a.entry.activeTarget, 'count')} ${a.item.unit || ''}`.trim(),
      priorityTargetId: regTarget({
        kind: 'milk',
        locationId: a.location.id,
        itemId: a.item.id,
        milkStatus: 'out',
        currentPriority: a.entry.milkAlertPriority,
        title: a.item.name,
      }),
    })
  );

  // 4. Expiring Soon (incl. weekend Sat/Sun milk on Fridays)
  const soonHtml = renderGroup(
    `Expiring Soon (${state.settings.expiringSoonDays}d + weekend)`,
    alerts.expiringSoon,
    'banner-next',
    'status-stripe-orange',
    (a) => ({
      locationId: a.location.id,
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

  // 5. Needed Next Run
  const nextEntries = [...(alerts.checklistNext || []), ...(alerts.remindersNext || [])];
  const neededNextHtml = renderGroup(
    'Needed Next Run',
    nextEntries,
    'banner-next',
    'status-stripe-orange',
    (a) => mapChecklistOrRemEntry(a, 'Needed next run')
  );

  // 6. Low Milk (ochre/honey)
  const lowHtml = renderGroup(
    'Low Milk',
    alerts.low,
    'banner-low',
    'status-stripe-low',
    (a) => ({
      locationId: a.location.id,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: `${formatAmount(a.entry.activeCount, 'count')} / Target ${formatAmount(a.entry.activeTarget, 'count')}`,
      priorityTargetId: regTarget({
        kind: 'milk',
        locationId: a.location.id,
        itemId: a.item.id,
        milkStatus: 'low',
        currentPriority: a.entry.milkAlertPriority,
        title: a.item.name,
      }),
    })
  );

  // 7. Can Wait (slate blue — auto-promotes to Needed next run after 1 day)
  const waitEntries = [...(alerts.checklistWait || []), ...(alerts.remindersWait || [])];
  const waitHtml = renderGroup(
    'Can Wait',
    waitEntries,
    'banner-info',
    'status-stripe-blue',
    (a) => mapChecklistOrRemEntry(a, 'Can wait (moves up after 1 day)')
  );

  const reserveHtml = renderGroup(
    'Reserve Low / Empty',
    alerts.reserveLow,
    'banner-next',
    'status-stripe-orange',
    (a) => ({
      locationId: a.location.id,
      title: `${formatLocationTitle(a.location)} — ${a.item.name}`,
      sub: `Floor reserve: ${formatAmount(a.entry.reserveCount, 'count')} / Target ${formatAmount(a.entry.reserveTarget, 'count')}`,
    })
  );

  const snoozedHtml = alerts.snoozed.length
    ? `
      <section class="card-stack">
        <h3 class="section-heading">Skipped Until Tomorrow (${alerts.snoozed.length})</h3>
        ${alerts.snoozed
          .map(
            (a) => `
              <div class="alert-card-row">
                <button type="button" class="list-row-btn status-stripe-gray" style="flex:1;min-width:0" data-jump-floor="${escapeHtml(a.location.id)}">
                  <div class="list-row-main">
                    <div class="list-row-title">${escapeHtml(formatLocationTitle(a.location))} — ${escapeHtml(a.item.name)}</div>
                    <div class="small muted">${escapeHtml(formatAmount(a.entry.activeCount, a.item.trackMode))} • Skipped until next day</div>
                  </div>
                </button>
                <button type="button" class="btn btn-secondary btn-compact" data-unsnooze-alert="${escapeHtml(a.location.id)}::${escapeHtml(a.item.id)}">Show</button>
              </div>
            `
          )
          .join('')}
      </section>
    `
    : '';

  const activeEmptyHtml =
    alerts.totalCount === 0
      ? `<div class="banner banner-green"><div class="banner-title">No urgent alerts</div><div class="small">Active milks, supplies, and reminders look clear.</div></div>`
      : '';

  return {
    title: 'Alerts',
    subtitle: `${alerts.totalCount} active${alerts.waitCount ? ` • ${alerts.waitCount} can wait` : ''}`,
    html: `${activeEmptyHtml}${expiredHtml}${neededNowHtml}${outHtml}${soonHtml}${neededNextHtml}${lowHtml}${waitHtml}${reserveHtml}${snoozedHtml}`,
    bind(root) {
      root.querySelectorAll('[data-jump-floor]').forEach((btn) => {
        btn.addEventListener('click', () => navigate(`floor:${btn.dataset.jumpFloor}`));
      });
      root.querySelectorAll('[data-change-priority]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = priorityTargets.get(btn.dataset.changePriority);
          if (target) openAlertPriorityModal({ state, target, commit, rerender });
        });
      });
      root.querySelectorAll('[data-view-alert-photo]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = photoTargets.get(btn.dataset.viewAlertPhoto);
          if (p) openPhotoPreviewModal(p.title, p.url, p.sub);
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
 * Screen 5: Bring List ("What to bring" -> "Packing checklist" card matching reference #2)
 * Default ON: Needed now + Needed next run. Optional 1-tap toggle pills for everything else.
 */
export function renderBringScreen({ state, now, navigate, commit, rerender }) {
  const bring = computeBringList(state, now, bringFilterState);

  const toggleChips = [
    { key: 'includeOut', label: 'Out of milk', count: bring.counts.out, tone: 'plum' },
    { key: 'includeLow', label: 'Low milk', count: bring.counts.low, tone: 'low' },
    { key: 'includeWait', label: 'Can wait', count: bring.counts.wait, tone: 'wait' },
    { key: 'includeAlways', label: 'Always bring', count: bring.counts.always, tone: 'gray' },
  ];
  if (bring.showFridayReserve) {
    toggleChips.push({
      key: 'includeReserve',
      label: 'Friday reserve',
      count: bring.counts.reserve,
      tone: 'next',
    });
  }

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
    if (row.isReserveRefill) return `<span class="pill pill-next">Reserve</span>`;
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
    if (row.isReserveRefill) {
      return `${floorName} • ${formatAmount(row.fromCart, mode)}${unit} reserve${cartTag}`;
    }
    if (row.fromReserve > 0 && row.fromCart > 0) {
      return `${floorName} • ${formatAmount(row.fromReserve, mode)} reserve + ${formatAmount(row.fromCart, mode)} cart`;
    }
    if (row.fromReserve > 0) {
      return `${floorName} • ${formatAmount(row.fromReserve, mode)} from reserve`;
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
                  data-deliver-line="${escapeHtml(row.location.id)}::${escapeHtml(row.item.id)}::${row.isReserveRefill ? '1' : '0'}::${row.fromReserve}::${row.isChecklistSupply ? '1' : '0'}::${row.isReminder ? '1' : '0'}"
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

  const fridayNoteHtml = !bring.showFridayReserve
    ? `<div class="small muted" style="padding:0 4px">Friday reserve refills appear on Fridays (or anytime in Settings).</div>`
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
      ${fridayNoteHtml}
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
