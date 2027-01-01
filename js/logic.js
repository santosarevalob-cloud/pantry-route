import {
  classifyExpiration,
  daysBetweenLocalDates,
  formatLocalDate,
  getFloorCleanTimerStatus,
  getLocalDateString,
  getMachineTaskTimerStatus,
  getWorkdayDateString,
  getWorkdayWeekKey,
  isDailyCleanDone,
  isFinishingCleanDone,
  isFruitCheckDone,
  isMachineTaskDone,
  isMorningCleanDone,
  isWeeklyCleanDone,
  parseLocalDateString,
  parseNaturalDateMatch,
  shouldShowFridayReserveRefill,
} from './dates.js';
import {
  BRING_TIMINGS,
  DEFAULT_LEVEL_LOW,
  DEFAULT_LEVEL_TARGET,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
  LEVEL_STEPS,
  ROUGH_LEVEL_STEPS,
  URGENCY_LEVELS,
  isChecklistSupplyItem,
  isMilkItem,
  isRoughSnackItem,
} from './seed-data.js';

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function formatLocationTitle(location) {
  const raw = String(location?.name || '').trim();
  if (!raw) return 'Unnamed';
  if (location?.kind === 'floor') {
    if (/^floor\b/i.test(raw)) return raw;
    return `Floor ${raw}`;
  }
  return raw;
}

export function buildCategoryMap(categories = []) {
  const map = new Map();
  for (const cat of categories) {
    map.set(cat.id, cat);
  }
  return map;
}

export function buildItemMap(items = []) {
  const map = new Map();
  for (const item of items) {
    map.set(item.id, item);
  }
  return map;
}

export function buildMachineTypeMap(machineTypes = []) {
  const map = new Map();
  for (const mt of machineTypes) {
    map.set(mt.id, mt);
  }
  return map;
}

/**
 * Formats a count or fraction clearly for display (e.g. 0.5 -> "1/2", 1.5 -> "1.5").
 */
export function formatLevelLabel(value) {
  if (value === null || value === undefined) return 'Not counted';
  const num = Number(value);
  const exact = LEVEL_STEPS.find((s) => Math.abs(s.value - num) < 0.001);
  if (exact) return exact.label;
  return `${Math.round(num * 100)}%`;
}

export function formatAmount(value, trackMode = 'count') {
  if (value === null || value === undefined) return '—';
  const num = Number(value);
  if (!Number.isFinite(num)) return '—';

  if (trackMode === 'rough') {
    const numRounded = Math.round(num * 4) / 4;
    const match = ROUGH_LEVEL_STEPS.find((s) => Math.abs(s.value - numRounded) < 0.02);
    if (match) return match.label;
    return num <= 0 ? 'Out' : num <= 0.25 ? 'Almost out' : num < 1 ? 'Half' : 'Full';
  }

  if (trackMode === 'level') {
    const whole = Math.floor(num + 1e-6);
    const frac = num - whole;
    let fracStr = '';
    if (Math.abs(frac - 0.25) < 0.02) fracStr = '1/4';
    else if (Math.abs(frac - 0.5) < 0.02) fracStr = '1/2';
    else if (Math.abs(frac - 0.75) < 0.02) fracStr = '3/4';
    else if (frac > 0.02) fracStr = frac.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');

    if (whole > 0 && fracStr) return `${whole} ${fracStr}`;
    if (fracStr) return fracStr;
    return String(whole);
  }

  return Number.isInteger(num) ? String(num) : String(Math.round(num * 10) / 10);
}

/**
 * Checks whether an item is active on a floor/location.
 * Items that require a machine (pods, powders, espresso beans, ground coffee, CO2)
 * are automatically hidden when no machine on that floor uses them.
 */
export function isItemEnabledOnLocation(location, item, categoryMap) {
  if (!location || !item) return false;
  if (Array.isArray(location.disabledItemIds) && location.disabledItemIds.includes(item.id)) {
    return false;
  }
  if (Array.isArray(location.enabledItemIds) && location.enabledItemIds.includes(item.id)) {
    return true;
  }

  const category =
    categoryMap instanceof Map ? categoryMap.get(item.categoryId) : categoryMap?.[item.categoryId];

  const needsMachine = Boolean(item.requiresMachine || category?.requiresMachine || category?.requiresEspresso);
  if (needsMachine) {
    const machines = Array.isArray(location.machines) ? location.machines : [];
    const usedByAnyMachine = machines.some(
      (m) => Array.isArray(m.usedItemIds) && m.usedItemIds.includes(item.id)
    );
    if (!usedByAnyMachine) return false;
  }

  return true;
}

function normalizeNumericAmount(rawVal, { allowFraction = false, isLevel = false } = {}) {
  if (rawVal === null || rawVal === undefined || rawVal === '') return null;
  const parsed = Number(rawVal);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  if (isLevel) {
    // Snap safely to nearest quarter or clamp 0..1
    const clamped = Math.min(1, Math.max(0, parsed));
    return Math.round(clamped * 4) / 4;
  }
  if (allowFraction) {
    return Math.round(parsed * 2) / 2;
  }
  return Math.floor(parsed);
}

/**
 * Returns normalized Active, Reserve, and Always Bring settings for one floor item.
 * Note: activeCount and reserveCount start as null ("not counted yet"), never 0.
 */
export function getLocationItemEntry(location, item) {
  const raw = location?.inventory?.[item.id] || {};
  const isLevel = item?.trackMode === 'level' || item?.trackMode === 'rough';
  const allowHalf = Boolean(item?.allowHalfSteps) && !isLevel;

  const activeCount = normalizeNumericAmount(
    raw.activeCount !== undefined ? raw.activeCount : raw.count,
    { allowFraction: allowHalf, isLevel }
  );

  const fallbackTarget = isLevel
    ? DEFAULT_LEVEL_TARGET
    : Number.isFinite(Number(item?.defaultTarget))
    ? Math.max(0, Number(item.defaultTarget))
    : DEFAULT_TARGET_COUNT;

  const fallbackLow = isLevel
    ? DEFAULT_LEVEL_LOW
    : Number.isFinite(Number(item?.defaultLowAt))
    ? Math.max(0, Number(item.defaultLowAt))
    : DEFAULT_LOW_LEVEL;

  const rawTarget = raw.activeTarget !== undefined ? raw.activeTarget : raw.target;
  const activeTarget =
    rawTarget !== undefined && rawTarget !== null && Number.isFinite(Number(rawTarget))
      ? Math.max(0, Number(rawTarget))
      : fallbackTarget;

  const rawLow = raw.activeLowAt !== undefined ? raw.activeLowAt : raw.lowAt;
  const activeLowAt =
    rawLow !== undefined && rawLow !== null && Number.isFinite(Number(rawLow))
      ? Math.max(0, Number(rawLow))
      : fallbackLow;

  const reserveCount = normalizeNumericAmount(raw.reserveCount, {
    allowFraction: allowHalf,
    isLevel,
  });

  const reserveEnabled = Boolean(raw.reserveEnabled) || reserveCount !== null;

  const reserveTarget =
    raw.reserveTarget !== undefined && raw.reserveTarget !== null && Number.isFinite(Number(raw.reserveTarget))
      ? Math.max(0, Number(raw.reserveTarget))
      : fallbackTarget;

  const reserveLowAt =
    raw.reserveLowAt !== undefined && raw.reserveLowAt !== null && Number.isFinite(Number(raw.reserveLowAt))
      ? Math.max(0, Number(raw.reserveLowAt))
      : fallbackLow;

  const alwaysBring = Boolean(raw.alwaysBring);
  const alwaysBringQty =
    Number.isFinite(Number(raw.alwaysBringQty)) && Number(raw.alwaysBringQty) > 0
      ? Number(raw.alwaysBringQty)
      : 1;
  const alertSnoozedWorkday =
    typeof raw.alertSnoozedWorkday === 'string' && raw.alertSnoozedWorkday
      ? raw.alertSnoozedWorkday
      : null;
  const checkStatus =
    raw.checkStatus === 'now' ||
    raw.checkStatus === 'next' ||
    raw.checkStatus === 'wait' ||
    raw.checkStatus === 'ok'
      ? raw.checkStatus
      : null;
  const checkedWorkday =
    typeof raw.checkedWorkday === 'string' && raw.checkedWorkday ? raw.checkedWorkday : null;
  const checkedWeekKey =
    typeof raw.checkedWeekKey === 'string' && raw.checkedWeekKey ? raw.checkedWeekKey : null;
  const flaggedWorkday =
    typeof raw.flaggedWorkday === 'string' && raw.flaggedWorkday ? raw.flaggedWorkday : null;
  const milkAlertPriority =
    raw.milkAlertPriority === 'now' ||
    raw.milkAlertPriority === 'next' ||
    raw.milkAlertPriority === 'wait'
      ? raw.milkAlertPriority
      : null;

  return {
    activeCount,
    activeTarget,
    activeLowAt,
    reserveEnabled,
    reserveCount,
    reserveTarget,
    reserveLowAt,
    alwaysBring,
    alwaysBringQty,
    alertSnoozedWorkday,
    checkStatus,
    checkedWorkday,
    checkedWeekKey,
    flaggedWorkday,
    milkAlertPriority,
  };
}

/**
 * Shared urgency hierarchy:
 * 1 = Expired (most critical, crimson)
 * 2 = Needed now (coral-red)
 * 3 = Expiring soon / weekend milk (amber)
 * 4 = Needed next run (amber)
 * 5 = Out of milk (distinct plum)
 * 6 = Low milk (ochre/honey)
 * 7 = Can wait (slate blue)
 * 8 = Unchecked / Not counted yet (gray)
 * 9 = Checked / Fine / Always bring (green)
 */
export function getUrgencyRank(status) {
  if (status === 'expired') return 1;
  if (status === 'now') return 2;
  if (status === 'expiring_soon') return 3;
  if (status === 'next') return 4;
  if (status === 'out') return 5;
  if (status === 'low') return 6;
  if (status === 'wait') return 7;
  if (status === 'uncounted' || status === null || status === undefined) return 8;
  return 9;
}

export function getUrgencyMeta(priority) {
  const match = URGENCY_LEVELS.find((u) => u.id === priority);
  return match || { id: 'ok', label: 'Good', shortLabel: 'Done', rank: 5, tone: 'green' };
}

export const ESPRESSO_POWDER_CATEGORY_IDS = new Set([
  'cat-powders',
  'cat-espresso',
  'cat-ground-coffee',
]);

export function isEspressoOrPowderItem(item) {
  return Boolean(item && ESPRESSO_POWDER_CATEGORY_IDS.has(item.categoryId));
}

export function getFloorEspressoPowderSchedule(location) {
  if (
    location?.espressoPowderSchedule === 'last_run' ||
    location?.espressoPowderSchedule === 'weekly' ||
    location?.espressoPowderSchedule === 'daily'
  ) {
    return location.espressoPowderSchedule;
  }
  if (location?.id === 'loc-13' || location?.id === 'loc-14') return 'last_run';
  if (location?.id === 'loc-16' || location?.id === 'loc-17' || location?.id === 'loc-19') {
    return 'weekly';
  }
  return 'daily';
}

export function getSupplyEffectiveSchedule(location, item) {
  if (!isChecklistSupplyItem(item) || !isEspressoOrPowderItem(item)) return 'daily';
  return getFloorEspressoPowderSchedule(location);
}

/**
 * Effective checklist status for non-milk supplies (`!item.tracksExpiration`).
 * 'ok' checkmarks reset daily at 3:00 PM (or Sunday 3:00 PM when weekly);
 * 'now'/'next'/'wait' flags stay active until resolved.
 */
export function getSupplyChecklistStatus(
  entry,
  item,
  now = new Date(),
  { isWeeklySupply = false, location = null } = {}
) {
  if (!entry) return null;
  const workdayStr = getWorkdayDateString(now);
  const weekKey = getWorkdayWeekKey(now);
  const weekly = Boolean(
    isWeeklySupply || (location && getSupplyEffectiveSchedule(location, item) === 'weekly')
  );

  if (entry.checkStatus === 'now' || entry.checkStatus === 'next' || entry.checkStatus === 'wait') {
    return entry.checkStatus;
  }
  if (entry.checkStatus === 'ok') {
    if (weekly) {
      return entry.checkedWeekKey === weekKey ? 'ok' : null;
    }
    return entry.checkedWorkday === workdayStr ? 'ok' : null;
  }
  if (entry.alwaysBring) {
    return 'always_bring';
  }
  return null;
}

export function getSortedChecklistItems(location, items, now = new Date()) {
  return (items || [])
    .map((item, idx) => ({
      item,
      idx,
      rank: getUrgencyRank(
        getSupplyChecklistStatus(getLocationItemEntry(location, item), item, now, { location })
      ),
    }))
    .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
    .map((x) => x.item);
}

export function getSortedFloorReminders(location) {
  const list = Array.isArray(location?.reminders) ? [...location.reminders] : [];
  return list.sort((a, b) => {
    if (Boolean(a.done) !== Boolean(b.done)) return a.done ? 1 : -1;
    const rankDiff = getUrgencyRank(a.priority) - getUrgencyRank(b.priority);
    if (rankDiff !== 0) return rankDiff;
    return String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
  });
}

export function isItemAlertSnoozed(entry, now = new Date()) {
  if (!entry || !entry.alertSnoozedWorkday) return false;
  return entry.alertSnoozedWorkday === getWorkdayDateString(now);
}

/**
 * Classifies Active stock status for a single floor item.
 * @returns {'always_bring' | 'uncounted' | 'out' | 'low' | 'ok'}
 */
export function getItemStockStatus(entry, item) {
  if (entry.alwaysBring) return 'always_bring';
  if (entry.activeCount === null) return 'uncounted';
  if (entry.activeCount === 0) return 'out';
  const lowThreshold =
    item?.trackMode === 'level' || item?.trackMode === 'rough'
      ? Math.min(0.25, entry.activeLowAt)
      : entry.activeLowAt;
  if (entry.activeCount <= lowThreshold) return 'low';
  return 'ok';
}

/**
 * Classifies Reserve stock status for a single floor item.
 * @returns {'disabled' | 'uncounted' | 'empty' | 'low' | 'ok'}
 */
export function getReserveStockStatus(entry, item) {
  if (!entry.reserveEnabled) return 'disabled';
  if (entry.reserveCount === null) return 'uncounted';
  if (entry.reserveCount === 0) return 'empty';
  const lowThreshold = item?.trackMode === 'level' ? Math.min(0.25, entry.reserveLowAt) : entry.reserveLowAt;
  if (entry.reserveCount <= lowThreshold) return 'low';
  return 'ok';
}

/**
 * Building-wide "Fully Out of Stock" workflow (e.g. warehouse has no oat milk at all).
 */
export function isItemFullyOutOfStock(data, itemId) {
  return Array.isArray(data?.fullyOutOfStockItemIds) && data.fullyOutOfStockItemIds.includes(itemId);
}

export function setItemFullyOutOfStock(data, itemId, outOfStock = true) {
  if (!data || !itemId) return { changed: false, undoSnapshot: null };
  const prevList = Array.isArray(data.fullyOutOfStockItemIds) ? [...data.fullyOutOfStockItemIds] : [];
  const nextSet = new Set(prevList);
  const had = nextSet.has(itemId);
  if (outOfStock) {
    if (had) return { changed: false, undoSnapshot: null };
    nextSet.add(itemId);
  } else {
    if (!had) return { changed: false, undoSnapshot: null };
    nextSet.delete(itemId);
  }
  data.fullyOutOfStockItemIds = Array.from(nextSet);
  return {
    changed: true,
    undoSnapshot: { kind: 'fully_out', prevList },
  };
}

/**
 * Checks every active floor for a fully out-of-stock item and separates:
 * - missingFloors: OUT (0), Low, Needed now, Needed next run, Can wait
 * - uncountedFloors: not counted / not checked yet
 * - stockedFloors: currently fine / stocked / always bring
 */
export function getFullyOutOfStockSummary(data, itemId, now = new Date()) {
  const item = (data.items || []).find((it) => it.id === itemId);
  if (!item) return null;
  const categoryMap = buildCategoryMap(data.categories);
  const missingFloors = [];
  const uncountedFloors = [];
  const stockedFloors = [];

  for (const location of data.locations || []) {
    if (!location.active) continue;
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const entry = getLocationItemEntry(location, item);

    if (isChecklistSupplyItem(item)) {
      const cStatus = getSupplyChecklistStatus(entry, item, now, { location });
      if (cStatus === 'now' || cStatus === 'next' || cStatus === 'wait') {
        missingFloors.push({
          location,
          status: cStatus,
          reason: getUrgencyMeta(cStatus).shortLabel,
          rank: getUrgencyRank(cStatus),
          entry,
        });
      } else if (cStatus === 'ok' || cStatus === 'always_bring') {
        stockedFloors.push({ location, entry });
      } else {
        uncountedFloors.push({ location, entry });
      }
      continue;
    }

    const stockStatus = getItemStockStatus(entry, item);
    if (stockStatus === 'out') {
      missingFloors.push({
        location,
        status: 'out',
        reason: isRoughSnackItem(item) ? 'Out' : 'OUT (0)',
        rank: 1,
        entry,
      });
    } else if (stockStatus === 'low') {
      missingFloors.push({
        location,
        status: 'low',
        reason: isRoughSnackItem(item)
          ? 'Almost out'
          : `Low (${formatAmount(entry.activeCount, 'count')})`,
        rank: 2,
        entry,
      });
    } else if (stockStatus === 'ok' || stockStatus === 'always_bring') {
      stockedFloors.push({ location, entry });
    } else {
      uncountedFloors.push({ location, entry });
    }
  }

  missingFloors.sort((a, b) => a.rank - b.rank);

  return {
    item,
    missingFloors,
    uncountedFloors,
    stockedFloors,
    totalEnabledFloors: missingFloors.length + uncountedFloors.length + stockedFloors.length,
  };
}

/**
 * Computes all alerts dynamically from Active stock, expirations, and machine milk dates.
 * Reserve tracking has been removed. Items marked fully out of stock are collected
 * into `fullyOutOfStock` at the bottom (keeping any expired milk dates visible).
 */
export function computeAlerts(data, now = new Date()) {
  const categoryMap = buildCategoryMap(data.categories);
  const itemMap = buildItemMap(data.items);
  const expiringSoonDays = data.settings?.expiringSoonDays ?? 3;
  const fullyOutSet = new Set(Array.isArray(data.fullyOutOfStockItemIds) ? data.fullyOutOfStockItemIds : []);

  const expired = [];
  const expiringSoon = [];
  const out = [];
  const low = [];
  const checklistNow = [];
  const checklistNext = [];
  const checklistWait = [];
  const remindersNow = [];
  const remindersNext = [];
  const remindersWait = [];
  const snoozed = [];
  const reserveLow = [];
  const countsByLocation = {};
  const waitCountsByLocation = {};
  const reserveCountsByLocation = {};

  for (const location of data.locations || []) {
    if (!location.active) continue;

    let locationAlertCount = 0;
    let locationWaitCount = 0;

    for (const item of data.items || []) {
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
      if (fullyOutSet.has(item.id)) continue;
      const entry = getLocationItemEntry(location, item);

      if (isChecklistSupplyItem(item)) {
        const cStatus = getSupplyChecklistStatus(entry, item, now, { location });
        if (cStatus === 'now') {
          checklistNow.push({ type: 'checklist_now', priority: 'now', location, item, entry });
          locationAlertCount += 1;
        } else if (cStatus === 'next') {
          checklistNext.push({ type: 'checklist_next', priority: 'next', location, item, entry });
          locationAlertCount += 1;
        } else if (cStatus === 'wait') {
          checklistWait.push({ type: 'checklist_wait', priority: 'wait', location, item, entry });
          locationWaitCount += 1;
        }
        continue;
      }

      const status = getItemStockStatus(entry, item);
      const override = entry.milkAlertPriority;

      if (status === 'out') {
        if (override === 'now') {
          checklistNow.push({
            type: 'milk_priority',
            priority: 'now',
            milkStatus: 'out',
            location,
            item,
            entry,
          });
          locationAlertCount += 1;
        } else if (override === 'next') {
          checklistNext.push({
            type: 'milk_priority',
            priority: 'next',
            milkStatus: 'out',
            location,
            item,
            entry,
          });
          locationAlertCount += 1;
        } else if (override === 'wait') {
          checklistWait.push({
            type: 'milk_priority',
            priority: 'wait',
            milkStatus: 'out',
            location,
            item,
            entry,
          });
          locationWaitCount += 1;
        } else {
          out.push({ type: 'out', location, item, entry });
          locationAlertCount += 1;
        }
      } else if (status === 'low') {
        if (override === 'now') {
          checklistNow.push({
            type: 'milk_priority',
            priority: 'now',
            milkStatus: 'low',
            location,
            item,
            entry,
          });
          locationAlertCount += 1;
        } else if (override === 'next') {
          checklistNext.push({
            type: 'milk_priority',
            priority: 'next',
            milkStatus: 'low',
            location,
            item,
            entry,
          });
          locationAlertCount += 1;
        } else if (override === 'wait') {
          checklistWait.push({
            type: 'milk_priority',
            priority: 'wait',
            milkStatus: 'low',
            location,
            item,
            entry,
          });
          locationWaitCount += 1;
        } else if (isItemAlertSnoozed(entry, now)) {
          snoozed.push({ type: 'low_snoozed', location, item, entry });
        } else {
          low.push({ type: 'low', location, item, entry });
          locationAlertCount += 1;
        }
      }
    }

    for (const rem of location.reminders || []) {
      if (rem.done) continue;
      if (rem.priority === 'now') {
        remindersNow.push({ type: 'reminder_now', priority: 'now', location, reminder: rem });
        locationAlertCount += 1;
      } else if (rem.priority === 'next') {
        remindersNext.push({ type: 'reminder_next', priority: 'next', location, reminder: rem });
        locationAlertCount += 1;
      } else if (rem.priority === 'wait') {
        remindersWait.push({ type: 'reminder_wait', priority: 'wait', location, reminder: rem });
        locationWaitCount += 1;
      }
    }

    // Shelf / fridge expiration dates
    for (const exp of location.expirations || []) {
      const item = itemMap.get(exp.itemId);
      if (!item || !item.tracksExpiration) continue;
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;

      const classification = classifyExpiration(exp.date, expiringSoonDays, now);
      if (!classification) continue;

      if (classification.status === 'expired') {
        expired.push({
          type: 'expired',
          source: 'shelf',
          location,
          item,
          expiration: exp,
          ...classification,
        });
        locationAlertCount += 1;
      } else if (classification.status === 'expiring_soon') {
        expiringSoon.push({
          type: 'expiring_soon',
          source: 'shelf',
          location,
          item,
          expiration: exp,
          ...classification,
        });
        locationAlertCount += 1;
      }
    }

    // Machine internal milk expiration dates (optional field on machines)
    for (const machine of location.machines || []) {
      if (!machine.milkExpirationDate) continue;
      const classification = classifyExpiration(machine.milkExpirationDate, expiringSoonDays, now);
      if (!classification) continue;

      const labelItem = {
        id: `machine-milk-${machine.id}`,
        name: `${machine.name} milk`,
        unit: '',
      };
      const fakeExp = {
        id: machine.id,
        date: machine.milkExpirationDate,
        qty: null,
        fullness: machine.milkLevelPct !== null && machine.milkLevelPct !== undefined ? `${machine.milkLevelPct}%` : null,
      };

      if (classification.status === 'expired') {
        expired.push({
          type: 'expired',
          source: 'machine',
          machine,
          location,
          item: labelItem,
          expiration: fakeExp,
          ...classification,
        });
        locationAlertCount += 1;
      } else if (classification.status === 'expiring_soon') {
        expiringSoon.push({
          type: 'expiring_soon',
          source: 'machine',
          machine,
          location,
          item: labelItem,
          expiration: fakeExp,
          ...classification,
        });
        locationAlertCount += 1;
      }
    }

    countsByLocation[location.id] = locationAlertCount;
    waitCountsByLocation[location.id] = locationWaitCount;
    reserveCountsByLocation[location.id] = 0;
  }

  expired.sort((a, b) => a.daysLeft - b.daysLeft);
  expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);

  const fullyOutOfStock = [];
  for (const itemId of fullyOutSet) {
    const summary = getFullyOutOfStockSummary(data, itemId, now);
    if (summary) fullyOutOfStock.push(summary);
  }

  const totalCount =
    expired.length +
    expiringSoon.length +
    out.length +
    low.length +
    checklistNow.length +
    checklistNext.length +
    remindersNow.length +
    remindersNext.length;

  const waitCount = checklistWait.length + remindersWait.length;

  return {
    expired,
    expiringSoon,
    out,
    low,
    checklistNow,
    checklistNext,
    checklistWait,
    remindersNow,
    remindersNext,
    remindersWait,
    snoozed,
    reserveLow,
    fullyOutOfStock,
    countsByLocation,
    waitCountsByLocation,
    reserveCountsByLocation,
    totalCount,
    waitCount,
  };
}

/**
 * Computes checklist progress ("9 of 14 checked") and hierarchical color status for a floor.
 * Hierarchy: 'red' (expired/out/needed now) > 'orange' (expiring/low/next run) > 'blue' (can wait) > 'green' (fine) > 'gray' (not checked yet).
 */
export function isVisualCheckMinimalItem(item) {
  if (!item) return false;
  if (!isChecklistSupplyItem(item)) return false;
  if (item.podBrand === 'flavia' || item.podBrand === 'nespresso') return false;
  if (item.categoryId === 'cat-pods') return false;
  return true;
}

export function addNote(data, text, { locationId = null } = {}, now = new Date()) {
  const clean = String(text || '').trim();
  if (!clean) return null;
  if (!Array.isArray(data.notes)) data.notes = [];
  const note = {
    id: generateId('note'),
    text: clean,
    locationId: locationId || null,
    done: false,
    createdAt: now.toISOString(),
    updatedAt: null,
    doneAt: null,
  };
  data.notes.unshift(note);
  return note;
}

export function updateNoteText(data, noteId, nextText, now = new Date()) {
  const clean = String(nextText || '').trim();
  if (!clean) return false;
  const note = (data?.notes || []).find((n) => n.id === noteId);
  if (!note) return false;
  note.text = clean;
  note.updatedAt = now.toISOString();
  return true;
}

export function toggleNoteDone(data, noteId, now = new Date()) {
  const note = (data?.notes || []).find((n) => n.id === noteId);
  if (!note) return null;
  note.done = !note.done;
  note.doneAt = note.done ? now.toISOString() : null;
  note.updatedAt = now.toISOString();
  return note.done;
}

export function deleteNote(data, noteId) {
  if (!Array.isArray(data?.notes)) return false;
  const before = data.notes.length;
  data.notes = data.notes.filter((n) => n.id !== noteId);
  return data.notes.length < before;
}

export function getLocationStatusSummary(
  location,
  items,
  categoryMap,
  alerts,
  now = new Date(),
  activeRun = null,
  { minimalFloorView = false } = {}
) {
  let totalCountable = 0;
  let checkedCount = 0;

  for (const item of items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const entry = getLocationItemEntry(location, item);
    if (isChecklistSupplyItem(item)) {
      const sched = getSupplyEffectiveSchedule(location, item);
      const cStatus = getSupplyChecklistStatus(entry, item, now, { location });
      if (cStatus === 'always_bring') continue;
      if (minimalFloorView && isVisualCheckMinimalItem(item) && cStatus === null) continue;
      if (cStatus === null) {
        if (sched === 'last_run' && activeRun === 'morning') continue;
        if (sched === 'weekly') continue;
      }
      totalCountable += 1;
      if (cStatus !== null) checkedCount += 1;
      continue;
    }
    if (entry.alwaysBring) continue;
    totalCountable += 1;
    if (entry.activeCount !== null) checkedCount += 1;
  }

  const hasRed =
    alerts.expired.some((a) => a.location.id === location.id) ||
    (alerts.checklistNow || []).some((a) => a.location.id === location.id) ||
    (alerts.remindersNow || []).some((a) => a.location.id === location.id);

  const hasNextOrSoon =
    alerts.expiringSoon.some((a) => a.location.id === location.id) ||
    (alerts.checklistNext || []).some((a) => a.location.id === location.id) ||
    (alerts.remindersNext || []).some((a) => a.location.id === location.id);

  const hasPlum = alerts.out.some((a) => a.location.id === location.id);

  const hasOrange =
    hasNextOrSoon ||
    alerts.low.some((a) => a.location.id === location.id);

  const hasBlue =
    (alerts.checklistWait || []).some((a) => a.location.id === location.id) ||
    (alerts.remindersWait || []).some((a) => a.location.id === location.id);

  let color = 'gray';
  let statusText = 'Not checked yet';

  if (hasRed) {
    color = 'red';
    statusText = 'Needed now';
  } else if (hasNextOrSoon) {
    color = 'orange';
    statusText = 'Next run / Soon';
  } else if (hasPlum) {
    color = 'plum';
    statusText = 'Out of milk';
  } else if (hasOrange) {
    color = 'orange';
    statusText = 'Low milk';
  } else if (hasBlue) {
    color = 'blue';
    statusText = 'Can wait';
  } else if (checkedCount > 0) {
    color = 'green';
    statusText = 'Fine';
  }

  const alertCount = alerts.countsByLocation[location.id] || 0;
  const waitCount = alerts.waitCountsByLocation?.[location.id] || 0;
  const reserveAlertCount = alerts.reserveCountsByLocation[location.id] || 0;

  return {
    totalCountable,
    checkedCount,
    color,
    statusText,
    alertCount,
    waitCount,
    reserveAlertCount,
  };
}

export function makeBringKey(locationId, itemId, kind = 'active') {
  if (kind === 'reminder') return `${locationId}::rem::${itemId}`;
  return kind === 'reserve' ? `${locationId}::${itemId}::reserve` : `${locationId}::${itemId}`;
}

/**
 * Builds the Bring List.
 * By default shows ONLY primary items: Needed now + Needed next run (supplies, reminders,
 * and milk alerts explicitly set to Needed now / Needed next run).
 * Optional toggles pull in Out of milk, Low milk, Can wait, and Always bring.
 * Reserve tracking has been removed, and items marked Fully Out of Stock are held back cleanly.
 */
export function computeBringList(
  data,
  now = new Date(),
  {
    includeOut = false,
    includeLow = false,
    includeWait = false,
    includeAlways = false,
  } = {}
) {
  const categoryMap = buildCategoryMap(data.categories);
  const pickedUpMap = data.bringPickedUp || {};
  const activeLocations = (data.locations || []).filter((loc) => loc.active);
  const fullyOutSet = new Set(Array.isArray(data.fullyOutOfStockItemIds) ? data.fullyOutOfStockItemIds : []);
  const fullyOutSkippedItems = (data.items || [])
    .filter((it) => fullyOutSet.has(it.id))
    .map((it) => ({ id: it.id, name: it.name }));

  // Initialize timing group buckets (Morning & Finishing)
  const groupBuckets = new Map();
  for (const timing of BRING_TIMINGS) {
    groupBuckets.set(timing.id, {
      id: timing.id,
      label: timing.label,
      totalsByItem: new Map(),
      floorMap: new Map(),
    });
  }

  const canWaitLines = [];
  const allLines = [];
  const counts = {
    primary: 0,
    out: 0,
    low: 0,
    wait: 0,
    always: 0,
  };

  function addLineToGroup(groupId, location, item, line) {
    const safeGroupId = groupBuckets.has(groupId) ? groupId : 'finishing';
    const bucket = groupBuckets.get(safeGroupId);
    if (!bucket) return;

    const fullLine = { ...line, location, groupId: safeGroupId };
    allLines.push(fullLine);

    if (!bucket.floorMap.has(location.id)) {
      bucket.floorMap.set(location.id, {
        location,
        needsCart: location.needsCart === 'yes',
        items: [],
      });
    }
    bucket.floorMap.get(location.id).items.push(fullLine);

    if (item && line.fromCart > 0 && !line.isReminder) {
      if (!bucket.totalsByItem.has(item.id)) {
        bucket.totalsByItem.set(item.id, {
          item,
          totalFromCart: 0,
          keys: [],
          pickedUpCount: 0,
          topRank: getUrgencyRank(line.status),
        });
      }
      const agg = bucket.totalsByItem.get(item.id);
      agg.totalFromCart += line.fromCart;
      agg.keys.push(line.key);
      agg.topRank = Math.min(agg.topRank, getUrgencyRank(line.status));
      if (line.pickedUp) agg.pickedUpCount += 1;
    }
  }

  for (const location of activeLocations) {
    for (const item of data.items || []) {
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
      if (fullyOutSet.has(item.id)) continue;

      const entry = getLocationItemEntry(location, item);
      const rawTiming = item.bringTiming || 'finishing';
      const timingId =
        rawTiming === 'midday' || rawTiming === 'last_run' || rawTiming === 'friday_reserve'
          ? 'finishing'
          : rawTiming;

      if (isChecklistSupplyItem(item)) {
        const cStatus = getSupplyChecklistStatus(entry, item, now, { location });
        if (cStatus === 'now' || cStatus === 'next') {
          counts.primary += 1;
          const targetGroup = cStatus === 'now' ? 'morning' : timingId;
          const key = makeBringKey(location.id, item.id, 'active');
          const pickedUp = Boolean(pickedUpMap[key]);
          addLineToGroup(targetGroup, location, item, {
            item,
            key,
            pickedUp,
            status: cStatus,
            bucketTag: 'primary',
            isChecklistSupply: true,
            isAlwaysBring: false,
            isReserveRefill: false,
            priorityRank: getUrgencyRank(cStatus),
            fromReserve: 0,
            fromCart: 1,
            totalNeeded: 1,
          });
        } else if (cStatus === 'wait') {
          counts.wait += 1;
          canWaitLines.push({ location, item, status: 'wait' });
          if (includeWait) {
            const key = makeBringKey(location.id, item.id, 'active');
            const pickedUp = Boolean(pickedUpMap[key]);
            addLineToGroup(timingId, location, item, {
              item,
              key,
              pickedUp,
              status: 'wait',
              bucketTag: 'wait',
              isChecklistSupply: true,
              isAlwaysBring: false,
              isReserveRefill: false,
              priorityRank: getUrgencyRank('wait'),
              fromReserve: 0,
              fromCart: 1,
              totalNeeded: 1,
            });
          }
        } else if (cStatus === 'always_bring') {
          if (groupBuckets.has(timingId)) {
            counts.always += 1;
            if (includeAlways) {
              const key = makeBringKey(location.id, item.id, 'active');
              const pickedUp = Boolean(pickedUpMap[key]);
              addLineToGroup(timingId, location, item, {
                item,
                key,
                pickedUp,
                status: 'always_bring',
                bucketTag: 'always',
                isChecklistSupply: true,
                isAlwaysBring: true,
                isReserveRefill: false,
                priorityRank: 9,
                fromReserve: 0,
                fromCart: entry.alwaysBringQty,
                totalNeeded: entry.alwaysBringQty,
              });
            }
          }
        }
        continue;
      }

      // Milk items
      if (entry.alwaysBring) {
        if (groupBuckets.has(timingId)) {
          counts.always += 1;
          if (includeAlways) {
            const key = makeBringKey(location.id, item.id, 'active');
            const pickedUp = Boolean(pickedUpMap[key]);
            addLineToGroup(timingId, location, item, {
              item,
              key,
              pickedUp,
              status: 'always_bring',
              bucketTag: 'always',
              isAlwaysBring: true,
              isReserveRefill: false,
              priorityRank: 9,
              fromReserve: 0,
              fromCart: entry.alwaysBringQty,
              totalNeeded: entry.alwaysBringQty,
              activeCount: entry.activeCount,
              activeTarget: entry.activeTarget,
            });
          }
        }
      } else {
        const status = getItemStockStatus(entry, item);
        if (status === 'out' || status === 'low') {
          const override = entry.milkAlertPriority;
          const isSnoozedLow = status === 'low' && !override && isItemAlertSnoozed(entry, now);
          const needed = Math.max(0, entry.activeTarget - entry.activeCount);
          if (needed > 0 && !isSnoozedLow) {
            const effectiveStatus = override || status;
            let includeLine = false;
            let bucketTag = status;

            if (override === 'now' || override === 'next') {
              counts.primary += 1;
              bucketTag = 'primary';
              includeLine = true;
            } else if (override === 'wait') {
              counts.wait += 1;
              bucketTag = 'wait';
              canWaitLines.push({ location, item, status: 'wait' });
              includeLine = includeWait;
            } else if (status === 'out') {
              counts.out += 1;
              bucketTag = 'out';
              includeLine = includeOut;
            } else {
              counts.low += 1;
              bucketTag = 'low';
              includeLine = includeLow;
            }

            if (includeLine && groupBuckets.has(timingId)) {
              const key = makeBringKey(location.id, item.id, 'active');
              const pickedUp = Boolean(pickedUpMap[key]);
              addLineToGroup(override === 'now' ? 'morning' : timingId, location, item, {
                item,
                key,
                pickedUp,
                status: effectiveStatus,
                milkStatus: status,
                bucketTag,
                isAlwaysBring: false,
                isReserveRefill: false,
                priorityRank: getUrgencyRank(effectiveStatus),
                fromReserve: 0,
                fromCart: needed,
                totalNeeded: needed,
                activeCount: entry.activeCount,
                activeTarget: entry.activeTarget,
              });
            }
          }
        }
      }
    }

    // Incomplete Reminders follow strict urgency hierarchy
    for (const rem of location.reminders || []) {
      if (rem.done) continue;
      if (rem.priority === 'wait') {
        counts.wait += 1;
        canWaitLines.push({ location, reminder: rem, status: 'wait', isReminder: true });
        if (includeWait) {
          const key = makeBringKey(location.id, rem.id, 'reminder');
          const pickedUp = Boolean(pickedUpMap[key]);
          addLineToGroup('finishing', location, null, {
            item: { id: rem.id, name: rem.text, unit: 'reminder' },
            reminder: rem,
            isReminder: true,
            key,
            pickedUp,
            status: 'wait',
            bucketTag: 'wait',
            isAlwaysBring: false,
            isReserveRefill: false,
            priorityRank: getUrgencyRank('wait'),
            fromReserve: 0,
            fromCart: 1,
            totalNeeded: 1,
          });
        }
        continue;
      }
      counts.primary += 1;
      const groupId = rem.priority === 'now' ? 'morning' : 'finishing';
      const key = makeBringKey(location.id, rem.id, 'reminder');
      const pickedUp = Boolean(pickedUpMap[key]);
      addLineToGroup(groupId, location, null, {
        item: { id: rem.id, name: rem.text, unit: 'reminder' },
        reminder: rem,
        isReminder: true,
        key,
        pickedUp,
        status: rem.priority,
        bucketTag: 'primary',
        isAlwaysBring: false,
        isReserveRefill: false,
        priorityRank: getUrgencyRank(rem.priority),
        fromReserve: 0,
        fromCart: 1,
        totalNeeded: 1,
      });
    }
  }

  const groups = [];
  let totalLines = 0;
  let remainingLines = 0;
  let pickedUpLines = 0;

  for (const timing of BRING_TIMINGS) {
    const bucket = groupBuckets.get(timing.id);
    if (!bucket) continue;

    const totals = [];
    for (const item of data.items || []) {
      const agg = bucket.totalsByItem.get(item.id);
      if (agg) {
        totals.push({
          ...agg,
          allPickedUp: agg.keys.length > 0 && agg.pickedUpCount === agg.keys.length,
        });
      }
    }
    totals.sort((a, b) => (a.topRank !== b.topRank ? a.topRank - b.topRank : 0));

    const floors = [];
    for (const loc of activeLocations) {
      const row = bucket.floorMap.get(loc.id);
      if (row && row.items.length > 0) {
        row.items.sort((a, b) => (a.priorityRank || 9) - (b.priorityRank || 9));
        row.topRank = Math.min(...row.items.map((l) => l.priorityRank || 9));
        floors.push(row);
        for (const line of row.items) {
          totalLines += 1;
          if (line.pickedUp) pickedUpLines += 1;
          else remainingLines += 1;
        }
      }
    }
    floors.sort((a, b) => a.topRank - b.topRank);

    groups.push({
      id: bucket.id,
      label: bucket.label,
      totals,
      floors,
    });
  }

  const floorOrderMap = new Map(activeLocations.map((loc, idx) => [loc.id, idx]));
  allLines.sort((a, b) => {
    const rDiff = (a.priorityRank || 9) - (b.priorityRank || 9);
    if (rDiff !== 0) return rDiff;
    return (floorOrderMap.get(a.location.id) ?? 999) - (floorOrderMap.get(b.location.id) ?? 999);
  });

  return {
    groups,
    lines: allLines,
    counts,
    canWaitLines,
    fullyOutSkippedItems,
    showFridayReserve: false,
    totalLines,
    remainingLines,
    pickedUpLines,
  };
}

// =========================================================================
// Inventory, Expiration, and Cleaning Mutation Helpers
// =========================================================================

function ensureInventorySlot(location, item) {
  const entry = getLocationItemEntry(location, item);
  location.inventory[item.id] = {
    activeCount: entry.activeCount,
    activeTarget: entry.activeTarget,
    activeLowAt: entry.activeLowAt,
    reserveEnabled: entry.reserveEnabled,
    reserveCount: entry.reserveCount,
    reserveTarget: entry.reserveTarget,
    reserveLowAt: entry.reserveLowAt,
    alwaysBring: entry.alwaysBring,
    alwaysBringQty: entry.alwaysBringQty,
    alertSnoozedWorkday: entry.alertSnoozedWorkday,
    checkStatus: entry.checkStatus,
    checkedWorkday: entry.checkedWorkday,
    checkedWeekKey: entry.checkedWeekKey,
    flaggedWorkday: entry.flaggedWorkday,
    milkAlertPriority: entry.milkAlertPriority,
  };
  return location.inventory[item.id];
}

export function toggleSupplyChecked(data, locationId, itemId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const effective = getSupplyChecklistStatus(slot, item, now, { location });
  const workdayStr = getWorkdayDateString(now);
  const weekKey = getWorkdayWeekKey(now);

  if (effective === 'ok') {
    slot.checkStatus = null;
    slot.checkedWorkday = null;
    slot.checkedWeekKey = null;
  } else {
    slot.checkStatus = 'ok';
    slot.checkedWorkday = workdayStr;
    slot.checkedWeekKey = weekKey;
    slot.alertSnoozedWorkday = null;
  }

  location.lastCheckedAt = now.toISOString();
  return true;
}

export function setSupplyPriority(data, locationId, itemId, priority, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const valid = priority === 'now' || priority === 'next' || priority === 'wait' || priority === 'ok';
  const workdayStr = getWorkdayDateString(now);
  slot.checkStatus = valid ? priority : null;
  slot.checkedWorkday = priority === 'ok' ? workdayStr : null;
  slot.checkedWeekKey = priority === 'ok' ? getWorkdayWeekKey(now) : null;
  slot.flaggedWorkday =
    priority === 'now' || priority === 'next' || priority === 'wait' ? workdayStr : null;
  slot.alertSnoozedWorkday = null;
  location.lastCheckedAt = now.toISOString();
  return true;
}

export function setMilkAlertPriority(data, locationId, itemId, priority, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const valid = priority === 'now' || priority === 'next' || priority === 'wait';
  slot.milkAlertPriority = valid ? priority : null;
  slot.flaggedWorkday = valid ? getWorkdayDateString(now) : null;
  slot.alertSnoozedWorkday = null;
  location.lastCheckedAt = now.toISOString();
  return true;
}

/**
 * Checks off all unchecked/uncounted items in a group or category without overwriting
 * existing flags or Low/OUT milks. Returns an Undo snapshot.
 */
export function checkAllCategoryItems(
  data,
  locationId,
  categoryId,
  now = new Date(),
  { itemIds = null } = {}
) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return { updatedIds: [], undoSnapshot: null };

  const categoryMap = buildCategoryMap(data.categories);
  const workdayStr = getWorkdayDateString(now);
  const weekKey = getWorkdayWeekKey(now);
  const idFilter = Array.isArray(itemIds) ? new Set(itemIds) : null;
  const prevSlots = {};
  const prevLastCheckedAt = location.lastCheckedAt;
  const updatedIds = [];

  for (const item of data.items || []) {
    if (idFilter ? !idFilter.has(item.id) : item.categoryId !== categoryId) continue;
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const slot = ensureInventorySlot(location, item);
    if (slot.alwaysBring) continue;

    if (item.tracksExpiration) {
      if (slot.activeCount !== null) continue;
      prevSlots[item.id] = { ...slot };
      slot.activeCount = slot.activeTarget;
      slot.alertSnoozedWorkday = null;
      slot.milkAlertPriority = null;
      slot.flaggedWorkday = null;
      updatedIds.push(item.id);
    } else {
      const cStatus = getSupplyChecklistStatus(slot, item, now, { location });
      if (cStatus !== null) continue;
      prevSlots[item.id] = { ...slot };
      slot.checkStatus = 'ok';
      slot.checkedWorkday = workdayStr;
      slot.checkedWeekKey = weekKey;
      slot.flaggedWorkday = null;
      slot.alertSnoozedWorkday = null;
      updatedIds.push(item.id);
    }
  }

  if (updatedIds.length > 0) {
    location.lastCheckedAt = now.toISOString();
    return {
      updatedIds,
      undoSnapshot: {
        kind: 'multi_inventory',
        locationId: location.id,
        itemIds: updatedIds,
        prevSlots,
        prevLastCheckedAt,
      },
    };
  }
  return { updatedIds: [], undoSnapshot: null };
}

export function markAllRemindersDone(data, locationId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location || !Array.isArray(location.reminders)) {
    return { updatedIds: [], undoSnapshot: null };
  }
  const prevStates = [];
  const updatedIds = [];
  for (const rem of location.reminders) {
    if (rem.done) continue;
    prevStates.push({ id: rem.id, done: Boolean(rem.done), doneAt: rem.doneAt || null });
    rem.done = true;
    rem.doneAt = now.toISOString();
    updatedIds.push(rem.id);
  }
  if (!updatedIds.length) return { updatedIds: [], undoSnapshot: null };
  return {
    updatedIds,
    undoSnapshot: {
      kind: 'multi_reminders',
      locationId: location.id,
      prevStates,
    },
  };
}

/**
 * Auto-promotes any "Can wait" supply, milk override, or open reminder to
 * "Needed next run" once 1 workday has passed.
 */
export function promoteAgedCanWaitItems(data, now = new Date()) {
  const todayWorkday = getWorkdayDateString(now);
  let changed = false;

  for (const location of data.locations || []) {
    if (location.inventory && typeof location.inventory === 'object') {
      for (const slot of Object.values(location.inventory)) {
        if (!slot || typeof slot !== 'object') continue;
        if (slot.checkStatus === 'wait') {
          if (!slot.flaggedWorkday) {
            slot.flaggedWorkday = todayWorkday;
          } else {
            const elapsed = daysBetweenLocalDates(slot.flaggedWorkday, todayWorkday);
            if (elapsed !== null && elapsed >= 1) {
              slot.checkStatus = 'next';
              slot.flaggedWorkday = todayWorkday;
              changed = true;
            }
          }
        }
        if (slot.milkAlertPriority === 'wait') {
          if (!slot.flaggedWorkday) {
            slot.flaggedWorkday = todayWorkday;
          } else {
            const elapsed = daysBetweenLocalDates(slot.flaggedWorkday, todayWorkday);
            if (elapsed !== null && elapsed >= 1) {
              slot.milkAlertPriority = 'next';
              slot.flaggedWorkday = todayWorkday;
              changed = true;
            }
          }
        }
      }
    }

    for (const rem of location.reminders || []) {
      if (rem.done || rem.priority !== 'wait') continue;
      let anchor = rem.flaggedWorkday;
      if (!anchor && rem.createdAt) {
        const parsed = new Date(rem.createdAt);
        if (!Number.isNaN(parsed.getTime())) anchor = getWorkdayDateString(parsed);
      }
      if (!anchor) {
        rem.flaggedWorkday = todayWorkday;
        continue;
      }
      const elapsed = daysBetweenLocalDates(anchor, todayWorkday);
      if (elapsed !== null && elapsed >= 1) {
        rem.priority = 'next';
        rem.flaggedWorkday = todayWorkday;
        changed = true;
      }
    }
  }

  return changed;
}

export function checkAllWeeklyEspressoSupplies(data, locationId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return [];

  const categoryMap = buildCategoryMap(data.categories);
  const workdayStr = getWorkdayDateString(now);
  const weekKey = getWorkdayWeekKey(now);
  const updatedIds = [];

  for (const item of data.items || []) {
    if (!isChecklistSupplyItem(item) || !isEspressoOrPowderItem(item)) continue;
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const slot = ensureInventorySlot(location, item);
    const cStatus = getSupplyChecklistStatus(slot, item, now, { location });
    if (cStatus !== null) continue;
    slot.checkStatus = 'ok';
    slot.checkedWorkday = workdayStr;
    slot.checkedWeekKey = weekKey;
    slot.alertSnoozedWorkday = null;
    updatedIds.push(item.id);
  }

  if (updatedIds.length > 0) {
    location.lastCheckedAt = now.toISOString();
  }
  return updatedIds;
}

export function addFloorReminder(data, locationId, text, priority = 'next', now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const clean = String(text || '').trim();
  if (!location || !clean) return null;
  if (!Array.isArray(location.reminders)) location.reminders = [];
  const validPriority = priority === 'now' || priority === 'wait' ? priority : 'next';
  const entry = {
    id: generateId('rem'),
    text: clean,
    priority: validPriority,
    done: false,
    createdAt: now.toISOString(),
    doneAt: null,
    flaggedWorkday: getWorkdayDateString(now),
  };
  location.reminders.unshift(entry);
  return entry;
}

export function setFloorReminderPriority(data, locationId, reminderId, priority, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const rem = location?.reminders?.find((r) => r.id === reminderId);
  if (!rem) return false;
  rem.priority = priority === 'now' || priority === 'wait' ? priority : 'next';
  rem.flaggedWorkday = getWorkdayDateString(now);
  return true;
}

export function toggleFloorReminderDone(data, locationId, reminderId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const rem = location?.reminders?.find((r) => r.id === reminderId);
  if (!rem) return false;
  rem.done = !rem.done;
  rem.doneAt = rem.done ? now.toISOString() : null;
  return true;
}

export function deleteFloorReminder(data, locationId, reminderId) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location || !Array.isArray(location.reminders)) return false;
  const before = location.reminders.length;
  location.reminders = location.reminders.filter((r) => r.id !== reminderId);
  return location.reminders.length < before;
}

export function setLocationItemCount(data, locationId, itemId, newCount, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const isLevel = item.trackMode === 'level' || item.trackMode === 'rough';
  const allowHalf = Boolean(item.allowHalfSteps) && !isLevel;

  if (newCount === null || newCount === undefined || newCount === '') {
    slot.activeCount = null;
    slot.alertSnoozedWorkday = null;
    slot.milkAlertPriority = null;
    slot.flaggedWorkday = null;
  } else {
    const parsed = Number(newCount);
    if (!Number.isFinite(parsed) || parsed < 0) return false;
    const prevStatus = getItemStockStatus(slot, item);
    slot.activeCount = normalizeNumericAmount(parsed, { allowFraction: allowHalf, isLevel });
    const statusAfter = getItemStockStatus(slot, item);
    // Marking a milk OUT (0) clears its expiration dates since the old carton is empty/discarded
    if (statusAfter === 'out' && item.tracksExpiration && Array.isArray(location.expirations)) {
      location.expirations = location.expirations.filter((exp) => exp.itemId !== itemId);
    }
    // Clear snooze & priority override when status moves to OUT or Full/Fine
    if (statusAfter === 'ok' || (statusAfter === 'out' && prevStatus !== 'out')) {
      slot.alertSnoozedWorkday = null;
      slot.milkAlertPriority = null;
      slot.flaggedWorkday = null;
    } else if (statusAfter === 'out') {
      slot.alertSnoozedWorkday = null;
    }
  }

  location.lastCheckedAt = now.toISOString();
  return true;
}

export function snoozeLowAlertUntilNextDay(data, locationId, itemId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  slot.alertSnoozedWorkday = getWorkdayDateString(now);
  return true;
}

export function unsnoozeLowAlert(data, locationId, itemId) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  slot.alertSnoozedWorkday = null;
  return true;
}

export function stepLocationItemCount(data, locationId, itemId, direction, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const entry = getLocationItemEntry(location, item);
  const stepSize = item.allowHalfSteps ? 0.5 : 1;
  let nextCount;

  if (entry.activeCount === null) {
    nextCount = direction >= 0 ? stepSize : 0;
  } else {
    nextCount = Math.max(0, Math.round((entry.activeCount + direction * stepSize) * 10) / 10);
  }

  return setLocationItemCount(data, locationId, itemId, nextCount, now);
}

export function setLocationReserveCount(data, locationId, itemId, newCount, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const isLevel = item.trackMode === 'level' || item.trackMode === 'rough';
  const allowHalf = Boolean(item.allowHalfSteps) && !isLevel;

  slot.reserveEnabled = true;
  if (newCount === null || newCount === undefined || newCount === '') {
    slot.reserveCount = null;
  } else {
    const parsed = Number(newCount);
    if (!Number.isFinite(parsed) || parsed < 0) return false;
    slot.reserveCount = normalizeNumericAmount(parsed, { allowFraction: allowHalf, isLevel });
  }

  location.lastCheckedAt = now.toISOString();
  return true;
}

export function stepLocationReserveCount(data, locationId, itemId, direction, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const entry = getLocationItemEntry(location, item);
  const stepSize = item.allowHalfSteps ? 0.5 : 1;
  let nextCount;

  if (entry.reserveCount === null) {
    nextCount = direction >= 0 ? stepSize : 0;
  } else {
    nextCount = Math.max(0, Math.round((entry.reserveCount + direction * stepSize) * 10) / 10);
  }

  return setLocationReserveCount(data, locationId, itemId, nextCount, now);
}

export function fillItemToTarget(data, locationId, itemId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const entry = getLocationItemEntry(location, item);
  return setLocationItemCount(data, locationId, itemId, entry.activeTarget, now);
}

export function fillAllLocationItemsToTarget(data, locationId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return false;

  const categoryMap = buildCategoryMap(data.categories);
  let changed = false;

  const workdayStr = getWorkdayDateString(now);
  const weekKey = getWorkdayWeekKey(now);

  for (const item of data.items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const slot = ensureInventorySlot(location, item);
    if (isChecklistSupplyItem(item)) {
      if (slot.alwaysBring) continue;
      slot.checkStatus = 'ok';
      slot.checkedWorkday = workdayStr;
      slot.checkedWeekKey = weekKey;
      slot.alertSnoozedWorkday = null;
      changed = true;
      continue;
    }
    if (slot.alwaysBring) continue;
    slot.activeCount = slot.activeTarget;
    slot.alertSnoozedWorkday = null;
    changed = true;
  }

  if (changed) {
    location.lastCheckedAt = now.toISOString();
  }
  return changed;
}

export function markLocationChecked(data, locationId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return false;
  location.lastCheckedAt = now.toISOString();
  return true;
}

export function setLocationItemConfig(data, locationId, itemId, config) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  if (config.activeTarget !== undefined) slot.activeTarget = Math.max(0, Number(config.activeTarget) || 0);
  if (config.activeLowAt !== undefined) slot.activeLowAt = Math.max(0, Number(config.activeLowAt) || 0);
  if (config.reserveEnabled !== undefined) {
    slot.reserveEnabled = Boolean(config.reserveEnabled);
    if (!slot.reserveEnabled) slot.reserveCount = null;
  }
  if (config.reserveTarget !== undefined) slot.reserveTarget = Math.max(0, Number(config.reserveTarget) || 0);
  if (config.reserveLowAt !== undefined) slot.reserveLowAt = Math.max(0, Number(config.reserveLowAt) || 0);
  if (config.alwaysBring !== undefined) slot.alwaysBring = Boolean(config.alwaysBring);
  if (config.alwaysBringQty !== undefined) {
    slot.alwaysBringQty = Math.max(1, Number(config.alwaysBringQty) || 1);
  }
  return true;
}

export function addLocationExpiration(
  data,
  locationId,
  itemId,
  dateStr,
  qty = null,
  fullness = null,
  now = new Date(),
  photoDataUrl = null
) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return null;
  if (!parseLocalDateString(dateStr)) return null;

  let cleanQty = null;
  if (qty !== null && qty !== undefined && qty !== '') {
    const parsed = Math.floor(Number(qty));
    if (Number.isFinite(parsed) && parsed > 0) cleanQty = parsed;
  }

  const cleanFullness =
    typeof fullness === 'string' && fullness.trim() ? fullness.trim() : null;

  const cleanPhoto =
    typeof photoDataUrl === 'string' && photoDataUrl.startsWith('data:image/')
      ? photoDataUrl
      : null;

  const entry = {
    id: generateId('exp'),
    itemId,
    date: dateStr.trim(),
    qty: cleanQty,
    fullness: cleanFullness,
    photoDataUrl: cleanPhoto,
    createdAt: now.toISOString(),
  };

  location.expirations.push(entry);
  location.expirations.sort((a, b) => a.date.localeCompare(b.date));
  return entry;
}

/**
 * Adds a NEW fresh milk carton alongside any existing low/older carton in the fridge.
 * Keeps ALL existing expiration dates intact so people finish the older carton first,
 * increases Active count by `+qty`, clears snooze/priority overrides, and returns a full Undo snapshot.
 */
export function addNewMilkCarton(data, locationId, itemId, newDateStr, qty = 1, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return null;
  if (!parseLocalDateString(newDateStr)) return null;

  const safeQty = Number.isFinite(Number(qty)) && Number(qty) > 0 ? Number(qty) : 1;
  const prevSlot = { ...ensureInventorySlot(location, item) };
  const prevLastCheckedAt = location.lastCheckedAt;
  const slot = ensureInventorySlot(location, item);

  const curCount = slot.activeCount !== null && slot.activeCount > 0 ? slot.activeCount : 0;
  slot.activeCount = Math.round((curCount + safeQty) * 2) / 2;
  slot.alertSnoozedWorkday = null;
  slot.milkAlertPriority = null;
  slot.flaggedWorkday = null;
  location.lastCheckedAt = now.toISOString();

  const added = addLocationExpiration(data, locationId, itemId, newDateStr, safeQty, 'Full', now);
  if (!added) {
    location.inventory[itemId] = prevSlot;
    location.lastCheckedAt = prevLastCheckedAt;
    return null;
  }

  return {
    entry: added,
    newCount: slot.activeCount,
    undoSnapshot: {
      kind: 'inventory',
      locationId,
      itemId,
      prevSlot,
      prevLastCheckedAt,
      addedExpirationId: added.id,
      removedExpirations: [],
    },
  };
}

/**
 * Replaces a single milk carton cleanly: removes ONLY the targeted expiration entry
 * (by `expirationId`, or the soonest expiring entry if omitted), keeps sibling dates
 * for the same milk untouched, ensures Active count is at least target (Full), clears
 * snooze/priority overrides, saves the new expiration date, and returns a full Undo snapshot.
 */
export function replaceMilkExpiration(
  data,
  locationId,
  itemId,
  newDateStr,
  now = new Date(),
  { expirationId = null } = {}
) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return null;
  if (!parseLocalDateString(newDateStr)) return null;

  const prevSlot = { ...ensureInventorySlot(location, item) };
  const prevLastCheckedAt = location.lastCheckedAt;
  const matchingExps = (location.expirations || [])
    .filter((exp) => exp.itemId === itemId)
    .sort((a, b) => a.date.localeCompare(b.date));

  let targetExp = null;
  if (expirationId) {
    targetExp = matchingExps.find((exp) => exp.id === expirationId) || null;
  } else if (matchingExps.length > 0) {
    targetExp = matchingExps[0];
  }

  const removedExpirations = targetExp ? [{ ...targetExp }] : [];
  if (targetExp) {
    location.expirations = (location.expirations || []).filter((exp) => exp.id !== targetExp.id);
  }

  const slot = ensureInventorySlot(location, item);
  slot.activeCount = Math.max(slot.activeCount || 0, slot.activeTarget || 1, 1);
  slot.alertSnoozedWorkday = null;
  slot.milkAlertPriority = null;
  slot.flaggedWorkday = null;
  location.lastCheckedAt = now.toISOString();

  const added = addLocationExpiration(data, locationId, itemId, newDateStr, 1, 'Full', now);
  if (!added) return null;

  return {
    entry: added,
    removedCount: removedExpirations.length,
    undoSnapshot: {
      kind: 'inventory',
      locationId,
      itemId,
      prevSlot,
      prevLastCheckedAt,
      addedExpirationId: added.id,
      removedExpirations,
    },
  };
}

export function deleteLocationExpiration(data, locationId, expirationId) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return false;
  const before = location.expirations.length;
  location.expirations = location.expirations.filter((exp) => exp.id !== expirationId);
  return location.expirations.length < before;
}

export function toggleDailyClean(data, locationId, now = new Date()) {
  const workdayStr = getWorkdayDateString(now);
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  const entry = data.cleaning[locationId];

  if (isDailyCleanDone(entry, now)) {
    entry.lastDailyDate = entry.prevDailyDate || null;
    entry.lastDailyAt = entry.prevDailyAt || null;
    delete entry.prevDailyDate;
    delete entry.prevDailyAt;
    return false;
  }

  entry.prevDailyDate = entry.lastDailyDate || null;
  entry.prevDailyAt = entry.lastDailyAt || null;
  entry.lastDailyDate = workdayStr;
  entry.lastDailyAt = now.toISOString();
  return true;
}

export function toggleWeeklyClean(data, locationId, now = new Date()) {
  const weekKey = getWorkdayWeekKey(now);
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  const entry = data.cleaning[locationId];

  if (isWeeklyCleanDone(entry, now)) {
    entry.lastWeeklyWeekKey = entry.prevWeeklyWeekKey || null;
    entry.lastWeeklyAt = entry.prevWeeklyAt || null;
    delete entry.prevWeeklyWeekKey;
    delete entry.prevWeeklyAt;
    return false;
  }

  entry.prevWeeklyWeekKey = entry.lastWeeklyWeekKey || null;
  entry.prevWeeklyAt = entry.lastWeeklyAt || null;
  entry.lastWeeklyWeekKey = weekKey;
  entry.lastWeeklyAt = now.toISOString();
  return true;
}

/**
 * Clears daily cart checkmarks when crossing the 3:00 PM workday boundary,
 * keeping all counts, targets, and milk expiration dates intact.
 */
export function syncWorkdayRollover(data, now = new Date()) {
  const currentWorkdayStr = getWorkdayDateString(now);
  const promoted = promoteAgedCanWaitItems(data, now);
  if (data.lastWorkdayDate === currentWorkdayStr) return promoted;
  data.lastWorkdayDate = currentWorkdayStr;
  data.bringPickedUp = {};
  return true;
}

/**
 * Returns today's status ('not_started' | 'in_progress' | 'done') for a floor in a given run.
 * Resets automatically at 3:00 PM local time when the active workday shifts to tomorrow.
 */
export function getFloorRunStatus(data, locationId, runId = 'morning', now = new Date()) {
  const entry = data.floorRuns?.[locationId]?.[runId];
  if (!entry || entry.date !== getWorkdayDateString(now)) {
    return 'not_started';
  }
  return entry.status || 'not_started';
}

export function setFloorRunStatus(data, locationId, runId = 'morning', status = 'done', now = new Date()) {
  if (!data.floorRuns || typeof data.floorRuns !== 'object') data.floorRuns = {};
  if (!data.floorRuns[locationId]) data.floorRuns[locationId] = {};
  data.floorRuns[locationId][runId] = {
    date: getWorkdayDateString(now),
    status,
    updatedAt: now.toISOString(),
  };
  if (status === 'done') {
    const loc = data.locations.find((l) => l.id === locationId);
    if (loc) loc.lastCheckedAt = now.toISOString();
  }
}

export function touchFloorInProgress(data, locationId, runId = 'morning', now = new Date()) {
  const cur = getFloorRunStatus(data, locationId, runId, now);
  if (cur === 'not_started') {
    setFloorRunStatus(data, locationId, runId, 'in_progress', now);
  }
}

export function toggleMorningClean(data, locationId, now = new Date()) {
  const workdayStr = getWorkdayDateString(now);
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  const entry = data.cleaning[locationId];

  if (isMorningCleanDone(entry, now)) {
    entry.lastMorningDate = entry.prevMorningDate || null;
    entry.lastMorningAt = entry.prevMorningAt || null;
    delete entry.prevMorningDate;
    delete entry.prevMorningAt;
    return false;
  }

  entry.timerStartedAt = null;
  entry.prevMorningDate = entry.lastMorningDate || null;
  entry.prevMorningAt = entry.lastMorningAt || null;
  entry.lastMorningDate = workdayStr;
  entry.lastMorningAt = now.toISOString();
  return true;
}

export function toggleFinishingClean(data, locationId, now = new Date()) {
  const workdayStr = getWorkdayDateString(now);
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  const entry = data.cleaning[locationId];

  if (isFinishingCleanDone(entry, now)) {
    entry.lastFinishingDate = entry.prevFinishingDate || null;
    entry.lastFinishingAt = entry.prevFinishingAt || null;
    delete entry.prevFinishingDate;
    delete entry.prevFinishingAt;
    return false;
  }

  entry.timerStartedAt = null;
  entry.prevFinishingDate = entry.lastFinishingDate || null;
  entry.prevFinishingAt = entry.lastFinishingAt || null;
  entry.lastFinishingDate = workdayStr;
  entry.lastFinishingAt = now.toISOString();
  return true;
}

export function toggleFruitCheck(data, locationId, now = new Date()) {
  const weekKey = getWorkdayWeekKey(now);
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  const entry = data.cleaning[locationId];

  if (isFruitCheckDone(entry, now)) {
    entry.lastFruitWeekKey = entry.prevFruitWeekKey || null;
    entry.lastFruitAt = entry.prevFruitAt || null;
    delete entry.prevFruitWeekKey;
    delete entry.prevFruitAt;
    return false;
  }

  entry.prevFruitWeekKey = entry.lastFruitWeekKey || null;
  entry.prevFruitAt = entry.lastFruitAt || null;
  entry.lastFruitWeekKey = weekKey;
  entry.lastFruitAt = now.toISOString();
  return true;
}

export function startFloorCleanTimer(data, locationId, runId = 'morning', now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location || !location.cleanTimerMinutes) return null;
  if (!data.cleaning[locationId]) data.cleaning[locationId] = {};
  data.cleaning[locationId].timerStartedAt = now.toISOString();
  touchFloorInProgress(data, locationId, runId, now);
  return getFloorCleanTimerStatus(data.cleaning[locationId], location, now);
}

/**
 * Returns active generic floor cleaning timer (e.g. 30-min Floor 27 timer).
 */
export function getFloorRunningTimers(location, now = new Date(), data = null) {
  const timers = [];
  const floorEntry = data?.cleaning?.[location?.id];
  const floorTimer = getFloorCleanTimerStatus(floorEntry, location, now);
  if (floorTimer) {
    timers.push({
      kind: 'floor',
      name: `${location.cleanTimerMinutes || 30}-min Clean Timer`,
      ...floorTimer,
    });
    return timers;
  }
  for (const machine of location?.machines || []) {
    for (const task of machine.tasks || []) {
      const timer = getMachineTaskTimerStatus(task, now);
      if (timer) {
        timers.push({ kind: 'floor', name: `${task.minutes || 30}-min Clean Timer`, ...timer });
      }
    }
  }
  return timers;
}

/**
 * Returns the sequential previous (delta = -1) or next (delta = +1) active floor
 * in route order without wrapping around.
 */
export function getAdjacentActiveFloor(data, currentLocationId, delta = 1) {
  const active = (data.locations || []).filter((l) => l.active);
  const idx = active.findIndex((l) => l.id === currentLocationId);
  if (idx < 0) return null;
  const targetIdx = idx + delta;
  if (targetIdx < 0 || targetIdx >= active.length) return null;
  return active[targetIdx];
}

/**
 * Finds the next floor in route order after `currentLocationId`.
 * If at the end of the route, checks earlier floors still 'in_progress' or 'not_started'.
 */
export function getNextActiveFloor(data, currentLocationId, runId = 'morning', now = new Date()) {
  const active = (data.locations || []).filter((l) => l.active);
  const idx = active.findIndex((l) => l.id === currentLocationId);
  if (idx < 0 || active.length <= 1) return null;

  // First look forward in route order for the next floor not yet done
  for (let i = idx + 1; i < active.length; i++) {
    if (getFloorRunStatus(data, active[i].id, runId, now) !== 'done') {
      return active[i];
    }
  }
  // Then look back from the start of the route for any paused/unfinished floor (e.g. Floor 27 after 30m clean)
  for (let i = 0; i < idx; i++) {
    if (getFloorRunStatus(data, active[i].id, runId, now) !== 'done') {
      return active[i];
    }
  }
  // If everything is done, still offer the immediate next floor in route order
  return active[(idx + 1) % active.length];
}

/**
 * Picks the smartest floor to open when tapping "Start / Continue Route".
 * Prioritizes:
 * 1) Any 'in_progress' floor whose machine timer is ready
 * 2) First 'not_started' floor in route order
 * 3) First 'in_progress' floor in route order
 * 4) First active floor
 */
export function getRecommendedResumeFloor(data, runId = 'morning', now = new Date()) {
  const active = (data.locations || []).filter((l) => l.active);
  if (!active.length) return null;

  for (const loc of active) {
    if (getFloorRunStatus(data, loc.id, runId, now) === 'in_progress') {
      const timers = getFloorRunningTimers(loc, now, data);
      if (timers.some((t) => t.isReady)) return loc;
    }
  }
  const firstNotStarted = active.find((l) => getFloorRunStatus(data, l.id, runId, now) === 'not_started');
  if (firstNotStarted) return firstNotStarted;

  const firstInProgress = active.find((l) => getFloorRunStatus(data, l.id, runId, now) === 'in_progress');
  if (firstInProgress) return firstInProgress;

  return active[0];
}

export function getRouteProgressSummary(data, runId = 'morning', now = new Date()) {
  const active = (data.locations || []).filter((l) => l.active);
  let doneCount = 0;
  let inProgressCount = 0;
  let notStartedCount = 0;

  for (const loc of active) {
    const s = getFloorRunStatus(data, loc.id, runId, now);
    if (s === 'done') doneCount += 1;
    else if (s === 'in_progress') inProgressCount += 1;
    else notStartedCount += 1;
  }

  return {
    totalActive: active.length,
    doneCount,
    inProgressCount,
    notStartedCount,
  };
}

/**
 * Checks whether a floor has uncounted items (especially 0 milks counted) or running timers
 * so Finish Floor can warn the user calmly instead of faking counts as Full.
 */
export function getFloorFinishCheck(data, locationId, now = new Date(), activeRun = null) {
  const location = data.locations.find((l) => l.id === locationId);
  if (!location) return { needsWarning: false, reasons: [] };

  const categoryMap = buildCategoryMap(data.categories);
  let totalCountable = 0;
  let uncountedCount = 0;
  let totalMilks = 0;
  let countedMilks = 0;

  for (const item of data.items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const entry = getLocationItemEntry(location, item);

    if (isChecklistSupplyItem(item)) {
      const sched = getSupplyEffectiveSchedule(location, item);
      const cStatus = getSupplyChecklistStatus(entry, item, now, { location });
      if (cStatus === 'always_bring') continue;
      if (data.settings?.minimalFloorView && isVisualCheckMinimalItem(item) && cStatus === null) continue;
      if (cStatus === null) {
        if (sched === 'last_run' && activeRun === 'morning') continue;
        if (sched === 'weekly') continue;
      }
      totalCountable += 1;
      if (cStatus === null) uncountedCount += 1;
      continue;
    }

    if (entry.alwaysBring) continue;

    totalCountable += 1;
    if (entry.activeCount === null) uncountedCount += 1;

    if (isMilkItem(item)) {
      totalMilks += 1;
      if (entry.activeCount !== null) countedMilks += 1;
    }
  }

  const reasons = [];

  if (totalMilks > 0 && countedMilks === 0) {
    reasons.push('You have not counted any milk on this floor yet.');
  } else if (uncountedCount > 0) {
    reasons.push(
      `${uncountedCount} of ${totalCountable} items are still "Not checked yet".`
    );
  }

  return {
    needsWarning: reasons.length > 0,
    uncountedCount,
    totalCountable,
    countedMilks,
    totalMilks,
    runningTimers: [],
    reasons,
  };
}

/**
 * Starts the countdown timer (e.g. 30 minutes) on a machine task without marking it done yet.
 */
export function startMachineTaskTimer(data, locationId, machineId, taskId, runId = 'morning', now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const machine = location?.machines?.find((m) => m.id === machineId);
  const task = machine?.tasks?.find((t) => t.id === taskId);
  if (!task) return null;

  task.startedAt = now.toISOString();
  touchFloorInProgress(data, locationId, runId, now);
  return getMachineTaskTimerStatus(task, now);
}

/**
 * Toggles a machine's repeating task (daily, twice_daily, or weekly).
 * Clears any running timer and supports separate Morning vs Finishing completion on twice-daily tasks.
 */
export function toggleMachineTask(data, locationId, machineId, taskId, now = new Date(), runId = null) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const machine = location?.machines?.find((m) => m.id === machineId);
  const task = machine?.tasks?.find((t) => t.id === taskId);
  if (!task) return false;

  const workdayStr = getWorkdayDateString(now);

  if (isMachineTaskDone(task, now, runId)) {
    task.lastDoneAt = task.prevDoneAt || null;
    task.lastDoneDate = task.prevDoneDate || null;
    task.lastDoneWeekKey = task.prevDoneWeekKey || null;
    if (task.schedule === 'twice_daily') {
      if (runId === 'morning') task.lastDoneMorningDate = task.prevDoneMorningDate || null;
      else if (runId === 'finishing') task.lastDoneFinishingDate = task.prevDoneFinishingDate || null;
    }
    delete task.prevDoneAt;
    delete task.prevDoneDate;
    delete task.prevDoneWeekKey;
    delete task.prevDoneMorningDate;
    delete task.prevDoneFinishingDate;
    return false;
  }

  task.startedAt = null;
  task.prevDoneAt = task.lastDoneAt || null;
  task.prevDoneDate = task.lastDoneDate || null;
  task.prevDoneWeekKey = task.lastDoneWeekKey || null;
  task.lastDoneAt = now.toISOString();
  task.lastDoneDate = workdayStr;
  task.lastDoneWeekKey = getWorkdayWeekKey(now);

  if (task.schedule === 'twice_daily') {
    if (runId === 'morning') {
      task.prevDoneMorningDate = task.lastDoneMorningDate || null;
      task.lastDoneMorningDate = workdayStr;
    } else if (runId === 'finishing') {
      task.prevDoneFinishingDate = task.lastDoneFinishingDate || null;
      task.lastDoneFinishingDate = workdayStr;
    } else {
      // Fallback if toggled without explicit runId
      const mins = now.getHours() * 60 + now.getMinutes();
      if (mins < 11 * 60 + 30 || now.getHours() >= 15) {
        task.prevDoneMorningDate = task.lastDoneMorningDate || null;
        task.lastDoneMorningDate = workdayStr;
      } else {
        task.prevDoneFinishingDate = task.lastDoneFinishingDate || null;
        task.lastDoneFinishingDate = workdayStr;
      }
    }
  }
  return true;
}

/**
 * One-tap "Delivered" on Bring List:
 * Updates that floor item's Active (or Reserve) count straight to its Target and returns
 * a restore snapshot for immediate Undo.
 */
export function markBringLineDelivered(
  data,
  locationId,
  itemId,
  { isReserveRefill = false, fromReserve = 0, isChecklistSupply = false, isReminder = false } = {},
  now = new Date()
) {
  const location = data.locations.find((l) => l.id === locationId);
  if (!location) return null;

  if (isReminder) {
    const rem = location.reminders?.find((r) => r.id === itemId);
    if (!rem) return null;
    const key = makeBringKey(locationId, itemId, 'reminder');
    const snapshot = {
      kind: 'reminder',
      locationId,
      reminderId: itemId,
      prevDone: Boolean(rem.done),
      prevDoneAt: rem.doneAt || null,
      key,
      wasPickedUp: Boolean(data.bringPickedUp?.[key]),
    };
    rem.done = true;
    rem.doneAt = now.toISOString();
    location.lastCheckedAt = now.toISOString();
    if (data.bringPickedUp) delete data.bringPickedUp[key];
    return snapshot;
  }

  const item = data.items.find((i) => i.id === itemId);
  if (!item) return null;

  const slot = ensureInventorySlot(location, item);
  const key = makeBringKey(locationId, itemId, isReserveRefill ? 'reserve' : 'active');
  const snapshot = {
    kind: 'item',
    locationId,
    itemId,
    prevSlot: { ...slot },
    prevLastCheckedAt: location.lastCheckedAt,
    key,
    wasPickedUp: Boolean(data.bringPickedUp?.[key]),
  };

  if (isReserveRefill) {
    slot.reserveEnabled = true;
    slot.reserveCount = slot.reserveTarget;
  } else if (isChecklistSupply || isChecklistSupplyItem(item)) {
    slot.checkStatus = 'ok';
    slot.checkedWorkday = getWorkdayDateString(now);
    slot.checkedWeekKey = getWorkdayWeekKey(now);
    slot.flaggedWorkday = null;
    slot.alertSnoozedWorkday = null;
  } else {
    slot.activeCount = slot.activeTarget;
    slot.alertSnoozedWorkday = null;
    slot.milkAlertPriority = null;
    slot.flaggedWorkday = null;
    if (fromReserve > 0 && slot.reserveCount !== null) {
      slot.reserveCount = Math.max(0, Math.round((slot.reserveCount - fromReserve) * 100) / 100);
    }
  }

  location.lastCheckedAt = now.toISOString();
  if (data.bringPickedUp) {
    delete data.bringPickedUp[snapshot.key];
  }
  return snapshot;
}

export function undoBringLineDelivered(data, snapshot) {
  if (!snapshot) return false;
  const location = data.locations.find((l) => l.id === snapshot.locationId);
  if (!location) return false;

  if (snapshot.kind === 'reminder') {
    const rem = location.reminders?.find((r) => r.id === snapshot.reminderId);
    if (rem) {
      rem.done = snapshot.prevDone;
      rem.doneAt = snapshot.prevDoneAt;
    }
  } else {
    location.inventory[snapshot.itemId] = { ...snapshot.prevSlot };
    location.lastCheckedAt = snapshot.prevLastCheckedAt;
  }

  if (snapshot.wasPickedUp) {
    if (!data.bringPickedUp) data.bringPickedUp = {};
    data.bringPickedUp[snapshot.key] = true;
  }
  return true;
}

// =========================================================================
// Home Quick Log Chat Parser (100% offline deterministic matching + Undo)
// =========================================================================

const QUICK_ITEM_SYNONYMS = {
  'item-whole-milk': ['whole milk', 'red cap milk', 'whole'],
  'item-2pct-milk': ['2% milk', '2%', '2 percent milk', '2 percent', 'two percent', 'blue cap milk'],
  'item-skim-milk': ['skim milk', 'fat free milk', 'fat-free milk', 'nonfat milk', 'non-fat milk', 'skim'],
  'item-oat-milk': ['oat milk', 'silk oat', 'oatmilk', 'oat'],
  'item-almond-milk': ['almond milk', 'silk almond', 'almondmilk', 'almond'],
  'item-soy-milk': ['soy milk', 'silk soy', 'soymilk', 'soy'],
  'item-coconut-milk': ['coconut milk', 'califia coconut', 'barista coconut', 'coconut'],
  'item-half-and-half': ['half and half', 'half & half', 'half n half', 'half&half', 'creamer', 'half'],
  'item-powdered-milk': ['powdered milk', 'milk powder'],
  'item-french-vanilla': ['french vanilla', 'vanilla powder', 'vanilla'],
  'item-chocolate': ['chocolate powder', 'hot chocolate', 'cocoa', 'chocolate'],
  'item-illy-regular': ['illy regular', 'regular beans', 'espresso regular'],
  'item-illy-decaf': ['illy decaf', 'decaf beans'],
  'item-la-colombe': ['la colombe', 'colombe'],
  'item-compass-emblem': ['compass emblem', 'compass'],
  'item-seattles-best-decaf': ['seattles best decaf', 'seattle best', 'decaf coffee', 'ground decaf'],
  'item-nespresso-pods': ['nespresso pods', 'nespresso'],
  'item-flavia-packets': ['flavia packets', 'flavia pods', 'flavia'],
  // Flavia pods (10 flavors)
  'item-flavia-peets-french-roast': ['peets french roast', 'french roast', 'peets'],
  'item-flavia-alterra-colombia': ['alterra colombia', 'flavia colombia', 'colombia'],
  'item-flavia-starbucks-veranda': ['starbucks veranda', 'blonde veranda', 'veranda'],
  'item-flavia-alterra-french-vanilla': ['alterra french vanilla', 'flavia french vanilla', 'alterra vanilla', 'french vanilla'],
  'item-flavia-lavazza-decaf': ['lavazza decaf', 'flavia decaf', 'decaf pod', 'decaf pods'],
  'item-flavia-lavazza-mocha-latte': ['lavazza mocha latte', 'lavazza mocha', 'mocha latte', 'mocha'],
  'item-flavia-bright-chai-spice': ['bright chai spice', 'chai spice', 'chai tea', 'chai'],
  'item-flavia-bright-lemon': ['bright lemon', 'lemon herbal', 'lemon tea', 'lemon'],
  'item-flavia-bright-english-breakfast': ['bright english breakfast', 'english breakfast'],
  'item-flavia-cocoa-bliss': ['cocoa bliss', 'coca bliss', 'flavia cocoa'],
  // Nespresso pods (12 flavors)
  'item-nesp-forte': ['nespresso forte', 'forte'],
  'item-nesp-brazil': ['nespresso brazil', 'brazil'],
  'item-nesp-finezzo': ['nespresso finezzo', 'finezzo'],
  'item-nesp-indonesia': ['nespresso indonesia', 'indonesia'],
  'item-nesp-vanilio': ['nespresso vanilio', 'nespresso vanillo', 'vanilio', 'vanillo'],
  'item-nesp-ristretto-intenso': ['ristretto intenso', 'ristreto intenso', 'intenso'],
  'item-nesp-decaffeinato': ['nespresso decaf', 'decaffeinato', 'decafinato'],
  'item-nesp-leggero': ['nespresso leggero', 'leggero', 'legero'],
  'item-nesp-ristretto': ['nespresso ristretto', 'ristretto', 'ristreto'],
  'item-nesp-caramelo': ['nespresso caramelo', 'caramelo', 'caramel'],
  'item-nesp-colombia': ['nespresso colombia', 'colombia'],
  'item-nesp-guatemala': ['nespresso guatemala', 'guatemala'],
  'item-white-sugar': ['white sugar'],
  'item-splenda': ['splenda', 'yellow sugar'],
  'item-raw-sugar': ['raw sugar', 'sugar in the raw', 'brown sugar'],
  'item-stirrers': ['stirrers', 'stirrer', 'stir sticks'],
  'item-cups': ['hot cups', 'coffee cups', 'cups', 'cup'],
  'item-lids': ['lids', 'lid'],
  'item-sleeves': ['sleeves', 'sleeve', 'cup sleeves'],
  'item-straws': ['stir straws', 'drinking straws', 'straws', 'straw'],
  'item-plates': ['plates', 'plate'],
  'item-bowls': ['bowls', 'bowl'],
  'item-forks': ['forks', 'fork'],
  'item-knives': ['knives', 'knife'],
  'item-spoons': ['spoons', 'spoon'],
  'item-co2-tank': ['co2 tank', 'co2', 'carbonation'],
  'item-snack-beef-steak': ['beef steak', 'beef strip', 'jack links', 'jack link', 'steak strip'],
  'item-snack-blue-almond': ['blue almond', 'blue almonds', 'blue diamond', 'blue diamond almonds'],
  'item-snack-belvita': ['belvita', 'bel vita', 'breakfast biscuit'],
  'item-snack-pistachios': ['pistachios', 'pistachio', 'pistachos', 'pistacho', 'wonderful pistachios'],
  'item-snack-nutri-grain': ['nutri-grain', 'nutrigrain', 'nutri grain'],
  'item-snack-kind': ['kind bar', 'kind bars', 'kind'],
  'item-snack-thats-it': ["that's it bar", "thats it bar", "that's it", 'thats it'],
  'item-snack-skinnypop': ['skinnypop', 'skinny pop', 'popcorn'],
  'item-snack-hippeas': ['hippeas', 'hip peas', 'chickpea puffs'],
  'item-snack-rold-gold': ['rold gold pretzel', 'rold gold pretzels', 'rold gold', 'pretzels', 'pretzel'],
};

function escapeRegExp(str) {
  return String(str || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts natural or numeric expiration dates from Quick Log notes:
 * e.g. "12/24", "12-24-26", "1/12/27", "Jan 12", "January 12 2027", "expires tomorrow".
 */
export function parseNaturalExpirationDate(rawText, now = new Date()) {
  return parseNaturalDateMatch(rawText, now, {
    allowBareFractionsAsDates: false,
    allowDirectRelative: false,
    allowCompactDigits: false,
  });
}

function parseFullnessFromText(rawText, matchedAlias = '') {
  let scrubbed = String(rawText || '').toLowerCase().replace(/['’]/g, '');
  if (matchedAlias) {
    scrubbed = scrubbed.replace(
      new RegExp(`(^|[^a-z0-9%])${escapeRegExp(matchedAlias)}(?=$|[^a-z0-9%])`, 'i'),
      '$1 '
    );
  }
  scrubbed = scrubbed.replace(/\bhalf\s+(?:and|&|n)\s+half\b/g, ' ');

  if (/\b(?:1\/4|quarter\s+full|one\s+quarter|a\s+quarter)\b/.test(scrubbed)) return '1/4';
  if (/\b(?:3\/4|three\s+quarters?(?:\s+full)?|mostly\s+full)\b/.test(scrubbed)) return '3/4';
  if (/\b(?:1\/2(?:\s+full)?|half\s+full|halfway(?:\s+full)?|about\s+half|half\s+(?:a\s+)?(?:jug|carton|gallon|bottle)?)\b/.test(scrubbed)) {
    return '1/2';
  }
  const pctMatch = /\b(\d{1,3})\s*%/.exec(scrubbed);
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (pct === 25) return '1/4';
    if (pct === 50) return '1/2';
    if (pct === 75) return '3/4';
    if (pct === 100) return 'Full';
    if (pct > 0 && pct < 100) return `${pct}%`;
  }
  if (/\b(?:unopened|brand\s+new|new\s+(?:jug|carton|bottle)|full)\b/.test(scrubbed)) return 'Full';
  return null;
}

function findFloorInQuickText(locations, rawText, expDateHit = null) {
  let cleanedForFloor = String(rawText || '').toLowerCase();
  if (expDateHit?.matchedText) {
    cleanedForFloor = cleanedForFloor.replace(expDateHit.matchedText.toLowerCase(), ' ');
  }
  cleanedForFloor = cleanedForFloor
    .replace(/\b2\s*%/g, ' ')
    .replace(/\b2\s+percent\b/g, ' ')
    .replace(/\b\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-]\d{1,2}(?:[\/\-]\d{2,4})?\b/g, ' ')
    .replace(/\b\d+\s*(?:min|mins|minutes?)\b/g, ' ');

  const sortedLocs = [...(locations || [])].sort((a, b) => {
    if (Boolean(a.active) !== Boolean(b.active)) return a.active ? -1 : 1;
    return String(b.name || '').length - String(a.name || '').length;
  });

  // 1. Direct full name match (e.g. "21 - Room 2100", "2140", "27 - Front", "27 - Back")
  for (const loc of sortedLocs) {
    const locNameLower = String(loc.name || '').toLowerCase().trim();
    if (!locNameLower) continue;
    if (locNameLower.length >= 3 && cleanedForFloor.includes(locNameLower)) {
      return { location: loc, matchedText: locNameLower };
    }
    const roomMatch = /\b(\d{4})\b/.exec(locNameLower);
    if (roomMatch && new RegExp(`\\b${roomMatch[1]}\\b`).test(cleanedForFloor)) {
      return { location: loc, matchedText: roomMatch[1] };
    }
  }

  // 1b. Split floor keywords like "27 front", "27th back", "front 27", "back 27"
  const splitMatch =
    /\b(?:(?:in|on|at|to|for|floor|fl)\s+)?(\d{1,3})(?:st|nd|rd|th)?\s*(?:-\s*)?(front|back)\b|\b(front|back)\s+(?:of\s+)?(?:floor\s+)?(\d{1,3})(?:st|nd|rd|th)?\b/i.exec(
      cleanedForFloor
    );
  if (splitMatch) {
    const num = splitMatch[1] || splitMatch[4];
    const side = (splitMatch[2] || splitMatch[3]).toLowerCase();
    const sideLoc = sortedLocs.find((loc) => {
      const n = String(loc.name || '').toLowerCase();
      return new RegExp(`\\b${escapeRegExp(num)}\\b`).test(n) && n.includes(side);
    });
    if (sideLoc) {
      return { location: sideLoc, matchedText: splitMatch[0] };
    }
  }

  // Build floor-number lookup (active first; handles "27 - Front" as fallback for bare "27")
  const numMap = new Map();
  for (const loc of sortedLocs) {
    const nameStr = String(loc.name || '').trim();
    const m = /^(\d{1,4})$/.exec(nameStr);
    if (m && !numMap.has(m[1])) numMap.set(m[1], loc);
  }
  for (const loc of sortedLocs) {
    const nameStr = String(loc.name || '').trim().toLowerCase();
    const mFront = /^(\d{1,4})\s*-\s*front$/.exec(nameStr);
    if (mFront && !numMap.has(mFront[1])) numMap.set(mFront[1], loc);
  }

  // 2. Explicit preposition/floor prefix ("in 27", "to 16", "on 28th", "floor 19", "at 14")
  const prepRegex = /\b(?:in|on|at|to|for|floor|fl|room)\s+(\d{1,4})(?:st|nd|rd|th)?\b/gi;
  let match;
  while ((match = prepRegex.exec(cleanedForFloor)) !== null) {
    const num = match[1];
    if (numMap.has(num)) {
      return { location: numMap.get(num), matchedText: match[0] };
    }
  }

  // 3. Ordinal token ("27th", "16th")
  const ordRegex = /\b(\d{1,2})(?:st|nd|rd|th)\b/gi;
  while ((match = ordRegex.exec(cleanedForFloor)) !== null) {
    const num = match[1];
    if (numMap.has(num)) {
      return { location: numMap.get(num), matchedText: match[0] };
    }
  }

  // 4. Trailing floor number ("whole milk 27") or leading prefixed number ("27: whole milk")
  const endMatch = /\b(\d{1,4})\s*$/.exec(cleanedForFloor);
  if (endMatch && numMap.has(endMatch[1])) {
    return { location: numMap.get(endMatch[1]), matchedText: endMatch[1] };
  }
  const startMatch = /^\s*(\d{1,4})\s*[:\-]\s*/.exec(cleanedForFloor);
  if (startMatch && numMap.has(startMatch[1])) {
    return { location: numMap.get(startMatch[1]), matchedText: startMatch[1] };
  }

  // 5. Bare leading floor number >= 10 (e.g. "14 needs co2", "27 oat milk", "2140 soy milk")
  const bareLeadMatch = /^\s*(\d{1,4})\b/.exec(cleanedForFloor);
  if (bareLeadMatch && Number(bareLeadMatch[1]) >= 10 && numMap.has(bareLeadMatch[1])) {
    return { location: numMap.get(bareLeadMatch[1]), matchedText: bareLeadMatch[1] };
  }

  return null;
}

const QUICK_DICTATION_REPLACEMENTS = [
  [/\boak\s+milk\b/gi, 'oat milk'],
  [/\balmon\s+milk\b/gi, 'almond milk'],
  [/\b(?:soil|soya)\s+milk\b/gi, 'soy milk'],
  [/\b(?:hole|whloe)\s+milk\b/gi, 'whole milk'],
  [/\b(?:skimmed|scheme|skin)\s+milk\b/gi, 'skim milk'],
  [/\bcoco\s+nut(?:\s+milk)?\b/gi, 'coconut milk'],
  [/\b(?:two|to|too|2)\s+percent\b/gi, '2% milk'],
  [/\bhalf\s+(?:in|n|and\s+a)\s+half\b/gi, 'half and half'],
  [/\bnesse?pres+o\b/gi, 'nespresso'],
  [/\bsplend[ae]r\b/gi, 'splenda'],
  [/\bflavo(?:r|ur)\s+(?:packets|pods)\b/gi, 'flavia packets'],
  [/\bstir\s+sticks\b/gi, 'stirrers'],
  [/\bsee\s+oh?\s*2\b/gi, 'co2'],
  [/\bpistachos?\b/gi, 'pistachios'],
  [/\bskinny\s+pop\b/gi, 'skinnypop'],
  [/\bnutri\s+grain\b/gi, 'nutri-grain'],
  [/\bhip\s+peas\b/gi, 'hippeas'],
  [/\bbel\s+vita\b/gi, 'belvita'],
  [/\bthats\s+it\b/gi, "that's it"],
];

const QUICK_FUZZY_STOPWORDS = new Set([
  'need', 'needed', 'needs', 'want', 'with', 'from', 'that', 'this', 'have', 'there',
  'here', 'expires', 'expire', 'expired', 'expiring', 'today', 'tomorrow', 'days',
  'floor', 'room', 'check', 'checked', 'done', 'full', 'half', 'empty', 'good', 'fine',
  'wait', 'later', 'next', 'urgent', 'asap', 'milk', 'clean', 'cleaned', 'fruit',
  'morning', 'finishing', 'weekly', 'deep', 'toss', 'tossed', 'throw', 'threw',
  'dump', 'dumped', 'remove', 'removed', 'clear', 'cleared', 'trash', 'trashed',
  'replace', 'replaced', 'fill', 'filled', 'refill', 'refilled', 'restock',
  'restocked', 'added', 'brought', 'remind', 'reminder', 'note', 'todo', 'honey',
  'banana', 'basket', 'counter', 'cabinet', 'sink', 'water', 'trash', 'bags',
]);

function normalizeDictationText(raw) {
  let out = String(raw || '').toLowerCase().replace(/['’]/g, '');
  for (const [re, rep] of QUICK_DICTATION_REPLACEMENTS) {
    out = out.replace(re, rep);
  }
  return out.replace(/\bwhole\s+floor\b/g, ' ').replace(/\s+/g, ' ').trim();
}

function levenshteinDistance(a, b) {
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  const prev = new Array(n + 1);
  const cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j];
  }
  return prev[n];
}

function findItemInQuickText(items, rawText, { preferredLocation = null, categoryMap = null } = {}) {
  const lower = normalizeDictationText(rawText);
  const candidates = [];

  for (const item of items || []) {
    const enabledHere =
      preferredLocation && categoryMap
        ? isItemEnabledOnLocation(preferredLocation, item, categoryMap)
        : false;
    const names = new Set();
    const itemNameLower = String(item.name || '').toLowerCase().replace(/['’]/g, '').trim();
    if (itemNameLower) names.add(itemNameLower);
    const aliases = QUICK_ITEM_SYNONYMS[item.id] || [];
    for (const a of aliases) names.add(a);

    for (const alias of names) {
      candidates.push({ item, alias: alias.trim(), len: alias.trim().length, enabledHere });
    }
  }

  candidates.sort((a, b) => {
    if (b.len !== a.len) return b.len - a.len;
    if (a.enabledHere !== b.enabledHere) return a.enabledHere ? -1 : 1;
    return 0;
  });

  // 1. Exact alias regex match (longest first; enabled items on current floor win ties)
  for (const cand of candidates) {
    const escaped = escapeRegExp(cand.alias);
    const re = new RegExp(`(?:^|[^a-z0-9%])${escaped}(?:$|[^a-z0-9%])`, 'i');
    if (re.test(` ${lower} `)) {
      return { item: cand.item, matchedAlias: cand.alias, fuzzy: false, normalizedText: lower };
    }
  }

  // 2. Typo-tolerant (fuzzy) fallback across 1-word & 2-word non-stopword windows
  const tokens = lower.replace(/[^a-z0-9%\s]/g, ' ').split(/\s+/).filter(Boolean);
  const windows = [];
  for (let i = 0; i < tokens.length; i++) {
    if (tokens[i].length >= 4 && !QUICK_FUZZY_STOPWORDS.has(tokens[i]) && !/\d/.test(tokens[i])) {
      windows.push(tokens[i]);
    }
    if (i + 1 < tokens.length) {
      const w2 = `${tokens[i]} ${tokens[i + 1]}`;
      if (w2.length >= 6 && !/\d/.test(w2)) windows.push(w2);
    }
  }

  let bestScore = Infinity;
  let bestMatch = null;
  let bestEnabled = false;
  let tiedDifferentItem = false;

  for (const win of windows) {
    for (const cand of candidates) {
      if (cand.alias.length < 4) continue;
      if (Math.abs(win.length - cand.alias.length) > 2) continue;
      const maxAllowed = cand.alias.length >= 7 ? 2 : 1;
      const dist = levenshteinDistance(win, cand.alias);
      if (dist <= maxAllowed) {
        const rel = dist / cand.alias.length;
        if (rel < bestScore - 1e-6) {
          bestScore = rel;
          bestEnabled = cand.enabledHere;
          bestMatch = { item: cand.item, matchedAlias: win, fuzzy: true, normalizedText: lower };
          tiedDifferentItem = false;
        } else if (Math.abs(rel - bestScore) < 1e-6 && bestMatch && bestMatch.item.id !== cand.item.id) {
          if (cand.enabledHere && !bestEnabled) {
            bestEnabled = true;
            bestMatch = { item: cand.item, matchedAlias: win, fuzzy: true, normalizedText: lower };
            tiedDifferentItem = false;
          } else if (cand.enabledHere === bestEnabled) {
            tiedDifferentItem = true;
          }
        }
      }
    }
  }

  if (bestMatch && !tiedDifferentItem) {
    return bestMatch;
  }

  return null;
}

function detectUrgencyInText(lower) {
  if (/\b(?:needed\s+now|needs?\s+.+\s+now|now|urgent|asap|out\s+of|out|empty|none|gone)\b/.test(lower)) {
    return 'now';
  }
  if (/\b(?:can\s+wait|later|whenever)\b/.test(lower)) {
    return 'wait';
  }
  return 'next';
}

function parseExplicitQuantityBeforeItem(normLower, matchedAlias, floorMatchedText, expMatchedText = '') {
  const idx = normLower.indexOf(matchedAlias);
  if (idx <= 0) return null;
  let before = normLower.slice(0, idx);
  if (floorMatchedText) {
    before = before.replace(new RegExp(escapeRegExp(floorMatchedText.toLowerCase()), 'ig'), ' ');
  }
  if (expMatchedText) {
    before = before.replace(new RegExp(escapeRegExp(expMatchedText.toLowerCase()), 'ig'), ' ');
  }
  before = before
    .replace(/\b2\s*%/g, ' ')
    .replace(/\b2\s+percent\b/g, ' ')
    .replace(/\b\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2}\b/g, ' ')
    .replace(/\b\d{1,2}[\/\-.]\d{1,2}(?:[\/\-.]\d{2,4})?\b/g, ' ');
  if (/\b(?:half|1\/2)\s*$/.test(before.trim())) return 0.5;
  const qtyMatch = /(?:^|\s)(\d+(?:\.\d+)?)\s*$/.exec(before.trim());
  if (qtyMatch) {
    const num = Number(qtyMatch[1]);
    if (Number.isFinite(num) && num >= 0 && num <= 99) return num;
  }
  return null;
}

function stripFloorFromNote(text, floorMatchedText) {
  if (!floorMatchedText) return String(text || '').trim();
  const escaped = escapeRegExp(floorMatchedText.replace(/^(?:in|on|at|to|for|floor|fl|room)\s+/i, ''));
  return String(text || '')
    .replace(new RegExp(`\\b(?:in|on|at|to|for|floor|fl|room)\\s+${escaped}(?:st|nd|rd|th)?\\b`, 'ig'), ' ')
    .replace(new RegExp(`\\b${escapeRegExp(floorMatchedText)}\\b`, 'ig'), ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitQuickLogClauses(rawText, now = new Date(), items = []) {
  let prep = String(rawText || '').trim();
  // Protect "half and half" & month-day commas ("Jan 12, 2027") from clause splitting
  prep = prep
    .replace(/\bhalf\s+(?:and\s+a|and|&|n)\s+half\b/gi, '__HALF_N_HALF__')
    .replace(
      /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}(?:st|nd|rd|th)?)\s*,\s*(\d{2,4})\b/gi,
      '$1 $2 $3'
    );

  const rawParts = prep
    .split(/\s*(?:[,;\n]+|\band\b|&|\.(?!\d))\s*/i)
    .map((p) => p.replace(/__HALF_N_HALF__/g, 'half and half').trim())
    .filter(Boolean);

  if (rawParts.length <= 1) {
    return [rawText.trim()];
  }

  // Merge continuation clauses (like "and it expires January 12 2027" or "it's half full") back onto the prior clause
  const merged = [];
  for (const part of rawParts) {
    const pLower = part.toLowerCase();
    const hasOwnItem = Boolean(findItemInQuickText(items, part));
    const startsAsContinuation =
      /^(?:it'?s|its|it|that|this|which|expires?|exp\.?|expiring|full|half|1\/2|1\/4|3\/4|\d{1,3}%)\b/.test(pLower);
    const hasActionVerb =
      /\b(?:remind|reminder|note|todo|fruit|morning|last\s*run|finishing|deep\s*clean|needs?|needed|needing|out\s+of|replaced|added|tossed|threw|removed|restocked|checked)\b/.test(
        pLower
      );

    if (
      merged.length > 0 &&
      !hasOwnItem &&
      (startsAsContinuation || (Boolean(parseNaturalExpirationDate(part, now)) && !hasActionVerb))
    ) {
      merged[merged.length - 1] = `${merged[merged.length - 1]}, ${part}`;
    } else {
      merged.push(part);
    }
  }

  return merged;
}

function processSingleQuickClause(
  data,
  clauseText,
  now,
  { contextLocation = null, contextAction = null, forceLargeQty = false } = {}
) {
  const text = String(clauseText || '').trim();
  const lower = text.toLowerCase();
  const normLower = normalizeDictationText(text);
  const expDateHit = parseNaturalExpirationDate(text, now);
  const explicitFloorHit = findFloorInQuickText(data.locations, text, expDateHit);
  const floorHit = explicitFloorHit || (contextLocation ? { location: contextLocation, matchedText: '' } : null);

  // Floor-only opener like "floor 2140" -> update shared context floor without mutating data
  if (explicitFloorHit) {
    const stripped = stripFloorFromNote(text, explicitFloorHit.matchedText).replace(/[^a-z0-9]/gi, '');
    if (!stripped) {
      return { ok: true, isFloorContextOnly: true, location: explicitFloorHit.location };
    }
  }

  if (!floorHit) {
    return {
      ok: false,
      message: 'Which floor? Include a floor number like "in 27", "to 16", or "floor 2140".',
    };
  }

  const location = floorHit.location;
  const locTitle = formatLocationTitle(location);

  // 1. Explicit reminder phrasing
  if (/^\s*(?:remind|reminder|note|todo)\b/i.test(lower) || /\b(?:reminder|remind\s+me)\b/i.test(lower)) {
    const priority = detectUrgencyInText(lower);
    let cleanNote = stripFloorFromNote(
      text.replace(/^\s*(?:remind(?:\s+me)?|reminder|note|todo)\b[:\s-]*/i, ''),
      floorHit.matchedText
    )
      .replace(/\s+(?:needed\s+now|can\s+wait|needed\s+next\s+run|next\s+run|urgent|asap)\s*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanNote) cleanNote = text;
    const rem = addFloorReminder(data, location.id, cleanNote, priority, now);
    if (rem) {
      const pLabel = getUrgencyMeta(priority).label;
      return {
        ok: true,
        location,
        reply: `Added reminder on ${locTitle}: "${rem.text}" (${pLabel})`,
        undoSnapshot: { kind: 'reminder_add', locationId: location.id, reminderId: rem.id },
      };
    }
  }

  // 2. Fruit check phrasing
  if (/\bfruit\b/.test(lower)) {
    if (/\b(?:needs?|needed|needing|low|out|empty|bring|missing|bad)\b/.test(lower)) {
      const priority = detectUrgencyInText(lower);
      const rem = addFloorReminder(data, location.id, 'Check / restock fruit', priority, now);
      return {
        ok: true,
        location,
        reply: `Added reminder on ${locTitle}: "Check / restock fruit" (${getUrgencyMeta(priority).label})`,
        undoSnapshot: { kind: 'reminder_add', locationId: location.id, reminderId: rem.id },
      };
    }
    const prevEntry = { ...(data.cleaning[location.id] || {}) };
    if (!isFruitCheckDone(prevEntry, now)) {
      toggleFruitCheck(data, location.id, now);
    }
    return {
      ok: true,
      location,
      reply: `Marked Weekly Fruit Check done on ${locTitle}.`,
      undoSnapshot: { kind: 'cleaning', locationId: location.id, prevEntry },
    };
  }

  // 3. Morning / Last run / Deep clean phrasing
  if (/\b(?:morning|6:30)\b/.test(lower) && /\b(?:done|did|finished|finish|clean|cleaned|check|checked|ok|good)\b/.test(lower)) {
    const prevEntry = { ...(data.cleaning[location.id] || {}) };
    if (!isMorningCleanDone(prevEntry, now)) {
      toggleMorningClean(data, location.id, now);
    }
    return {
      ok: true,
      location,
      reply: `Marked Morning clean done on ${locTitle}.`,
      undoSnapshot: { kind: 'cleaning', locationId: location.id, prevEntry },
    };
  }
  if (/\b(?:last\s*run|finishing|12:00|12\s*pm|midday|afternoon)\b/.test(lower) && /\b(?:done|did|finished|finish|clean|cleaned|check|checked|ok|good)\b/.test(lower)) {
    const prevEntry = { ...(data.cleaning[location.id] || {}) };
    if (!isFinishingCleanDone(prevEntry, now)) {
      toggleFinishingClean(data, location.id, now);
    }
    return {
      ok: true,
      location,
      reply: `Marked Last run clean done on ${locTitle}.`,
      undoSnapshot: { kind: 'cleaning', locationId: location.id, prevEntry },
    };
  }
  if (/\b(?:deep\s*clean|weekly\s*clean)\b/.test(lower) && /\b(?:done|did|finished|finish|clean|cleaned|ok|good)\b/.test(lower)) {
    const prevEntry = { ...(data.cleaning[location.id] || {}) };
    if (!isWeeklyCleanDone(prevEntry, now)) {
      toggleWeeklyClean(data, location.id, now);
    }
    return {
      ok: true,
      location,
      reply: `Marked Weekly Deep Clean done on ${locTitle}.`,
      undoSnapshot: { kind: 'cleaning', locationId: location.id, prevEntry },
    };
  }

  // 4. Item match (Milks + Checklist supplies, including dictation fixes & safe fuzzy match)
  const categoryMap = buildCategoryMap(data.categories);
  const itemHit = findItemInQuickText(data.items, text, {
    preferredLocation: location,
    categoryMap,
  });
  if (itemHit) {
    const { item, matchedAlias, normalizedText } = itemHit;
    let autoEnabledUndo = null;
    if (!isItemEnabledOnLocation(location, item, categoryMap)) {
      if (item.id === 'item-straws') {
        autoEnabledUndo = {
          prevEnabledItemIds: Array.isArray(location.enabledItemIds) ? [...location.enabledItemIds] : [],
          prevDisabledItemIds: Array.isArray(location.disabledItemIds) ? [...location.disabledItemIds] : [],
        };
        location.disabledItemIds = (location.disabledItemIds || []).filter((id) => id !== item.id);
        if (!Array.isArray(location.enabledItemIds)) location.enabledItemIds = [];
        if (!location.enabledItemIds.includes(item.id)) location.enabledItemIds.push(item.id);
      } else {
        return {
          ok: false,
          message: `${item.name} is turned off on ${locTitle}. Turn it on under More -> Edit Floor if needed.`,
        };
      }
    }

    const slotBefore = { ...ensureInventorySlot(location, item) };
    const prevLastCheckedAt = location.lastCheckedAt;
    const explicitQty = parseExplicitQuantityBeforeItem(
      normalizedText,
      matchedAlias,
      floorHit.matchedText,
      expDateHit?.matchedText || ''
    );

    if (!forceLargeQty && explicitQty !== null && explicitQty >= 5 && Number.isInteger(explicitQty)) {
      return {
        ok: false,
        needsConfirm: true,
        confirmMessage: `Did you mean ${explicitQty} ${item.name} on ${locTitle}?`,
      };
    }

    const isOutPhrase = /\b(?:out\s+of|out|empty|zero|0|none|gone)\b/.test(normLower);
    const isReplaceVerb = /\b(?:replaced|replace|filled|fill|refilled|restocked|stocked)\b/.test(normLower);
    const isAddVerb = /\b(?:added|add|put|brought)\b/.test(normLower) && !isReplaceVerb;
    const isTossVerb =
      /\b(?:toss|tossed|throw|threw|dump|dumped|discard|discarded|trash|trashed|remove|removed|clear|cleared)\b/.test(
        normLower
      );
    const hasCheckOkVerb = /\b(?:ok|fine|good|checked)\b/.test(normLower);
    const hasOwnNeedPhrase =
      /\b(?:needs?|needed|needing|low(?:\s+on)?|half|running\s+low|running\s+out|missing|short(?:\s+on)?|almost\s+out|bring|wait|later|next\s+run|now|urgent|asap)\b/.test(
        normLower
      ) &&
      !isReplaceVerb &&
      !isAddVerb;

    const fullnessForCheck = isChecklistSupplyItem(item)
      ? null
      : parseFullnessFromText(normalizedText, matchedAlias);
    const hasOwnIntent =
      isOutPhrase ||
      hasOwnNeedPhrase ||
      isTossVerb ||
      isReplaceVerb ||
      isAddVerb ||
      hasCheckOkVerb ||
      fullnessForCheck !== null ||
      Boolean(expDateHit);

    const inheritedNeed = !hasOwnIntent && contextAction?.kind === 'need';
    const inheritedOut = !hasOwnIntent && contextAction?.kind === 'out';
    const inheritedToss = !hasOwnIntent && contextAction?.kind === 'toss';
    const isNeedPhrase = hasOwnNeedPhrase || inheritedNeed;
    const isAlmostOutPhrase = /\balmost\s+out\b/.test(normLower);
    const effectiveOut = (isOutPhrase && !isAlmostOutPhrase) || inheritedOut;
    const effectiveToss = isTossVerb || inheritedToss;

    if (isChecklistSupplyItem(item)) {
      const enabledPrefix = autoEnabledUndo ? 'Turned on & ' : '';
      const invUndo = {
        kind: 'inventory',
        locationId: location.id,
        itemId: item.id,
        prevSlot: slotBefore,
        prevLastCheckedAt,
        ...(autoEnabledUndo || {}),
      };
      if (effectiveOut || /\b(?:needed\s+now|now|urgent|asap)\b/.test(normLower)) {
        setSupplyPriority(data, location.id, item.id, 'now', now);
        return {
          ok: true,
          location,
          actionContext: { kind: effectiveOut ? 'out' : 'need', priority: 'now' },
          reply: `${enabledPrefix}Flagged ${locTitle} • ${item.name} as Needed now`,
          undoSnapshot: invUndo,
        };
      }
      if (isNeedPhrase) {
        const prio =
          /\b(?:needed\s+now|now|urgent|asap|can\s+wait|later|whenever)\b/.test(normLower)
            ? detectUrgencyInText(normLower)
            : inheritedNeed && contextAction?.priority
            ? contextAction.priority
            : detectUrgencyInText(normLower);
        setSupplyPriority(data, location.id, item.id, prio, now);
        return {
          ok: true,
          location,
          actionContext: { kind: 'need', priority: prio },
          reply: `${enabledPrefix}Flagged ${locTitle} • ${item.name} as ${getUrgencyMeta(prio).label}`,
          undoSnapshot: invUndo,
        };
      }
      setSupplyPriority(data, location.id, item.id, 'ok', now);
      return {
        ok: true,
        location,
        actionContext: { kind: 'restock' },
        reply: `${enabledPrefix}Checked ${locTitle} • ${item.name} stocked`,
        undoSnapshot: invUndo,
      };
    }

    // Milk item (`tracksExpiration`)
    const fullness = fullnessForCheck;
    const effectiveAdd = isAddVerb || (!hasOwnIntent && contextAction?.kind === 'add');
    const isObservationPhrase =
      Boolean(expDateHit) ||
      fullness !== null ||
      /\b(?:there\s+(?:is|are)|i\s+(?:see|have|found)|has)\b/.test(normLower);

    // Toss / throw out expired or old milk dates — and ALWAYS clear old dates when replacing a milk
    const removedExpirations = [];
    const existingItemExps = (location.expirations || []).filter((e) => e.itemId === item.id);
    if (isReplaceVerb) {
      for (const e of existingItemExps) {
        removedExpirations.push({ ...e });
        deleteLocationExpiration(data, location.id, e.id);
      }
    } else if (effectiveToss) {
      const expiringDays = data.settings?.expiringSoonDays ?? 3;
      let toRemoveIds = new Set();

      if (expDateHit) {
        for (const e of existingItemExps) {
          if (e.date === expDateHit.dateStr) toRemoveIds.add(e.id);
        }
      } else if (/\bexpired\b/.test(normLower)) {
        for (const e of existingItemExps) {
          if (classifyExpiration(e.date, expiringDays, now)?.status === 'expired') {
            toRemoveIds.add(e.id);
          }
        }
      }

      if (toRemoveIds.size === 0 && /\bdates\b/.test(normLower)) {
        for (const e of existingItemExps) toRemoveIds.add(e.id);
      } else if (toRemoveIds.size === 0 && existingItemExps.length > 0 && !expDateHit) {
        for (const e of existingItemExps) {
          if (classifyExpiration(e.date, expiringDays, now)?.status === 'expired') {
            toRemoveIds.add(e.id);
          }
        }
        if (toRemoveIds.size === 0) {
          toRemoveIds.add(existingItemExps[0].id);
        }
      }

      for (const e of existingItemExps) {
        if (toRemoveIds.has(e.id)) {
          removedExpirations.push({ ...e });
          deleteLocationExpiration(data, location.id, e.id);
        }
      }

      // If ONLY tossing out (not also replacing/adding a fresh carton)
      if (!effectiveAdd) {
        let nextAfterToss = slotBefore.activeCount;
        if (nextAfterToss !== null && nextAfterToss > 0) {
          const drop = Math.max(1, removedExpirations.length);
          nextAfterToss = Math.max(0, Math.round((nextAfterToss - drop) * 10) / 10);
          setLocationItemCount(data, location.id, item.id, nextAfterToss, now);
        } else {
          location.lastCheckedAt = now.toISOString();
        }
        const remMsg = removedExpirations.length
          ? `Removed ${removedExpirations.length} old ${item.name} ${removedExpirations.length === 1 ? 'date' : 'dates'}`
          : `Cleared old ${item.name}`;
        const countSuffix = nextAfterToss !== null ? ` (now ${formatAmount(nextAfterToss)})` : '';
        return {
          ok: true,
          location,
          actionContext: { kind: 'toss' },
          reply: `${remMsg} on ${locTitle}${countSuffix}`,
          undoSnapshot: {
            kind: 'inventory',
            locationId: location.id,
            itemId: item.id,
            prevSlot: slotBefore,
            prevLastCheckedAt,
            removedExpirations,
          },
        };
      }
    }

    if (effectiveOut && !expDateHit && fullness === null) {
      const clearedForOut = existingItemExps
        .filter((e) => !removedExpirations.some((r) => r.id === e.id))
        .map((e) => ({ ...e }));
      setLocationItemCount(data, location.id, item.id, 0, now);
      const allCleared = [...removedExpirations, ...clearedForOut];
      const clearNote = allCleared.length
        ? ` (cleared ${allCleared.length} old ${allCleared.length === 1 ? 'date' : 'dates'})`
        : '';
      return {
        ok: true,
        location,
        actionContext: { kind: 'out' },
        reply: `Marked ${locTitle} • ${item.name} as OUT (0)${clearNote}`,
        undoSnapshot: {
          kind: 'inventory',
          locationId: location.id,
          itemId: item.id,
          prevSlot: slotBefore,
          prevLastCheckedAt,
          removedExpirations: allCleared,
        },
      };
    }

    if (isNeedPhrase && !expDateHit && fullness === null) {
      if (isRoughSnackItem(item)) {
        const wantAlmostOut = /\b(?:almost\s+out|low)\b/.test(normLower);
        const wantHalf = /\bhalf\b/.test(normLower);
        const targetVal = wantAlmostOut ? 0.25 : wantHalf ? 0.5 : 0.25;
        setLocationItemCount(data, location.id, item.id, targetVal, now);
        return {
          ok: true,
          location,
          actionContext: { kind: 'need', priority: 'next' },
          reply: `Updated ${locTitle} • ${item.name} (${formatAmount(targetVal, 'rough')})`,
          undoSnapshot: { kind: 'inventory', locationId: location.id, itemId: item.id, prevSlot: slotBefore, prevLastCheckedAt },
        };
      }
      // Scrub ONLY the first matched item alias (e.g. "half" in "14 needs half" or "14 half is low")
      let scrubbedForLevel = normalizedText;
      if (matchedAlias) {
        scrubbedForLevel = scrubbedForLevel.replace(
          new RegExp(`(^|[^a-z0-9%])${escapeRegExp(matchedAlias)}(?=$|[^a-z0-9%])`, 'i'),
          '$1 '
        );
      }
      scrubbedForLevel = scrubbedForLevel.replace(/\bhalf\s+(?:and|&|n)\s+half\b/gi, ' ');
      const saysLow = /\b(?:low(?:\s+on)?|running\s+low|almost\s+out|half)\b/.test(scrubbedForLevel);
      const targetVal = explicitQty !== null ? explicitQty : saysLow ? 0.5 : 0;
      const clearedForNeedOut =
        targetVal === 0
          ? existingItemExps
              .filter((e) => !removedExpirations.some((r) => r.id === e.id))
              .map((e) => ({ ...e }))
          : [];
      setLocationItemCount(data, location.id, item.id, targetVal, now);
      const allCleared = [...removedExpirations, ...clearedForNeedOut];
      const clearNote = allCleared.length
        ? ` (cleared ${allCleared.length} old ${allCleared.length === 1 ? 'date' : 'dates'})`
        : '';
      return {
        ok: true,
        location,
        actionContext: { kind: 'need', priority: 'next' },
        reply:
          targetVal === 0
            ? `Marked ${locTitle} • ${item.name} as OUT (0)${clearNote}`
            : `Updated ${locTitle} • ${item.name} to ${formatAmount(targetVal)} (Low)`,
        undoSnapshot: {
          kind: 'inventory',
          locationId: location.id,
          itemId: item.id,
          prevSlot: slotBefore,
          prevLastCheckedAt,
          removedExpirations: allCleared,
        },
      };
    }

    let nextCount = slotBefore.activeCount;
    if (isRoughSnackItem(item)) {
      if (/\balmost\s+out\b/.test(normLower)) nextCount = 0.25;
      else if (/\bhalf(?:\s+full)?\b/.test(normLower) || fullness === '1/2') nextCount = 0.5;
      else if (fullness === '1/4') nextCount = 0.25;
      else if (fullness === 'Full' || fullness === '3/4' || isReplaceVerb) nextCount = 1;
      else if (effectiveOut) nextCount = 0;
      else nextCount = slotBefore.activeCount !== null ? slotBefore.activeCount : 1;
    } else if (explicitQty !== null) {
      nextCount =
        effectiveAdd && slotBefore.activeCount !== null
          ? Math.round((slotBefore.activeCount + explicitQty) * 10) / 10
          : explicitQty;
    } else if (effectiveAdd) {
      const addAmt = fullness === '1/2' || fullness === '1/4' ? 0.5 : 1;
      nextCount =
        slotBefore.activeCount !== null && slotBefore.activeCount > 0
          ? Math.round((slotBefore.activeCount + addAmt) * 10) / 10
          : fullness === '1/2' || fullness === '1/4'
          ? 0.5
          : Math.max(1, slotBefore.activeTarget);
    } else if (fullness === '1/2' || fullness === '1/4') {
      nextCount = 0.5;
    } else if (fullness === 'Full' || fullness === '3/4' || isReplaceVerb) {
      nextCount = Math.max(1, slotBefore.activeTarget);
    } else if (isObservationPhrase) {
      if (slotBefore.activeCount === null || slotBefore.activeCount === 0) {
        nextCount = Math.max(1, slotBefore.activeTarget);
      }
    } else {
      nextCount = Math.max(1, slotBefore.activeTarget);
    }

    setLocationItemCount(data, location.id, item.id, nextCount, now);

    let addedExp = null;
    if (expDateHit) {
      const expQty = explicitQty !== null && Number.isInteger(explicitQty) && explicitQty > 0 ? explicitQty : 1;
      const expFullness = fullness || (isReplaceVerb || effectiveAdd ? 'Full' : null);
      addedExp = addLocationExpiration(
        data,
        location.id,
        item.id,
        expDateHit.dateStr,
        expQty,
        expFullness,
        now
      );
    }

    const updatedStatus = getItemStockStatus(ensureInventorySlot(location, item), item);
    const statusLabel = isRoughSnackItem(item)
      ? formatAmount(nextCount, 'rough')
      : updatedStatus === 'low'
      ? 'Low'
      : updatedStatus === 'out'
      ? 'OUT'
      : 'Fine';
    const actionWord = expDateHit ? 'Logged' : effectiveAdd ? 'Added to' : isReplaceVerb ? 'Replaced' : 'Updated';
    const expSummary = addedExp
      ? ` • Exp ${formatLocalDate(addedExp.date)}${addedExp.fullness ? ` (${addedExp.fullness})` : ''}`
      : '';
    const tossedSuffix = removedExpirations.length ? ` (cleared ${removedExpirations.length} old date)` : '';

    return {
      ok: true,
      location,
      actionContext: { kind: effectiveAdd ? 'add' : 'restock' },
      reply: `${actionWord} ${locTitle} • ${item.name} (${formatAmount(nextCount)} — ${statusLabel})${expSummary}${tossedSuffix}`,
      undoSnapshot: {
        kind: 'inventory',
        locationId: location.id,
        itemId: item.id,
        prevSlot: slotBefore,
        prevLastCheckedAt,
        addedExpirationId: addedExp ? addedExp.id : null,
        removedExpirations,
      },
    };
  }

  // 5. Weekly / group espresso & powders check phrasing (e.g. "espresso and powders good on 16")
  if (
    /\b(?:espresso|powders?|coffee\s+supplies|weekly\s+coffee)\b/.test(normLower) &&
    /\b(?:ok|fine|good|done|checked|stocked|full)\b/.test(normLower)
  ) {
    const prevSlots = {};
    for (const it of data.items || []) {
      if (isChecklistSupplyItem(it) && isEspressoOrPowderItem(it) && location.inventory?.[it.id]) {
        prevSlots[it.id] = { ...location.inventory[it.id] };
      }
    }
    const prevLastCheckedAt = location.lastCheckedAt;
    const checkedIds = checkAllWeeklyEspressoSupplies(data, location.id, now);
    if (checkedIds.length > 0) {
      return {
        ok: true,
        location,
        reply: `Checked ${checkedIds.length} espresso & powder ${checkedIds.length === 1 ? 'item' : 'items'} on ${locTitle}`,
        undoSnapshot: {
          kind: 'multi_inventory',
          locationId: location.id,
          itemIds: checkedIds,
          prevSlots,
          prevLastCheckedAt,
        },
      };
    }
  }

  // 6. Fallback: if user typed "need/needs X", save cleanly as a floor Reminder
  if (/\b(?:needs?|needed|needing|bring|low(?:\s+on)?|out|missing|running\s+out)\b/.test(normLower)) {
    const priority = detectUrgencyInText(normLower);
    let remText = stripFloorFromNote(
      text.replace(/\b(?:i\s+need|we\s+need|needs?|needed|needing)\b/i, ''),
      floorHit.matchedText
    )
      .replace(/\b(?:needed\s+now|can\s+wait|next\s+run|now|urgent|asap)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!remText) remText = text;
    const rem = addFloorReminder(data, location.id, remText, priority, now);
    return {
      ok: true,
      location,
      reply: `Saved note on ${locTitle}: "${rem.text}" (${getUrgencyMeta(priority).label})`,
      undoSnapshot: { kind: 'reminder_add', locationId: location.id, reminderId: rem.id },
    };
  }

  return {
    ok: false,
    message: `Saw ${locTitle}, but didn't recognize which item in "${text}". Try "replaced whole milk in ${location.name}" or "remind ${location.name} check tea".`,
  };
}

function applySingleUndoSnapshot(data, snap) {
  if (!snap) return false;
  if (snap.kind === 'batch') {
    for (let i = snap.items.length - 1; i >= 0; i--) {
      applySingleUndoSnapshot(data, snap.items[i]);
    }
    return true;
  }
  if (snap.kind === 'fully_out') {
    data.fullyOutOfStockItemIds = Array.isArray(snap.prevList) ? [...snap.prevList] : [];
    return true;
  }
  if (snap.kind === 'note_add') {
    deleteNote(data, snap.noteId);
    return true;
  }
  if (snap.kind === 'note_delete') {
    if (!Array.isArray(data.notes)) data.notes = [];
    if (snap.note && !data.notes.some((n) => n.id === snap.note.id)) {
      data.notes.unshift({ ...snap.note });
    }
    return true;
  }
  if (snap.kind === 'note_toggle') {
    const note = (data.notes || []).find((n) => n.id === snap.noteId);
    if (note) {
      note.done = Boolean(snap.prevDone);
      note.doneAt = snap.prevDoneAt || null;
    }
    return true;
  }
  if (snap.kind === 'item' || snap.kind === 'reminder') {
    return undoBringLineDelivered(data, snap);
  }

  const location = data.locations.find((l) => l.id === snap.locationId);
  if (!location) return false;

  if (snap.kind === 'inventory') {
    location.inventory[snap.itemId] = { ...snap.prevSlot };
    location.lastCheckedAt = snap.prevLastCheckedAt;
    if (Array.isArray(snap.prevEnabledItemIds)) {
      location.enabledItemIds = [...snap.prevEnabledItemIds];
    }
    if (Array.isArray(snap.prevDisabledItemIds)) {
      location.disabledItemIds = [...snap.prevDisabledItemIds];
    }
    if (snap.addedExpirationId) {
      deleteLocationExpiration(data, snap.locationId, snap.addedExpirationId);
    }
    if (Array.isArray(snap.removedExpirations) && snap.removedExpirations.length) {
      if (!Array.isArray(location.expirations)) location.expirations = [];
      for (const exp of snap.removedExpirations) {
        location.expirations.push({ ...exp });
      }
      location.expirations.sort((a, b) => a.date.localeCompare(b.date));
    }
  } else if (snap.kind === 'multi_inventory') {
    location.lastCheckedAt = snap.prevLastCheckedAt;
    for (const itemId of snap.itemIds || []) {
      if (snap.prevSlots?.[itemId]) {
        location.inventory[itemId] = { ...snap.prevSlots[itemId] };
      } else {
        delete location.inventory[itemId];
      }
    }
  } else if (snap.kind === 'reminder_add') {
    deleteFloorReminder(data, snap.locationId, snap.reminderId);
  } else if (snap.kind === 'reminder_restore') {
    if (!Array.isArray(location.reminders)) location.reminders = [];
    if (snap.reminder && !location.reminders.some((r) => r.id === snap.reminder.id)) {
      location.reminders.unshift({ ...snap.reminder });
    }
  } else if (snap.kind === 'exp_add') {
    if (snap.expirationId) deleteLocationExpiration(data, snap.locationId, snap.expirationId);
  } else if (snap.kind === 'exp_delete') {
    if (snap.expiration) {
      if (!Array.isArray(location.expirations)) location.expirations = [];
      if (!location.expirations.some((e) => e.id === snap.expiration.id)) {
        location.expirations.push({ ...snap.expiration });
        location.expirations.sort((a, b) => a.date.localeCompare(b.date));
      }
    }
  } else if (snap.kind === 'multi_reminders') {
    for (const prev of snap.prevStates || []) {
      const rem = location.reminders?.find((r) => r.id === prev.id);
      if (rem) {
        rem.done = prev.done;
        rem.doneAt = prev.doneAt;
      }
    }
  } else if (snap.kind === 'cleaning') {
    if (!data.cleaning) data.cleaning = {};
    data.cleaning[snap.locationId] = { ...snap.prevEntry };
  }
  return true;
}

export function undoBatchAction(data, snapshot) {
  return applySingleUndoSnapshot(data, snapshot);
}

/**
 * Records an undoable action in `data.actionHistory` (kept up to 40 entries)
 * so the user can undo accidental changes later from Settings > Recent Changes (Undo).
 */
export function recordActionHistory(data, label, undoSnapshot, now = new Date(), { linkedQuickLogId = null } = {}) {
  if (!data || !undoSnapshot) return null;
  if (!Array.isArray(data.actionHistory)) data.actionHistory = [];
  const entry = {
    id: generateId('hist'),
    label: String(label || 'Changed item').slice(0, 140),
    createdAt: now.toISOString(),
    undoSnapshot,
    undone: false,
    linkedQuickLogId,
  };
  data.actionHistory.unshift(entry);
  if (data.actionHistory.length > 40) {
    data.actionHistory.length = 40;
  }
  return entry;
}

export function undoHistoryEntry(data, historyId) {
  const entry = (data?.actionHistory || []).find((h) => h.id === historyId);
  if (!entry || entry.undone || !entry.undoSnapshot) return { ok: false, entry: null };
  const ok = applySingleUndoSnapshot(data, entry.undoSnapshot);
  if (ok) {
    entry.undone = true;
    if (entry.linkedQuickLogId) {
      const q = (data.quickLog || []).find((x) => x.id === entry.linkedQuickLogId);
      if (q) q.undone = true;
    }
  }
  return { ok, entry };
}

export function clearActionHistory(data) {
  if (!data) return;
  data.actionHistory = [];
}

/**
 * Non-mutating live preview for the Quick Log composer sheet.
 * Clones `data` safely and returns `{ ok, message, items: [{ text, tone, badge }] }`
 * so the user sees the EXACT updates before tapping Send.
 */
export function previewQuickLogCommand(
  data,
  rawText,
  now = new Date(),
  { defaultLocationId = null } = {}
) {
  const text = String(rawText || '').trim();
  if (!text) return { ok: false, empty: true, message: '', items: [] };
  const clone = JSON.parse(JSON.stringify(data));
  const res = applyQuickLogCommand(clone, text, now, { defaultLocationId, forceLargeQty: true });
  if (!res.ok) {
    return { ok: false, empty: false, message: res.message || 'Could not understand that yet.', items: [] };
  }
  const parts = Array.isArray(res.replies) && res.replies.length
    ? res.replies
    : [String(res.message || '').trim()].filter(Boolean);
  const items = parts.map((p) => {
    const low = p.toLowerCase();
    let tone = 'blue';
    let badge = 'Update';
    if (low.includes('out everywhere') || low.includes('fully out')) {
      tone = 'purple';
      badge = 'Out all';
    } else if (low.includes('out (0)')) {
      tone = 'purple';
      badge = 'OUT (0)';
    } else if (low.includes('needed now')) {
      tone = 'red';
      badge = 'Now';
    } else if (low.includes('next run')) {
      tone = 'orange';
      badge = 'Next run';
    } else if (low.includes('can wait')) {
      tone = 'blue';
      badge = 'Wait';
    } else if (low.startsWith('saved note')) {
      tone = 'blue';
      badge = 'Note';
    } else if (low.includes('exp ')) {
      tone = 'blue';
      badge = '+ Date';
    } else if (low.includes('low')) {
      tone = 'orange';
      badge = 'Low';
    } else if (low.includes('fine') || low.includes('stocked') || low.includes('replaced')) {
      tone = 'green';
      badge = 'Done';
    }
    return { text: p, tone, badge };
  });
  return { ok: true, empty: false, message: res.message, items };
}

/**
 * Parses natural phrases typed/dictated into Quick Log (100% offline).
 * Supports multi-item sentences, dictation/typo tolerance, throwing out expired dates,
 * optional open-floor defaultLocationId, large-quantity confirmation guard, and full Undo.
 */
export function applyQuickLogCommand(
  data,
  rawText,
  now = new Date(),
  { defaultLocationId = null, forceLargeQty = false } = {}
) {
  const text = String(rawText || '').trim();
  if (!text) {
    return {
      ok: false,
      message: 'Type a quick note first — e.g. "replaced whole milk in 27" or "added oat milk to 16".',
    };
  }

  if (!Array.isArray(data.quickLog)) data.quickLog = [];

  // Notes shortcut (works WITH or WITHOUT a floor number — keeps full sentence intact!)
  const noteLeadMatch = /^(?:add\s+(?:a\s+)?notes?|notes?|write\s+down|jot(?:\s+down)?)(?:\s*[:\-]\s*|\s+)(.+)$/i.exec(text);
  if (noteLeadMatch) {
    const rawBody = noteLeadMatch[1].trim();
    const floorHit = findFloorInQuickText(data.locations, rawBody, null);
    let cleanBody = rawBody;
    let locId = null;
    let locLabel = '';
    if (floorHit) {
      locId = floorHit.location.id;
      locLabel = formatLocationTitle(floorHit.location);
      const stripped = stripFloorFromNote(rawBody, floorHit.matchedText)
        .replace(/^[:\-,\s]+/, '')
        .trim();
      if (stripped) cleanBody = stripped;
    } else if (defaultLocationId) {
      const defLoc = data.locations.find((l) => l.id === defaultLocationId);
      if (defLoc) {
        locId = defLoc.id;
        locLabel = formatLocationTitle(defLoc);
        const strippedHere = rawBody.replace(/^here\b[:\-,\s]*/i, '').trim();
        if (strippedHere) cleanBody = strippedHere;
      }
    }
    const savedNote = addNote(data, cleanBody, { locationId: locId }, now);
    if (savedNote) {
      const reply = locLabel
        ? `Saved note for ${locLabel}: "${savedNote.text}"`
        : `Saved note: "${savedNote.text}"`;
      const undoSnapshot = { kind: 'note_add', noteId: savedNote.id };
      const logEntry = {
        id: generateId('qlog'),
        text,
        reply,
        locationId: locId,
        createdAt: now.toISOString(),
        undoSnapshot,
        undone: false,
      };
      data.quickLog.unshift(logEntry);
      if (data.quickLog.length > 12) data.quickLog.length = 12;
      recordActionHistory(data, `Quick Log: ${reply}`, undoSnapshot, now, { linkedQuickLogId: logEntry.id });
      return { ok: true, message: reply, entry: logEntry };
    }
  }

  // Building-wide "fully out of stock" / "back in stock" shortcut (no floor number required!)
  const lowWhole = normalizeDictationText(text);
  const asksFullyOut = /\b(?:fully\s+out(?:\s+of\s+stock)?|completely\s+out(?:\s+of\s+stock)?|out\s+of\s+stock\s+everywhere|out\s+everywhere|no\s+more\s+.+\s+anywhere)\b/.test(lowWhole);
  const asksBackIn = /\b(?:back\s+in\s+stock|in\s+stock\s+again|no\s+longer\s+out)\b/.test(lowWhole);
  if (asksFullyOut || asksBackIn) {
    const globalItemHit = findItemInQuickText(data.items, text);
    if (globalItemHit) {
      const targetOut = asksFullyOut && !asksBackIn;
      const { undoSnapshot } = setItemFullyOutOfStock(data, globalItemHit.item.id, targetOut);
      const summary = getFullyOutOfStockSummary(data, globalItemHit.item.id, now);
      const reply = targetOut
        ? `Marked ${globalItemHit.item.name} fully out of stock (${summary?.missingFloors.length || 0} missing).`
        : `${globalItemHit.item.name} marked back in stock.`;
      const logEntry = {
        id: generateId('qlog'),
        text,
        reply,
        locationId: null,
        createdAt: now.toISOString(),
        undoSnapshot,
        undone: false,
      };
      data.quickLog.unshift(logEntry);
      if (data.quickLog.length > 12) data.quickLog.length = 12;
      recordActionHistory(data, `Quick Log: ${reply}`, undoSnapshot, now, { linkedQuickLogId: logEntry.id });
      return { ok: true, message: reply, entry: logEntry };
    }
  }

  const clauses = splitQuickLogClauses(text, now, data.items);

  // Propagate shared trailing urgency on lists like "need cups and lids now" or "cups and lids can wait"
  for (let i = 0; i < clauses.length; i++) {
    const cLow = clauses[i].toLowerCase();
    const startsGroup =
      /\b(?:needs?|needed)\b/.test(cLow) &&
      !/\b(?:now|urgent|asap|can\s+wait|later|whenever)\b/.test(cLow);
    if (!startsGroup) continue;
    for (let k = i + 1; k < clauses.length; k++) {
      const kLow = clauses[k].toLowerCase();
      if (/\b(?:replaced|added|filled|tossed|threw|remind|morning|last\s*run|needs?|needed)\b/.test(kLow)) {
        break;
      }
      if (/\b(?:needed\s+now|now|urgent|asap)\b/.test(kLow)) {
        for (let m = i; m < k; m++) clauses[m] = `${clauses[m]} now`;
        break;
      }
      if (/\b(?:can\s+wait|later|whenever)\b/.test(kLow)) {
        for (let m = i; m < k; m++) clauses[m] = `${clauses[m]} can wait`;
        break;
      }
    }
  }
  let contextLocation = defaultLocationId
    ? data.locations.find((l) => l.id === defaultLocationId) || null
    : null;

  // Pre-scan clause list for any floor if first clause doesn't specify one and no defaultLocationId
  if (!contextLocation) {
    const firstExp = parseNaturalExpirationDate(text, now);
    const anyFloor = findFloorInQuickText(data.locations, text, firstExp);
    if (anyFloor) contextLocation = anyFloor.location;
  }

  const appliedSnapshots = [];
  const replies = [];
  let primaryLocationId = contextLocation?.id || null;
  let contextAction = null;

  for (const clause of clauses) {
    const res = processSingleQuickClause(data, clause, now, {
      contextLocation,
      contextAction,
      forceLargeQty,
    });
    if (res.needsConfirm) {
      // Roll back earlier clauses in this batch so Confirm retries cleanly from scratch
      for (let i = appliedSnapshots.length - 1; i >= 0; i--) {
        applySingleUndoSnapshot(data, appliedSnapshots[i]);
      }
      return {
        ok: false,
        needsConfirm: true,
        confirmMessage: res.confirmMessage,
        pendingText: text,
      };
    }

    if (!res.ok) {
      // Roll back earlier clauses in this batch if any part failed
      for (let i = appliedSnapshots.length - 1; i >= 0; i--) {
        applySingleUndoSnapshot(data, appliedSnapshots[i]);
      }
      return res;
    }

    if (res.location) {
      contextLocation = res.location;
      primaryLocationId = res.location.id;
    }
    if (res.actionContext) {
      contextAction = res.actionContext;
    }
    if (!res.isFloorContextOnly && res.undoSnapshot) {
      appliedSnapshots.push(res.undoSnapshot);
      replies.push(res.reply);
    }
  }

  if (appliedSnapshots.length === 0) {
    return {
      ok: false,
      message: 'Tell me what changed on that floor — e.g. "replaced whole milk" or "need cups now".',
    };
  }

  const finalReply = replies.length === 1 ? `${replies[0]}.` : replies.join(' • ');
  const batchSnapshot =
    appliedSnapshots.length === 1
      ? appliedSnapshots[0]
      : { kind: 'batch', items: appliedSnapshots };

  const logEntry = {
    id: generateId('qlog'),
    text,
    reply: finalReply,
    locationId: primaryLocationId,
    createdAt: now.toISOString(),
    undoSnapshot: batchSnapshot,
    undone: false,
  };
  data.quickLog.unshift(logEntry);
  if (data.quickLog.length > 12) {
    data.quickLog.length = 12;
  }
  recordActionHistory(data, `Quick Log: ${finalReply}`, batchSnapshot, now, { linkedQuickLogId: logEntry.id });

  return { ok: true, message: finalReply, replies, entry: logEntry };
}

export function undoQuickLogEntry(data, logId) {
  const entry = (data.quickLog || []).find((q) => q.id === logId);
  if (!entry || entry.undone || !entry.undoSnapshot) return false;
  const ok = applySingleUndoSnapshot(data, entry.undoSnapshot);
  if (ok) {
    entry.undone = true;
    const h = (data.actionHistory || []).find((x) => x.linkedQuickLogId === logId);
    if (h) h.undone = true;
  }
  return ok;
}
