import {
  classifyExpiration,
  getMachineTaskTimerStatus,
  getWorkdayDateString,
  getWorkdayWeekKey,
  isDailyCleanDone,
  isMachineTaskDone,
  isWeeklyCleanDone,
  parseLocalDateString,
  shouldShowFridayReserveRefill,
} from './dates.js';
import {
  BRING_TIMINGS,
  DEFAULT_LEVEL_LOW,
  DEFAULT_LEVEL_TARGET,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
  LEVEL_STEPS,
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
  const isLevel = item?.trackMode === 'level';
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
  };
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
  const lowThreshold = item?.trackMode === 'level' ? Math.min(0.25, entry.activeLowAt) : entry.activeLowAt;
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
 * Computes all alerts dynamically from Active stock, expirations, and machine milk dates.
 * Alerts use Active; Reserve low is tracked in its own separate list (`reserveLow`).
 */
export function computeAlerts(data, now = new Date()) {
  const categoryMap = buildCategoryMap(data.categories);
  const itemMap = buildItemMap(data.items);
  const expiringSoonDays = data.settings?.expiringSoonDays ?? 3;

  const expired = [];
  const expiringSoon = [];
  const out = [];
  const low = [];
  const snoozed = [];
  const reserveLow = [];
  const countsByLocation = {};
  const reserveCountsByLocation = {};

  for (const location of data.locations || []) {
    if (!location.active) continue;

    let locationAlertCount = 0;
    let locationReserveCount = 0;

    for (const item of data.items || []) {
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
      const entry = getLocationItemEntry(location, item);
      const status = getItemStockStatus(entry, item);

      if (status === 'out') {
        out.push({ type: 'out', location, item, entry });
        locationAlertCount += 1;
      } else if (status === 'low') {
        if (isItemAlertSnoozed(entry, now)) {
          snoozed.push({ type: 'low_snoozed', location, item, entry });
        } else {
          low.push({ type: 'low', location, item, entry });
          locationAlertCount += 1;
        }
      }

      const resStatus = getReserveStockStatus(entry, item);
      if (resStatus === 'empty' || resStatus === 'low') {
        reserveLow.push({
          type: 'reserve_low',
          reserveStatus: resStatus,
          location,
          item,
          entry,
        });
        locationReserveCount += 1;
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
    reserveCountsByLocation[location.id] = locationReserveCount;
  }

  expired.sort((a, b) => a.daysLeft - b.daysLeft);
  expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);

  const totalCount = expired.length + expiringSoon.length + out.length + low.length;

  return {
    expired,
    expiringSoon,
    out,
    low,
    snoozed,
    reserveLow,
    countsByLocation,
    reserveCountsByLocation,
    totalCount,
  };
}

/**
 * Computes checklist progress ("9 of 14 checked") and color status for a floor.
 * Colors: 'red' (out/expired), 'orange' (low/expiring/reserve low), 'green' (fine), 'gray' (not counted yet).
 */
export function getLocationStatusSummary(location, items, categoryMap, alerts, now = new Date()) {
  let totalCountable = 0;
  let checkedCount = 0;

  for (const item of items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const entry = getLocationItemEntry(location, item);
    if (entry.alwaysBring) continue;
    totalCountable += 1;
    if (entry.activeCount !== null) checkedCount += 1;
  }

  const hasRed =
    alerts.expired.some((a) => a.location.id === location.id) ||
    alerts.out.some((a) => a.location.id === location.id);

  const hasOrange =
    alerts.expiringSoon.some((a) => a.location.id === location.id) ||
    alerts.low.some((a) => a.location.id === location.id) ||
    alerts.reserveLow.some((a) => a.location.id === location.id);

  let color = 'gray';
  let statusText = 'Not counted yet';

  if (hasRed) {
    color = 'red';
    statusText = 'Needs attention';
  } else if (hasOrange) {
    color = 'orange';
    statusText = 'Low / Expiring';
  } else if (checkedCount > 0) {
    color = 'green';
    statusText = 'Fine';
  }

  // Also check if machine milk expiration or shelf dates exist without active counts
  const alertCount = alerts.countsByLocation[location.id] || 0;
  const reserveAlertCount = alerts.reserveCountsByLocation[location.id] || 0;

  void now;

  return {
    totalCountable,
    checkedCount,
    color,
    statusText,
    alertCount,
    reserveAlertCount,
  };
}

export function makeBringKey(locationId, itemId, kind = 'active') {
  return kind === 'reserve' ? `${locationId}::${itemId}::reserve` : `${locationId}::${itemId}`;
}

/**
 * Builds the Bring List grouped by Morning, Midday, Last run, and Friday reserve refill.
 *
 * Rules:
 * - Active refills pull from that floor's Reserve first, then from the Cart (`fromReserve` + `fromCart`).
 * - Always bring items appear every day in their timing group without counting.
 * - Friday reserve refill shows on Fridays (or every day when setting is turned on) and includes
 *   both items with timing 'friday_reserve' and any floor Reserve needing restock up to its reserveTarget.
 */
export function computeBringList(data, now = new Date()) {
  const categoryMap = buildCategoryMap(data.categories);
  const pickedUpMap = data.bringPickedUp || {};
  const activeLocations = (data.locations || []).filter((loc) => loc.active);
  const showFridayReserve = shouldShowFridayReserveRefill(
    now,
    data.settings?.alwaysShowFridayReserve
  );

  // Initialize timing group buckets
  const groupBuckets = new Map();
  for (const timing of BRING_TIMINGS) {
    if (timing.id === 'friday_reserve' && !showFridayReserve) continue;
    groupBuckets.set(timing.id, {
      id: timing.id,
      label: timing.label,
      totalsByItem: new Map(),
      floorMap: new Map(),
    });
  }

  function addLineToGroup(groupId, location, item, line) {
    const bucket = groupBuckets.get(groupId);
    if (!bucket) return;

    if (!bucket.floorMap.has(location.id)) {
      bucket.floorMap.set(location.id, {
        location,
        needsCart: location.needsCart === 'yes',
        items: [],
      });
    }
    bucket.floorMap.get(location.id).items.push(line);

    if (line.fromCart > 0) {
      if (!bucket.totalsByItem.has(item.id)) {
        bucket.totalsByItem.set(item.id, {
          item,
          totalFromCart: 0,
          keys: [],
          pickedUpCount: 0,
        });
      }
      const agg = bucket.totalsByItem.get(item.id);
      agg.totalFromCart += line.fromCart;
      agg.keys.push(line.key);
      if (line.pickedUp) agg.pickedUpCount += 1;
    }
  }

  for (const location of activeLocations) {
    for (const item of data.items || []) {
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;

      const entry = getLocationItemEntry(location, item);
      const rawTiming = item.bringTiming || 'finishing';
      const timingId =
        rawTiming === 'midday' || rawTiming === 'last_run' ? 'finishing' : rawTiming;
      let reserveConsumed = 0;

      // 1. Always Bring items (appear every day, no counting needed)
      if (entry.alwaysBring) {
        const targetGroup = timingId === 'friday_reserve' && !showFridayReserve ? null : timingId;
        if (targetGroup && groupBuckets.has(targetGroup)) {
          const key = makeBringKey(location.id, item.id, 'active');
          const pickedUp = Boolean(pickedUpMap[key]);
          addLineToGroup(targetGroup, location, item, {
            item,
            key,
            pickedUp,
            status: 'always_bring',
            isAlwaysBring: true,
            isReserveRefill: false,
            fromReserve: 0,
            fromCart: entry.alwaysBringQty,
            totalNeeded: entry.alwaysBringQty,
            activeCount: entry.activeCount,
            activeTarget: entry.activeTarget,
          });
        }
      } else {
        // 2. Active Out or Low items -> take from Reserve first, then Cart
        const status = getItemStockStatus(entry, item);
        if (status === 'out' || status === 'low') {
          const needed = Math.max(0, entry.activeTarget - entry.activeCount);
          if (needed > 0) {
            const availReserve =
              entry.reserveEnabled && entry.reserveCount !== null ? Math.max(0, entry.reserveCount) : 0;
            const fromReserve = Math.min(needed, availReserve);
            const fromCart = Math.max(0, needed - fromReserve);
            reserveConsumed = fromReserve;

            if (groupBuckets.has(timingId)) {
              const key = makeBringKey(location.id, item.id, 'active');
              const pickedUp = Boolean(pickedUpMap[key]);
              addLineToGroup(timingId, location, item, {
                item,
                key,
                pickedUp,
                status,
                isAlwaysBring: false,
                isReserveRefill: false,
                fromReserve,
                fromCart,
                totalNeeded: needed,
                activeCount: entry.activeCount,
                activeTarget: entry.activeTarget,
              });
            }
          }
        }
      }

      // 3. Friday Reserve Refill (restocking floor reserves on Fridays or when setting is ON)
      if (showFridayReserve && entry.reserveEnabled && entry.reserveCount !== null) {
        const remainingReserve = Math.max(0, entry.reserveCount - reserveConsumed);
        const reserveNeeded = Math.max(0, entry.reserveTarget - remainingReserve);
        if (reserveNeeded > 0) {
          const key = makeBringKey(location.id, item.id, 'reserve');
          const pickedUp = Boolean(pickedUpMap[key]);
          addLineToGroup('friday_reserve', location, item, {
            item,
            key,
            pickedUp,
            status: remainingReserve === 0 ? 'empty' : 'low',
            isAlwaysBring: false,
            isReserveRefill: true,
            fromReserve: 0,
            fromCart: reserveNeeded,
            totalNeeded: reserveNeeded,
            reserveCount: remainingReserve,
            reserveTarget: entry.reserveTarget,
          });
        }
      }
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

    const floors = [];
    for (const loc of activeLocations) {
      const row = bucket.floorMap.get(loc.id);
      if (row && row.items.length > 0) {
        floors.push(row);
        for (const line of row.items) {
          totalLines += 1;
          if (line.pickedUp) pickedUpLines += 1;
          else remainingLines += 1;
        }
      }
    }

    groups.push({
      id: bucket.id,
      label: bucket.label,
      totals,
      floors,
    });
  }

  return {
    groups,
    showFridayReserve,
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
  };
  return location.inventory[item.id];
}

export function setLocationItemCount(data, locationId, itemId, newCount, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const slot = ensureInventorySlot(location, item);
  const isLevel = item.trackMode === 'level';
  const allowHalf = Boolean(item.allowHalfSteps) && !isLevel;

  if (newCount === null || newCount === undefined || newCount === '') {
    slot.activeCount = null;
    slot.alertSnoozedWorkday = null;
  } else {
    const parsed = Number(newCount);
    if (!Number.isFinite(parsed) || parsed < 0) return false;
    slot.activeCount = normalizeNumericAmount(parsed, { allowFraction: allowHalf, isLevel });
    // Clear any "skip alert til next day" flag if item hits 0 (OUT) or meets target (Full/Fine)
    const statusAfter = getItemStockStatus(slot, item);
    if (statusAfter === 'out' || statusAfter === 'ok') {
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
  const isLevel = item.trackMode === 'level';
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

  for (const item of data.items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const slot = ensureInventorySlot(location, item);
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
  now = new Date()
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

  const entry = {
    id: generateId('exp'),
    itemId,
    date: dateStr.trim(),
    qty: cleanQty,
    fullness: cleanFullness,
    createdAt: now.toISOString(),
  };

  location.expirations.push(entry);
  location.expirations.sort((a, b) => a.date.localeCompare(b.date));
  return entry;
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
  if (data.lastWorkdayDate === currentWorkdayStr) return false;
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

/**
 * Returns any active machine timers (like 30-min cleaning) on a floor.
 */
export function getFloorRunningTimers(location, now = new Date()) {
  const timers = [];
  for (const machine of location?.machines || []) {
    for (const task of machine.tasks || []) {
      const timer = getMachineTaskTimerStatus(task, now);
      if (timer) {
        timers.push({ machine, task, ...timer });
      }
    }
  }
  return timers;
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
      const timers = getFloorRunningTimers(loc, now);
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
export function getFloorFinishCheck(data, locationId, now = new Date()) {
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
    if (entry.alwaysBring) continue;

    totalCountable += 1;
    if (entry.activeCount === null) uncountedCount += 1;

    if (item.tracksExpiration) {
      totalMilks += 1;
      if (entry.activeCount !== null) countedMilks += 1;
    }
  }

  const runningTimers = getFloorRunningTimers(location, now);
  const reasons = [];

  if (totalMilks > 0 && countedMilks === 0) {
    reasons.push('You have not counted any milk on this floor yet.');
  } else if (uncountedCount > 0) {
    reasons.push(
      `${uncountedCount} of ${totalCountable} items are still "Not counted yet".`
    );
  }

  for (const t of runningTimers) {
    reasons.push(
      t.isReady
        ? `${t.machine.name} "${t.task.name}" timer finished — tap Done in Cleaning when ready.`
        : `${t.machine.name} "${t.task.name}" is still running (${t.remainingMinutes} min left).`
    );
  }

  return {
    needsWarning: reasons.length > 0,
    uncountedCount,
    totalCountable,
    countedMilks,
    totalMilks,
    runningTimers,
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
  { isReserveRefill = false, fromReserve = 0 } = {},
  now = new Date()
) {
  const location = data.locations.find((l) => l.id === locationId);
  const item = data.items.find((i) => i.id === itemId);
  if (!location || !item) return null;

  const slot = ensureInventorySlot(location, item);
  const snapshot = {
    locationId,
    itemId,
    prevSlot: { ...slot },
    prevLastCheckedAt: location.lastCheckedAt,
    key: makeBringKey(locationId, itemId, isReserveRefill ? 'reserve' : 'active'),
    wasPickedUp: Boolean(data.bringPickedUp?.[makeBringKey(locationId, itemId, isReserveRefill ? 'reserve' : 'active')]),
  };

  if (isReserveRefill) {
    slot.reserveEnabled = true;
    slot.reserveCount = slot.reserveTarget;
  } else {
    slot.activeCount = slot.activeTarget;
    slot.alertSnoozedWorkday = null;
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
  location.inventory[snapshot.itemId] = { ...snapshot.prevSlot };
  location.lastCheckedAt = snapshot.prevLastCheckedAt;
  if (snapshot.wasPickedUp) {
    if (!data.bringPickedUp) data.bringPickedUp = {};
    data.bringPickedUp[snapshot.key] = true;
  }
  return true;
}
