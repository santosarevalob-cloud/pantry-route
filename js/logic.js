import {
  classifyExpiration,
  getLocalDateString,
  getLocalWeekKey,
  isDailyCleanDone,
  isWeeklyCleanDone,
  parseLocalDateString,
} from './dates.js';
import {
  BRING_TIMINGS,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
} from './seed-data.js';

export function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

/**
 * Displays a floor name cleanly (e.g. "27" -> "Floor 27"), without duplicating "Floor".
 * Storage rooms (future) keep their own name directly.
 * @param {{ kind?: string, name: string }} location
 */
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

/**
 * Checks whether an item is active on a specific floor/location.
 * Espresso bean categories are automatically hidden if the floor has no espresso.
 */
export function isItemEnabledOnLocation(location, item, categoryMap) {
  if (!location || !item) return false;
  if (Array.isArray(location.disabledItemIds) && location.disabledItemIds.includes(item.id)) {
    return false;
  }
  const category = categoryMap instanceof Map
    ? categoryMap.get(item.categoryId)
    : categoryMap?.[item.categoryId];

  if (category?.requiresEspresso && !location.hasEspresso) {
    return false;
  }
  return true;
}

/**
 * Returns normalized per-floor, per-item count, target, and low level.
 * Note: count starts as null ("not counted yet"), never 0.
 */
export function getLocationItemEntry(location, item) {
  const raw = location?.inventory?.[item.id];
  let count = null;
  if (raw && raw.count !== null && raw.count !== undefined && raw.count !== '') {
    const parsed = Number(raw.count);
    if (Number.isFinite(parsed) && parsed >= 0) {
      count = Math.floor(parsed);
    }
  }

  const fallbackTarget = Number.isFinite(Number(item?.defaultTarget))
    ? Math.max(0, Math.floor(Number(item.defaultTarget)))
    : DEFAULT_TARGET_COUNT;

  const fallbackLow = Number.isFinite(Number(item?.defaultLowAt))
    ? Math.max(0, Math.floor(Number(item.defaultLowAt)))
    : DEFAULT_LOW_LEVEL;

  const target = raw && raw.target !== undefined && raw.target !== null && Number.isFinite(Number(raw.target))
    ? Math.max(0, Math.floor(Number(raw.target)))
    : fallbackTarget;

  const lowAt = raw && raw.lowAt !== undefined && raw.lowAt !== null && Number.isFinite(Number(raw.lowAt))
    ? Math.max(0, Math.floor(Number(raw.lowAt)))
    : fallbackLow;

  return { count, target, lowAt };
}

/**
 * Classifies current stock level for a single floor item.
 * @returns {'uncounted' | 'out' | 'low' | 'ok'}
 */
export function getItemStockStatus(entry) {
  if (entry.count === null) return 'uncounted';
  if (entry.count === 0) return 'out';
  if (entry.count <= entry.lowAt) return 'low';
  return 'ok';
}

/**
 * Calculates all active alerts dynamically from current data and local time.
 * Only active floors and enabled items are included.
 */
export function computeAlerts(data, now = new Date()) {
  const categoryMap = buildCategoryMap(data.categories);
  const itemMap = buildItemMap(data.items);
  const expiringSoonDays = data.settings?.expiringSoonDays ?? 2;

  const expired = [];
  const expiringSoon = [];
  const out = [];
  const low = [];
  const countsByLocation = {};

  for (const location of data.locations || []) {
    if (!location.active) continue;

    let locationAlertCount = 0;

    // 1. Stock count alerts (Out and Low)
    for (const item of data.items || []) {
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
      const entry = getLocationItemEntry(location, item);
      const status = getItemStockStatus(entry);

      if (status === 'out') {
        out.push({
          type: 'out',
          location,
          item,
          entry,
        });
        locationAlertCount += 1;
      } else if (status === 'low') {
        low.push({
          type: 'low',
          location,
          item,
          entry,
        });
        locationAlertCount += 1;
      }
    }

    // 2. Expiration date alerts (Expired and Expiring soon)
    for (const exp of location.expirations || []) {
      const item = itemMap.get(exp.itemId);
      if (!item || !item.tracksExpiration) continue;
      if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;

      const classification = classifyExpiration(exp.date, expiringSoonDays, now);
      if (!classification) continue;

      if (classification.status === 'expired') {
        expired.push({
          type: 'expired',
          location,
          item,
          expiration: exp,
          ...classification,
        });
        locationAlertCount += 1;
      } else if (classification.status === 'expiring_soon') {
        expiringSoon.push({
          type: 'expiring_soon',
          location,
          item,
          expiration: exp,
          ...classification,
        });
        locationAlertCount += 1;
      }
    }

    countsByLocation[location.id] = locationAlertCount;
  }

  expired.sort((a, b) => a.daysLeft - b.daysLeft);
  expiringSoon.sort((a, b) => a.daysLeft - b.daysLeft);

  const totalCount = expired.length + expiringSoon.length + out.length + low.length;

  return {
    expired,
    expiringSoon,
    out,
    low,
    countsByLocation,
    totalCount,
  };
}

export function makeBringKey(locationId, itemId) {
  return `${locationId}::${itemId}`;
}

/**
 * Builds the Bring List grouped by Morning, Midday, and Last run.
 * Includes active floors and enabled items that are Out or Low and need > 0.
 */
export function computeBringList(data) {
  const categoryMap = buildCategoryMap(data.categories);
  const pickedUpMap = data.bringPickedUp || {};
  const activeLocations = (data.locations || []).filter((loc) => loc.active);

  const groups = BRING_TIMINGS.map((timing) => {
    const totalsByItem = new Map();
    const floorRows = [];

    for (const location of activeLocations) {
      const neededItems = [];

      for (const item of data.items || []) {
        if ((item.bringTiming || 'midday') !== timing.id) continue;
        if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;

        const entry = getLocationItemEntry(location, item);
        const status = getItemStockStatus(entry);
        if (status !== 'out' && status !== 'low') continue;

        const amount = Math.max(0, entry.target - entry.count);
        if (amount <= 0) continue;

        const key = makeBringKey(location.id, item.id);
        const pickedUp = Boolean(pickedUpMap[key]);

        neededItems.push({
          item,
          amount,
          count: entry.count,
          target: entry.target,
          status,
          key,
          pickedUp,
        });

        if (!totalsByItem.has(item.id)) {
          totalsByItem.set(item.id, {
            item,
            totalAmount: 0,
            keys: [],
            pickedUpCount: 0,
          });
        }
        const agg = totalsByItem.get(item.id);
        agg.totalAmount += amount;
        agg.keys.push(key);
        if (pickedUp) agg.pickedUpCount += 1;
      }

      if (neededItems.length > 0) {
        floorRows.push({
          location,
          needsCart: location.needsCart === 'yes',
          items: neededItems,
        });
      }
    }

    // Keep totals in the shared item list order
    const totals = [];
    for (const item of data.items || []) {
      const agg = totalsByItem.get(item.id);
      if (agg) {
        totals.push({
          ...agg,
          allPickedUp: agg.keys.length > 0 && agg.pickedUpCount === agg.keys.length,
          somePickedUp: agg.pickedUpCount > 0 && agg.pickedUpCount < agg.keys.length,
        });
      }
    }

    return {
      id: timing.id,
      label: timing.label,
      totals,
      floors: floorRows,
    };
  });

  let totalLines = 0;
  let remainingLines = 0;
  let pickedUpLines = 0;

  for (const g of groups) {
    for (const f of g.floors) {
      for (const row of f.items) {
        totalLines += 1;
        if (row.pickedUp) pickedUpLines += 1;
        else remainingLines += 1;
      }
    }
  }

  return {
    groups,
    totalLines,
    remainingLines,
    pickedUpLines,
  };
}

/**
 * Updates an item's count on a floor and records lastCheckedAt.
 */
export function setLocationItemCount(data, locationId, itemId, newCount, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const existing = getLocationItemEntry(location, item);
  let normalized = null;
  if (newCount !== null && newCount !== undefined && newCount !== '') {
    const parsed = Math.floor(Number(newCount));
    if (!Number.isFinite(parsed) || parsed < 0) return false;
    normalized = parsed;
  }

  location.inventory[itemId] = {
    count: normalized,
    target: existing.target,
    lowAt: existing.lowAt,
  };
  location.lastCheckedAt = now.toISOString();
  return true;
}

/**
 * Steps count up (+1) or down (-1).
 * From uncounted (null): +1 goes to 1, -1 goes to 0 (quick "out" tap).
 */
export function stepLocationItemCount(data, locationId, itemId, delta, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const existing = getLocationItemEntry(location, item);
  let nextCount;
  if (existing.count === null) {
    nextCount = delta >= 0 ? 1 : 0;
  } else {
    nextCount = Math.max(0, existing.count + delta);
  }

  return setLocationItemCount(data, locationId, itemId, nextCount, now);
}

/**
 * Sets a single item on a floor to its target count.
 */
export function fillItemToTarget(data, locationId, itemId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const existing = getLocationItemEntry(location, item);
  return setLocationItemCount(data, locationId, itemId, existing.target, now);
}

/**
 * Sets every enabled item on a floor to its target count.
 */
export function fillAllLocationItemsToTarget(data, locationId, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return false;

  const categoryMap = buildCategoryMap(data.categories);
  let changed = false;

  for (const item of data.items || []) {
    if (!isItemEnabledOnLocation(location, item, categoryMap)) continue;
    const existing = getLocationItemEntry(location, item);
    location.inventory[item.id] = {
      count: existing.target,
      target: existing.target,
      lowAt: existing.lowAt,
    };
    changed = true;
  }

  if (changed) {
    location.lastCheckedAt = now.toISOString();
  }
  return changed;
}

/**
 * Updates per-floor target and low level for one item.
 */
export function setLocationItemThresholds(data, locationId, itemId, target, lowAt) {
  const location = data.locations.find((loc) => loc.id === locationId);
  const item = data.items.find((it) => it.id === itemId);
  if (!location || !item) return false;

  const existing = getLocationItemEntry(location, item);
  const cleanTarget = Math.max(0, Math.floor(Number(target)));
  const cleanLow = Math.max(0, Math.floor(Number(lowAt)));
  if (!Number.isFinite(cleanTarget) || !Number.isFinite(cleanLow)) return false;

  location.inventory[itemId] = {
    count: existing.count,
    target: cleanTarget,
    lowAt: cleanLow,
  };
  return true;
}

/**
 * Adds an expiration date entry to a floor (sorted soonest first).
 */
export function addLocationExpiration(data, locationId, itemId, dateStr, qty = null, now = new Date()) {
  const location = data.locations.find((loc) => loc.id === locationId);
  if (!location) return null;
  if (!parseLocalDateString(dateStr)) return null;

  let cleanQty = null;
  if (qty !== null && qty !== undefined && qty !== '') {
    const parsed = Math.floor(Number(qty));
    if (Number.isFinite(parsed) && parsed > 0) {
      cleanQty = parsed;
    }
  }

  const entry = {
    id: generateId('exp'),
    itemId,
    date: dateStr.trim(),
    qty: cleanQty,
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

/**
 * Toggles today's daily clean for a floor.
 * Restores previous completion timestamp if unchecked on the same day.
 */
export function toggleDailyClean(data, locationId, now = new Date()) {
  const todayStr = getLocalDateString(now);
  if (!data.cleaning[locationId]) {
    data.cleaning[locationId] = {};
  }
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
  entry.lastDailyDate = todayStr;
  entry.lastDailyAt = now.toISOString();
  return true;
}

/**
 * Toggles this Monday–Sunday week's deep clean for a floor.
 * Restores previous completion timestamp if unchecked within the same week.
 */
export function toggleWeeklyClean(data, locationId, now = new Date()) {
  const weekKey = getLocalWeekKey(now);
  if (!data.cleaning[locationId]) {
    data.cleaning[locationId] = {};
  }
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
