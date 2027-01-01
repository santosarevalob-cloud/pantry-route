import { APP_VERSION, DATA_VERSION } from './version.js';
import { getLocalDateString, getWorkdayDateString } from './dates.js';
import {
  BRING_TIMINGS,
  DEFAULT_LEVEL_LOW,
  DEFAULT_LEVEL_TARGET,
  DEFAULT_LOW_LEVEL,
  DEFAULT_TARGET_COUNT,
  FLAVIA_POD_ITEM_IDS,
  FLOOR_27_BACK_DISABLED_ITEM_IDS,
  FLOOR_27_FRONT_DISABLED_ITEM_IDS,
  NESPRESSO_POD_ITEM_IDS,
  NIO_SUPPLY_ITEM_IDS,
  SNACK_ITEM_IDS,
  createInitialData,
  createLocation,
  createMachine,
  createSeedCategories,
  createSeedItems,
  createSeedMachineTypes,
  getStarterFloorPresets,
} from './seed-data.js';

const DB_NAME = 'PantryRouteDB';
const DB_VERSION = 1;
const STORE_NAME = 'appState';
const PRIMARY_KEY = 'primary';
const SAFETY_KEY = 'restoreSafetyCopy';

const LS_PRIMARY_KEY = 'pantry_route_primary_v1';
const LS_SAFETY_KEY = 'pantry_route_restore_safety_v1';

const VALID_TIMINGS = new Set(BRING_TIMINGS.map((t) => t.id));
const VALID_CART_VALUES = new Set(['yes', 'no', 'unsure']);
const VALID_SCHEDULES = new Set(['daily', 'twice_daily', 'weekly']);

function deepClone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

function normalizeNullableNumber(val, isLevel = false, allowHalf = false) {
  if (val === null || val === undefined || val === '') return null;
  const parsed = Number(val);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  if (isLevel) return Math.round(Math.min(1, parsed) * 4) / 4;
  if (allowHalf) return Math.round(parsed * 2) / 2;
  return Math.floor(parsed);
}

/**
 * Upgrades v1 (or earlier) saved data into the v2 shape without losing
 * any user-entered counts, expiration dates, floors, items, notes, cleaning logs,
 * or contacts.
 */
function upgradeFromV1ToV2(input) {
  const seedCats = createSeedCategories();
  const seedItems = createSeedItems();
  const seedItemById = new Map(seedItems.map((it) => [it.id, it]));
  const nioSet = new Set(NIO_SUPPLY_ITEM_IDS);

  // 1. Settings: update old default expiringSoonDays (2 -> 3) unless customized
  if (!input.settings || typeof input.settings !== 'object') {
    input.settings = {};
  }
  if (input.settings.expiringSoonDays === 2 || input.settings.expiringSoonDays === undefined) {
    input.settings.expiringSoonDays = 3;
  }
  if (input.settings.alwaysShowFridayReserve === undefined) {
    input.settings.alwaysShowFridayReserve = false;
  }

  // 2. Machine types
  if (!Array.isArray(input.machineTypes) || input.machineTypes.length === 0) {
    input.machineTypes = createSeedMachineTypes();
  }

  // 3. Categories: keep existing, update machine-required flags, add missing v2 categories
  const existingCats = Array.isArray(input.categories) ? input.categories : [];
  const existingCatIds = new Set(existingCats.map((c) => c.id));
  const machineReqCats = new Set(['cat-powders', 'cat-espresso', 'cat-ground-coffee', 'cat-pods', 'cat-water']);

  for (const cat of existingCats) {
    if (cat.requiresMachine === undefined) {
      cat.requiresMachine = machineReqCats.has(cat.id) || Boolean(cat.requiresEspresso);
    }
  }
  for (const seedCat of seedCats) {
    if (!existingCatIds.has(seedCat.id)) {
      existingCats.push(seedCat);
    }
  }
  input.categories = existingCats;

  // 4. Items: preserve custom/edited items, upgrade unmodified v1 starter items, add new v2 items
  const existingItems = Array.isArray(input.items) ? input.items : [];
  let remappedOtherPodsToFlavia = false;

  const upgradedItems = existingItems.map((it) => {
    // If the user left "Other Pods" as an unedited v1 example, map it to Flavia Packets
    if (it.id === 'item-other-pods' && it.isExample === true) {
      remappedOtherPodsToFlavia = true;
      return { ...seedItemById.get('item-flavia-packets') };
    }

    const seedMatch = seedItemById.get(it.id);
    if (seedMatch && it.isExample === true) {
      return {
        ...seedMatch,
        defaultTarget: Number.isFinite(Number(it.defaultTarget))
          ? Number(it.defaultTarget)
          : seedMatch.defaultTarget,
        defaultLowAt: Number.isFinite(Number(it.defaultLowAt))
          ? Number(it.defaultLowAt)
          : seedMatch.defaultLowAt,
      };
    }

    // Custom or already-edited v1 item: preserve name/unit/category intact
    const isMilkCat = it.categoryId === 'cat-milk' || Boolean(it.tracksExpiration);
    return {
      ...it,
      trackMode: it.trackMode === 'level' ? 'level' : 'count',
      allowHalfSteps: it.allowHalfSteps !== undefined ? Boolean(it.allowHalfSteps) : isMilkCat,
      requiresMachine:
        it.requiresMachine !== undefined ? Boolean(it.requiresMachine) : machineReqCats.has(it.categoryId),
    };
  });

  const presentItemIds = new Set(upgradedItems.map((it) => it.id));
  for (const seedItem of seedItems) {
    if (!presentItemIds.has(seedItem.id)) {
      upgradedItems.push(seedItem);
    }
  }
  input.items = upgradedItems;

  const itemById = new Map(upgradedItems.map((it) => [it.id, it]));

  // 5. Locations: preserve user floors, counts, expirations, notes; attach v2 machines & inventory shape
  if (Array.isArray(input.locations)) {
    input.locations = input.locations.map((loc) => {
      const nextLoc = { ...loc };

      // Remap item-other-pods -> item-flavia-packets if we converted that example item
      if (remappedOtherPodsToFlavia) {
        if (Array.isArray(nextLoc.disabledItemIds)) {
          nextLoc.disabledItemIds = nextLoc.disabledItemIds.map((id) =>
            id === 'item-other-pods' ? 'item-flavia-packets' : id
          );
        }
        if (nextLoc.inventory && nextLoc.inventory['item-other-pods'] && !nextLoc.inventory['item-flavia-packets']) {
          nextLoc.inventory['item-flavia-packets'] = nextLoc.inventory['item-other-pods'];
          delete nextLoc.inventory['item-other-pods'];
        }
        if (Array.isArray(nextLoc.expirations)) {
          nextLoc.expirations = nextLoc.expirations.map((e) =>
            e.itemId === 'item-other-pods' ? { ...e, itemId: 'item-flavia-packets' } : e
          );
        }
      }

      // Convert v1 inventory { count, target, lowAt } -> v2 Active + Reserve + AlwaysBring
      const convertedInv = {};
      if (nextLoc.inventory && typeof nextLoc.inventory === 'object') {
        for (const [itemId, entry] of Object.entries(nextLoc.inventory)) {
          if (!entry || typeof entry !== 'object') continue;
          const itemDef = itemById.get(itemId);
          const isLevel = itemDef?.trackMode === 'level';
          const allowHalf = Boolean(itemDef?.allowHalfSteps) && !isLevel;

          const activeCount = normalizeNullableNumber(
            entry.activeCount !== undefined ? entry.activeCount : entry.count,
            isLevel,
            allowHalf
          );
          const activeTarget = Number.isFinite(Number(entry.activeTarget ?? entry.target))
            ? Number(entry.activeTarget ?? entry.target)
            : isLevel
            ? DEFAULT_LEVEL_TARGET
            : DEFAULT_TARGET_COUNT;
          const activeLowAt = Number.isFinite(Number(entry.activeLowAt ?? entry.lowAt))
            ? Number(entry.activeLowAt ?? entry.lowAt)
            : isLevel
            ? DEFAULT_LEVEL_LOW
            : DEFAULT_LOW_LEVEL;

          convertedInv[itemId] = {
            activeCount,
            activeTarget,
            activeLowAt,
            reserveEnabled: Boolean(entry.reserveEnabled),
            reserveCount: normalizeNullableNumber(entry.reserveCount, isLevel, allowHalf),
            reserveTarget: Number.isFinite(Number(entry.reserveTarget))
              ? Number(entry.reserveTarget)
              : isLevel
              ? DEFAULT_LEVEL_TARGET
              : DEFAULT_TARGET_COUNT,
            reserveLowAt: Number.isFinite(Number(entry.reserveLowAt))
              ? Number(entry.reserveLowAt)
              : isLevel
              ? DEFAULT_LEVEL_LOW
              : DEFAULT_LOW_LEVEL,
            alwaysBring: Boolean(entry.alwaysBring),
            alwaysBringQty: Number.isFinite(Number(entry.alwaysBringQty)) ? Number(entry.alwaysBringQty) : 1,
          };
        }
      }

      // Attach starter machines if floor has no machines array yet
      if (!Array.isArray(nextLoc.machines)) {
        const preset = getStarterFloorPresets(nextLoc.id);
        let machines = preset.machines.map((m) => createMachine(m));

        // Respect explicit v1 hasEspresso === false if user turned off espresso on that floor
        if (loc.hasEspresso === false) {
          machines = machines.filter(
            (m) => m.typeId !== 'mt-lacimbali' && m.typeId !== 'mt-dejong' && m.typeId !== 'mt-nio'
          );
        }

        // Preserve any v1 machineName or espressoBrand text the user had already typed
        const v1MachineName = typeof loc.machineName === 'string' ? loc.machineName.trim() : '';
        const v1Brand = typeof loc.espressoBrand === 'string' ? loc.espressoBrand.trim() : '';
        if (v1MachineName || v1Brand) {
          if (machines.length > 0) {
            const noteLine = [v1MachineName && `Machine: ${v1MachineName}`, v1Brand && `Brand: ${v1Brand}`]
              .filter(Boolean)
              .join(' • ');
            machines[0].notes = machines[0].notes ? `${machines[0].notes}\n${noteLine}` : noteLine;
            machines[0].confirmed = true;
          } else {
            machines.push(
              createMachine({
                id: `mach-v1-${nextLoc.id}`,
                name: v1MachineName || 'Coffee machine',
                typeId: 'mt-lacimbali',
                confirmed: true,
                notes: v1Brand ? `Brand: ${v1Brand}` : '',
                usedItemIds: [],
              })
            );
          }
        }

        nextLoc.machines = machines;

        // Preload floor 2140 note only if user didn't already write notes there
        if ((!nextLoc.notes || !nextLoc.notes.trim()) && preset.notes) {
          nextLoc.notes = preset.notes;
        }

        // Apply Always Bring on 13 & 14 for uncounted NIO supplies
        if (nextLoc.id === 'loc-13' || nextLoc.id === 'loc-14') {
          for (const itemId of nioSet) {
            const existingSlot = convertedInv[itemId];
            if (!existingSlot) {
              convertedInv[itemId] = {
                activeCount: null,
                activeTarget: DEFAULT_TARGET_COUNT,
                activeLowAt: DEFAULT_LOW_LEVEL,
                reserveEnabled: false,
                reserveCount: null,
                reserveTarget: DEFAULT_TARGET_COUNT,
                reserveLowAt: DEFAULT_LOW_LEVEL,
                alwaysBring: true,
                alwaysBringQty: 1,
              };
            } else if (existingSlot.activeCount === null) {
              existingSlot.alwaysBring = true;
            }
          }
        }
      }

      nextLoc.inventory = convertedInv;
      return nextLoc;
    });
  }

  return input;
}

const MILK_STARTER_IDS = new Set([
  'item-whole-milk',
  'item-2pct-milk',
  'item-skim-milk',
  'item-oat-milk',
  'item-almond-milk',
  'item-soy-milk',
  'item-coconut-milk',
  'item-half-and-half',
]);

/**
 * Upgrades v2 data to v3: sets Milk starter defaults to target 1 and low <= 0.5
 * unless the user already customized them.
 */
function upgradeFromV2ToV3(input) {
  if (Array.isArray(input.items)) {
    for (const it of input.items) {
      if (MILK_STARTER_IDS.has(it.id) && it.defaultTarget === 2 && it.defaultLowAt === 1) {
        it.defaultTarget = 1;
        it.defaultLowAt = 0.5;
      }
    }
  }
  if (Array.isArray(input.locations)) {
    for (const loc of input.locations) {
      if (!loc.inventory || typeof loc.inventory !== 'object') continue;
      for (const milkId of MILK_STARTER_IDS) {
        const slot = loc.inventory[milkId];
        if (slot && slot.activeCount === null && slot.activeTarget === 2 && slot.activeLowAt === 1) {
          slot.activeTarget = 1;
          slot.activeLowAt = 0.5;
        }
      }
    }
  }
  return input;
}

/**
 * Upgrades v3 data to v4:
 * - Maps legacy bring timings ('midday', 'last_run') to 'finishing' (12:00 PM run).
 * - Adds per-floor daily run tracking (`floorRuns`) and 2-run / timer fields on machine tasks.
 */
function upgradeFromV3ToV4(input) {
  if (Array.isArray(input.items)) {
    for (const it of input.items) {
      if (it.bringTiming === 'midday' || it.bringTiming === 'last_run') {
        it.bringTiming = 'finishing';
      }
    }
  }
  if (!input.floorRuns || typeof input.floorRuns !== 'object') {
    input.floorRuns = {};
  }
  if (Array.isArray(input.locations)) {
    for (const loc of input.locations) {
      for (const m of loc.machines || []) {
        for (const t of m.tasks || []) {
          if (t.schedule === 'twice_daily' && t.lastDoneAt && t.lastDoneDate) {
            const dt = new Date(t.lastDoneAt);
            const mins = Number.isFinite(dt.getTime()) ? dt.getHours() * 60 + dt.getMinutes() : 0;
            if (mins < 11 * 60 + 30) {
              t.lastDoneMorningDate = t.lastDoneMorningDate || t.lastDoneDate;
            } else {
              t.lastDoneFinishingDate = t.lastDoneFinishingDate || t.lastDoneDate;
            }
          }
        }
      }
    }
  }
  return input;
}

/**
 * Upgrades v4 data to v5:
 * - Tracks `lastWorkdayDate` (rolls at 3:00 PM local time for next-day prep).
 * - Adds `alertSnoozedWorkday` on floor inventory entries so half-full milks can skip until next day.
 */
function upgradeFromV4ToV5(input) {
  if (typeof input.lastWorkdayDate !== 'string') {
    input.lastWorkdayDate = getWorkdayDateString(new Date());
  }
  return input;
}

/**
 * Upgrades v5 data to v6:
 * - Adds weekly fruit check for Floors 27 & 28 (`hasFruitCheck`).
 * - Adds clean 30m floor timer on Floor 27 without showing specific machine brands.
 * - Converts non-milk legacy low/out counts to color-coded checklist status (`now` | `next` | `wait` | `ok`).
 * - Migrates machine Morning/Finishing/timer state into `cleaning[locId]` and initializes `reminders: []`.
 */
function upgradeFromV5ToV6(input) {
  const now = new Date();
  const workdayStr = getWorkdayDateString(now);
  const itemsById = new Map((input.items || []).map((it) => [it.id, it]));

  if (!input.cleaning || typeof input.cleaning !== 'object') {
    input.cleaning = {};
  }

  for (const loc of input.locations || []) {
    if (loc.hasFruitCheck === undefined) {
      loc.hasFruitCheck = loc.id === 'loc-27' || loc.id === 'loc-28';
    }
    if (loc.cleanTimerMinutes === undefined && loc.id === 'loc-27') {
      loc.cleanTimerMinutes = 30;
    }
    if (!Array.isArray(loc.reminders)) {
      loc.reminders = [];
    }

    // Carry forward any previous machine cleaning completion or running 30m timer cleanly
    if (!input.cleaning[loc.id]) input.cleaning[loc.id] = {};
    const cEntry = input.cleaning[loc.id];
    for (const m of loc.machines || []) {
      for (const t of m.tasks || []) {
        if (t.startedAt && !cEntry.timerStartedAt) {
          cEntry.timerStartedAt = t.startedAt;
        }
        if (t.lastDoneMorningDate && !cEntry.lastMorningDate) {
          cEntry.lastMorningDate = t.lastDoneMorningDate;
          cEntry.lastMorningAt = t.lastDoneAt || null;
        }
        if (t.lastDoneFinishingDate && !cEntry.lastFinishingDate) {
          cEntry.lastFinishingDate = t.lastDoneFinishingDate;
          cEntry.lastFinishingAt = t.lastDoneAt || null;
        }
      }
    }

    // Upgrade existing non-milk counts into clean checklist priority flags
    if (loc.inventory && typeof loc.inventory === 'object') {
      for (const [itemId, entry] of Object.entries(loc.inventory)) {
        if (!entry || typeof entry !== 'object') continue;
        const itemDef = itemsById.get(itemId);
        if (itemDef && !itemDef.tracksExpiration && entry.checkStatus === undefined) {
          const cnt = entry.activeCount !== undefined ? entry.activeCount : entry.count;
          if (cnt === 0) {
            entry.checkStatus = 'now';
          } else if (cnt !== null && cnt !== undefined) {
            const lowAt = itemDef.trackMode === 'level' ? 0.25 : Number(entry.activeLowAt ?? entry.lowAt ?? 1);
            if (Number(cnt) <= lowAt) {
              entry.checkStatus = 'next';
            } else {
              entry.checkStatus = 'ok';
              entry.checkedWorkday = workdayStr;
            }
          }
        }
      }
    }
  }
  return input;
}

/**
 * Upgrades v6 data to v7:
 * - Adds Skim milk (enabled only on 2130 by default) and Coconut milk (enabled only on 2140 by default)
 *   while keeping them available to toggle ON for any other floor later.
 * - Sets Espresso & Powders schedule defaults ('last_run' for 13 & 14; 'weekly' for 16, 17, 19).
 */
function upgradeFromV6ToV7(input) {
  const seedItems = createSeedItems();
  if (!Array.isArray(input.items)) input.items = [];
  const presentIds = new Set(input.items.map((it) => it.id));

  for (const [id, afterId] of [
    ['item-skim-milk', 'item-2pct-milk'],
    ['item-coconut-milk', 'item-soy-milk'],
  ]) {
    if (presentIds.has(id)) continue;
    const def = seedItems.find((it) => it.id === id);
    if (!def) continue;
    const idxAfter = input.items.findIndex((it) => it.id === afterId);
    if (idxAfter >= 0) {
      input.items.splice(idxAfter + 1, 0, { ...def });
    } else {
      input.items.push({ ...def });
    }
    presentIds.add(id);
  }

  for (const loc of input.locations || []) {
    if (!Array.isArray(loc.disabledItemIds)) loc.disabledItemIds = [];
    if (!Array.isArray(loc.enabledItemIds)) loc.enabledItemIds = [];

    if (
      loc.id !== 'loc-21-2130' &&
      !loc.enabledItemIds.includes('item-skim-milk') &&
      !loc.disabledItemIds.includes('item-skim-milk')
    ) {
      loc.disabledItemIds.push('item-skim-milk');
    }
    if (
      loc.id !== 'loc-21-2140' &&
      !loc.enabledItemIds.includes('item-coconut-milk') &&
      !loc.disabledItemIds.includes('item-coconut-milk')
    ) {
      loc.disabledItemIds.push('item-coconut-milk');
    }

    if (loc.espressoPowderSchedule === undefined) {
      if (loc.id === 'loc-13' || loc.id === 'loc-14') {
        loc.espressoPowderSchedule = 'last_run';
      } else if (loc.id === 'loc-16' || loc.id === 'loc-17' || loc.id === 'loc-19') {
        loc.espressoPowderSchedule = 'weekly';
      } else {
        loc.espressoPowderSchedule = 'daily';
      }
    }
  }

  return input;
}

/**
 * Upgrades v7 data to v8:
 * - Adds Snacks category and 10 snack items (enabled ONLY on 21 - Room 2130 by default).
 * - Splits Floor 27 into "27 - Front" (keeps loc-27 data, fruit check, 30m timer, pods/cups/sugar/milk)
 *   and "27 - Back" (loc-27-back, Compass Emblem espresso only, no CO2/pods/Flavia/powders).
 */
function upgradeFromV7ToV8(input) {
  const seedCats = createSeedCategories();
  const seedItems = createSeedItems();

  if (!Array.isArray(input.categories)) input.categories = [];
  if (!input.categories.some((c) => c.id === 'cat-snacks')) {
    const snacksCat = seedCats.find((c) => c.id === 'cat-snacks');
    if (snacksCat) input.categories.push({ ...snacksCat });
  }

  if (!Array.isArray(input.items)) input.items = [];
  const presentItemIds = new Set(input.items.map((it) => it.id));
  for (const snackId of SNACK_ITEM_IDS) {
    if (presentItemIds.has(snackId)) continue;
    const def = seedItems.find((it) => it.id === snackId);
    if (def) {
      input.items.push({ ...def });
      presentItemIds.add(snackId);
    }
  }

  if (!Array.isArray(input.locations)) input.locations = [];
  const f27Idx = input.locations.findIndex((l) => l.id === 'loc-27');
  const hasBack = input.locations.some((l) => l.id === 'loc-27-back');

  if (f27Idx >= 0) {
    const f27Front = input.locations[f27Idx];
    const trimmedName = String(f27Front.name || '').trim();
    if (trimmedName === '27' || /^floor\s*27$/i.test(trimmedName)) {
      f27Front.name = '27 - Front';
    }
    if (!Array.isArray(f27Front.disabledItemIds)) f27Front.disabledItemIds = [];
    if (!Array.isArray(f27Front.enabledItemIds)) f27Front.enabledItemIds = [];

    if (!hasBack) {
      // Split old combined Floor 27: Front keeps Nespresso/pods/cups/sugar/fruits/milk
      for (const id of FLOOR_27_FRONT_DISABLED_ITEM_IDS) {
        f27Front.enabledItemIds = f27Front.enabledItemIds.filter((x) => x !== id);
        if (!f27Front.disabledItemIds.includes(id)) f27Front.disabledItemIds.push(id);
      }
      if (Array.isArray(f27Front.machines) && f27Front.machines.length > 1) {
        f27Front.machines = f27Front.machines.filter((m) => m.id !== 'mach-27-2');
      }

      const backPreset = getStarterFloorPresets('loc-27-back');
      const backDisabled = Array.from(
        new Set([
          ...FLOOR_27_BACK_DISABLED_ITEM_IDS,
          'item-skim-milk',
          'item-coconut-milk',
          ...SNACK_ITEM_IDS,
        ])
      );
      const f27Back = createLocation({
        id: 'loc-27-back',
        name: '27 - Back',
        active: f27Front.active !== undefined ? Boolean(f27Front.active) : true,
        needsCart: f27Front.needsCart || 'unsure',
        hasFruitCheck: false,
        cleanTimerMinutes: 0,
        espressoPowderSchedule: backPreset.espressoPowderSchedule || 'last_run',
        disabledItemIds: backDisabled,
        machines: backPreset.machines,
        notes: backPreset.notes,
        inventory: backPreset.inventory,
      });
      input.locations.splice(f27Idx + 1, 0, f27Back);
    }
  }

  for (const loc of input.locations) {
    if (!Array.isArray(loc.disabledItemIds)) loc.disabledItemIds = [];
    if (!Array.isArray(loc.enabledItemIds)) loc.enabledItemIds = [];
    if (loc.id !== 'loc-21-2130') {
      for (const snackId of SNACK_ITEM_IDS) {
        if (!loc.enabledItemIds.includes(snackId) && !loc.disabledItemIds.includes(snackId)) {
          loc.disabledItemIds.push(snackId);
        }
      }
    }
  }

  return input;
}

/**
 * Upgrades v8 data to v9:
 * - Tracks `flaggedWorkday` so "Can wait" items auto-promote to "Needed next run" after 1 day.
 * - Supports optional `milkAlertPriority` overrides and `photoDataUrl` snapshots on milk dates.
 * - Clears legacy floor clean timers (`cleanTimerMinutes = 0`) since cleaning checklist & 30m timer were removed.
 */
function upgradeFromV8ToV9(input) {
  const workdayStr = getWorkdayDateString(new Date());
  for (const loc of input.locations || []) {
    loc.cleanTimerMinutes = 0;
    if (loc.inventory && typeof loc.inventory === 'object') {
      for (const entry of Object.values(loc.inventory)) {
        if (!entry || typeof entry !== 'object') continue;
        if (
          (entry.checkStatus === 'now' || entry.checkStatus === 'next' || entry.checkStatus === 'wait') &&
          !entry.flaggedWorkday
        ) {
          entry.flaggedWorkday = workdayStr;
        }
      }
    }
    for (const rem of loc.reminders || []) {
      if (!rem.done && rem.priority === 'wait' && !rem.flaggedWorkday) {
        rem.flaggedWorkday = workdayStr;
      }
    }
  }
  return input;
}

/**
 * Upgrades v9 data to v10:
 * - Removes weekly fruit check flags across all floors.
 * - Hides Supplies (stirrers, cups, lids, sleeves) on Floor 27 - Front by default.
 */
function upgradeFromV9ToV10(input) {
  const suppliesIds = ['item-stirrers', 'item-cups', 'item-lids', 'item-sleeves'];
  for (const loc of input.locations || []) {
    loc.hasFruitCheck = false;
    if (loc.id === 'loc-27') {
      if (!Array.isArray(loc.disabledItemIds)) loc.disabledItemIds = [];
      if (!Array.isArray(loc.enabledItemIds)) loc.enabledItemIds = [];
      for (const sid of suppliesIds) {
        if (!loc.disabledItemIds.includes(sid)) loc.disabledItemIds.push(sid);
      }
      loc.enabledItemIds = loc.enabledItemIds.filter((id) => !suppliesIds.includes(id));
    }
  }
  return input;
}

/**
 * Upgrades v10 data to v11:
 * - Removes reserve stock tracking across all floors (preserves all active counts, dates, and settings).
 * - Adds `fullyOutOfStockItemIds` list for items marked fully out of stock everywhere.
 */
function upgradeFromV10ToV11(input) {
  if (!Array.isArray(input.fullyOutOfStockItemIds)) {
    input.fullyOutOfStockItemIds = [];
  }
  if (input.settings && typeof input.settings === 'object') {
    input.settings.alwaysShowFridayReserve = false;
  }
  for (const loc of input.locations || []) {
    if (loc.inventory && typeof loc.inventory === 'object') {
      for (const entry of Object.values(loc.inventory)) {
        if (!entry || typeof entry !== 'object') continue;
        entry.reserveEnabled = false;
        entry.reserveCount = null;
      }
    }
  }
  return input;
}

/**
 * Upgrades v11 data to v12:
 * - Converts the 10 snacks to rough levels (Full / Half / Almost out / Out) with expiration dates.
 * - Replaces generic Flavia/Nespresso placeholders with the 9 Flavia (3x3) and 12 Nespresso flavors.
 * - Preserves all existing counts, milk dates, notes, reminders, contacts, and floor setups.
 */
function upgradeFromV11ToV12(input) {
  const seedItems = createSeedItems();
  const seedById = new Map(seedItems.map((it) => [it.id, it]));
  const snackSet = new Set(SNACK_ITEM_IDS);

  if (!Array.isArray(input.items)) input.items = [];
  const nextItems = [];
  let insertedFlavia = false;
  let insertedNespresso = false;

  for (const it of input.items) {
    if (!it || typeof it !== 'object') continue;
    if (it.id === 'item-flavia-packets') {
      if (!insertedFlavia) {
        insertedFlavia = true;
        for (const fid of FLAVIA_POD_ITEM_IDS) {
          if (seedById.has(fid) && !nextItems.some((x) => x.id === fid)) {
            nextItems.push({ ...seedById.get(fid) });
          }
        }
      }
      continue;
    }
    if (it.id === 'item-nespresso-pods') {
      if (!insertedNespresso) {
        insertedNespresso = true;
        for (const nid of NESPRESSO_POD_ITEM_IDS) {
          if (seedById.has(nid) && !nextItems.some((x) => x.id === nid)) {
            nextItems.push({ ...seedById.get(nid) });
          }
        }
      }
      continue;
    }
    if (snackSet.has(it.id)) {
      nextItems.push({
        ...it,
        trackMode: 'rough',
        allowHalfSteps: false,
        tracksExpiration: true,
        defaultTarget: 1,
        defaultLowAt: 0.25,
      });
      continue;
    }
    nextItems.push(it);
  }

  for (const fid of FLAVIA_POD_ITEM_IDS) {
    if (seedById.has(fid) && !nextItems.some((x) => x.id === fid)) {
      nextItems.push({ ...seedById.get(fid) });
    }
  }
  for (const nid of NESPRESSO_POD_ITEM_IDS) {
    if (seedById.has(nid) && !nextItems.some((x) => x.id === nid)) {
      nextItems.push({ ...seedById.get(nid) });
    }
  }
  input.items = nextItems;

  const expandPodIds = (ids) => {
    if (!Array.isArray(ids)) return [];
    const out = [];
    for (const id of ids) {
      if (id === 'item-flavia-packets') out.push(...FLAVIA_POD_ITEM_IDS);
      else if (id === 'item-nespresso-pods') out.push(...NESPRESSO_POD_ITEM_IDS);
      else out.push(id);
    }
    return Array.from(new Set(out));
  };

  if (Array.isArray(input.machineTypes)) {
    for (const mt of input.machineTypes) {
      if (!mt || typeof mt !== 'object') continue;
      mt.defaultItemIds = expandPodIds(mt.defaultItemIds);
      if (mt.id === 'mt-flavia') {
        for (const fid of FLAVIA_POD_ITEM_IDS) {
          if (!mt.defaultItemIds.includes(fid)) mt.defaultItemIds.push(fid);
        }
      } else if (mt.id === 'mt-nespresso') {
        for (const nid of NESPRESSO_POD_ITEM_IDS) {
          if (!mt.defaultItemIds.includes(nid)) mt.defaultItemIds.push(nid);
        }
      }
    }
  }

  for (const loc of input.locations || []) {
    if (Array.isArray(loc.machines)) {
      for (const m of loc.machines) {
        if (!m || typeof m !== 'object') continue;
        m.usedItemIds = expandPodIds(m.usedItemIds);
        if (m.typeId === 'mt-flavia') {
          for (const fid of FLAVIA_POD_ITEM_IDS) {
            if (!m.usedItemIds.includes(fid)) m.usedItemIds.push(fid);
          }
        } else if (m.typeId === 'mt-nespresso') {
          for (const nid of NESPRESSO_POD_ITEM_IDS) {
            if (!m.usedItemIds.includes(nid)) m.usedItemIds.push(nid);
          }
        }
      }
    }
    loc.disabledItemIds = expandPodIds(loc.disabledItemIds);
    loc.enabledItemIds = expandPodIds(loc.enabledItemIds);
    if (loc.inventory && typeof loc.inventory === 'object') {
      for (const snackId of SNACK_ITEM_IDS) {
        const entry = loc.inventory[snackId];
        if (!entry || typeof entry !== 'object') continue;
        entry.activeTarget = 1;
        entry.activeLowAt = 0.25;
      }
    }
  }

  return input;
}

/**
 * Upgrades v12 data to v13:
 * - Adds Flavia Cocoa Bliss to items, machine types, and Flavia machines (keeps off non-Flavia floors).
 * - Adds `actionHistory` list (last 40 changes) for Settings > Recent Changes (Undo).
 */
function upgradeFromV12ToV13(input) {
  const seedItems = createSeedItems();
  const cocoa = seedItems.find((it) => it.id === 'item-flavia-cocoa-bliss');
  if (!Array.isArray(input.items)) input.items = [];
  if (cocoa && !input.items.some((it) => it.id === cocoa.id)) {
    const ebIdx = input.items.findIndex((it) => it.id === 'item-flavia-bright-english-breakfast');
    if (ebIdx >= 0) input.items.splice(ebIdx + 1, 0, { ...cocoa });
    else input.items.push({ ...cocoa });
  }
  if (Array.isArray(input.machineTypes)) {
    for (const mt of input.machineTypes) {
      if (mt?.id === 'mt-flavia') {
        if (!Array.isArray(mt.defaultItemIds)) mt.defaultItemIds = [];
        if (!mt.defaultItemIds.includes('item-flavia-cocoa-bliss')) {
          mt.defaultItemIds.push('item-flavia-cocoa-bliss');
        }
      }
    }
  }
  for (const loc of input.locations || []) {
    if (Array.isArray(loc.machines)) {
      for (const m of loc.machines) {
        if (m?.typeId === 'mt-flavia') {
          if (!Array.isArray(m.usedItemIds)) m.usedItemIds = [];
          if (!m.usedItemIds.includes('item-flavia-cocoa-bliss')) {
            m.usedItemIds.push('item-flavia-cocoa-bliss');
          }
        }
      }
    }
    if (loc.id === 'loc-27' || loc.id === 'loc-27-back') {
      if (!Array.isArray(loc.disabledItemIds)) loc.disabledItemIds = [];
      if (!loc.disabledItemIds.includes('item-flavia-cocoa-bliss')) {
        loc.disabledItemIds.push('item-flavia-cocoa-bliss');
      }
      if (Array.isArray(loc.enabledItemIds)) {
        loc.enabledItemIds = loc.enabledItemIds.filter((id) => id !== 'item-flavia-cocoa-bliss');
      }
    }
  }
  if (!Array.isArray(input.actionHistory)) {
    input.actionHistory = [];
  }
  return input;
}

/**
 * Upgrades v13 data to v14:
 * - Adds `Straws` (item-straws), enabled only on 21 - Room 2100 by default (auto-enables via Quick Log elsewhere).
 * - Adds `notes` array for general & floor-tagged notes.
 * - Turns on `settings.minimalFloorView` by default (chat-first view; reversible in Settings).
 */
function upgradeFromV13ToV14(input) {
  const seedItems = createSeedItems();
  const straws = seedItems.find((it) => it.id === 'item-straws');
  if (!Array.isArray(input.items)) input.items = [];
  if (straws && !input.items.some((it) => it.id === straws.id)) {
    const sleevesIdx = input.items.findIndex((it) => it.id === 'item-sleeves');
    if (sleevesIdx >= 0) input.items.splice(sleevesIdx + 1, 0, { ...straws });
    else input.items.push({ ...straws });
  }
  for (const loc of input.locations || []) {
    if (!Array.isArray(loc.disabledItemIds)) loc.disabledItemIds = [];
    if (!Array.isArray(loc.enabledItemIds)) loc.enabledItemIds = [];
    if (
      loc.id !== 'loc-21-2100' &&
      !loc.enabledItemIds.includes('item-straws') &&
      !loc.disabledItemIds.includes('item-straws')
    ) {
      loc.disabledItemIds.push('item-straws');
    }
  }
  if (!input.settings || typeof input.settings !== 'object') {
    input.settings = {};
  }
  if (input.settings.minimalFloorView === undefined) {
    input.settings.minimalFloorView = true;
  }
  if (!Array.isArray(input.notes)) {
    input.notes = [];
  }
  return input;
}

/**
 * Upgrades v14 data to v15:
 * - Defaults `settings.themeMode` to `'dark'` (user can switch to Light or Auto in Settings).
 */
function upgradeFromV14ToV15(input) {
  if (!input.settings || typeof input.settings !== 'object') {
    input.settings = {};
  }
  if (
    input.settings.themeMode !== 'dark' &&
    input.settings.themeMode !== 'light' &&
    input.settings.themeMode !== 'auto'
  ) {
    input.settings.themeMode = 'dark';
  }
  return input;
}

/**
 * Upgrades and normalizes saved data from any older DATA_VERSION to v15.
 */
export function migrateData(raw) {
  if (!raw || typeof raw !== 'object') {
    return createInitialData();
  }

  let input = deepClone(raw);
  const version = Number.isFinite(Number(input.dataVersion)) ? Number(input.dataVersion) : 1;

  if (version < 2) {
    input = upgradeFromV1ToV2(input);
  }
  if (version < 3) {
    input = upgradeFromV2ToV3(input);
  }
  if (version < 4) {
    input = upgradeFromV3ToV4(input);
  }
  if (version < 5) {
    input = upgradeFromV4ToV5(input);
  }
  if (version < 6) {
    input = upgradeFromV5ToV6(input);
  }
  if (version < 7) {
    input = upgradeFromV6ToV7(input);
  }
  if (version < 8) {
    input = upgradeFromV7ToV8(input);
  }
  if (version < 9) {
    input = upgradeFromV8ToV9(input);
  }
  if (version < 10) {
    input = upgradeFromV9ToV10(input);
  }
  if (version < 11) {
    input = upgradeFromV10ToV11(input);
  }
  if (version < 12) {
    input = upgradeFromV11ToV12(input);
  }
  if (version < 13) {
    input = upgradeFromV12ToV13(input);
  }
  if (version < 14) {
    input = upgradeFromV13ToV14(input);
  }
  if (version < 15) {
    input = upgradeFromV14ToV15(input);
  }

  const base = createInitialData();

  const expiringSoonDays = Number.isFinite(Number(input.settings?.expiringSoonDays))
    ? Math.max(0, Math.floor(Number(input.settings.expiringSoonDays)))
    : base.settings.expiringSoonDays;

  const machineTypes = Array.isArray(input.machineTypes)
    ? input.machineTypes
        .filter((mt) => mt && typeof mt.id === 'string' && typeof mt.name === 'string')
        .map((mt) => ({
          id: mt.id,
          name: mt.name.trim() || 'Machine',
          defaultItemIds: Array.isArray(mt.defaultItemIds)
            ? mt.defaultItemIds.filter((id) => typeof id === 'string')
            : [],
        }))
    : base.machineTypes;

  const categories = Array.isArray(input.categories)
    ? input.categories
        .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({
          id: c.id,
          name: c.name.trim() || 'Category',
          requiresMachine: Boolean(c.requiresMachine || c.requiresEspresso),
          requiresEspresso: Boolean(c.requiresEspresso),
        }))
    : base.categories;

  const items = Array.isArray(input.items)
    ? input.items
        .filter((it) => it && typeof it.id === 'string' && typeof it.name === 'string')
        .map((it) => {
          const trackMode =
            it.trackMode === 'rough'
              ? 'rough'
              : it.trackMode === 'level'
              ? 'level'
              : 'count';
          const isFractionMode = trackMode === 'level' || trackMode === 'rough';
          return {
            id: it.id,
            name: it.name.trim() || 'Item',
            categoryId:
              typeof it.categoryId === 'string'
                ? it.categoryId
                : categories[0]?.id || 'cat-supplies',
            podBrand:
              it.podBrand === 'flavia' || it.podBrand === 'nespresso' ? it.podBrand : null,
            unit: typeof it.unit === 'string' ? it.unit.trim() : 'units',
            trackMode,
            allowHalfSteps: trackMode === 'count' && Boolean(it.allowHalfSteps),
            tracksExpiration: Boolean(it.tracksExpiration) || trackMode === 'rough',
            requiresMachine: Boolean(it.requiresMachine),
            bringTiming: VALID_TIMINGS.has(it.bringTiming)
              ? it.bringTiming
              : it.bringTiming === 'midday' || it.bringTiming === 'last_run'
              ? 'finishing'
              : 'finishing',
            defaultTarget: Number.isFinite(Number(it.defaultTarget))
              ? Math.max(0, Number(it.defaultTarget))
              : isFractionMode
              ? DEFAULT_LEVEL_TARGET
              : DEFAULT_TARGET_COUNT,
            defaultLowAt: Number.isFinite(Number(it.defaultLowAt))
              ? Math.max(0, Number(it.defaultLowAt))
              : isFractionMode
              ? DEFAULT_LEVEL_LOW
              : DEFAULT_LOW_LEVEL,
            isExample: Boolean(it.isExample),
          };
        })
    : base.items;

  const itemMap = new Map(items.map((it) => [it.id, it]));

  const locations = Array.isArray(input.locations)
    ? input.locations
        .filter((loc) => loc && typeof loc.id === 'string' && typeof loc.name === 'string')
        .map((loc) => {
          const machines = Array.isArray(loc.machines)
            ? loc.machines
                .filter((m) => m && typeof m.id === 'string' && typeof m.name === 'string')
                .map((m) =>
                  createMachine({
                    id: m.id,
                    name: m.name.trim() || 'Machine',
                    typeId: typeof m.typeId === 'string' ? m.typeId : machineTypes[0]?.id || 'mt-nespresso',
                    confirmed: Boolean(m.confirmed),
                    notes: typeof m.notes === 'string' ? m.notes : '',
                    milkLevelPct:
                      m.milkLevelPct !== null &&
                      m.milkLevelPct !== undefined &&
                      m.milkLevelPct !== '' &&
                      Number.isFinite(Number(m.milkLevelPct))
                        ? Math.min(100, Math.max(0, Math.round(Number(m.milkLevelPct))))
                        : null,
                    milkExpirationDate:
                      typeof m.milkExpirationDate === 'string' && m.milkExpirationDate.trim()
                        ? m.milkExpirationDate.trim()
                        : null,
                    usedItemIds: Array.isArray(m.usedItemIds)
                      ? m.usedItemIds.filter((id) => typeof id === 'string')
                      : [],
                    tasks: Array.isArray(m.tasks)
                      ? m.tasks
                          .filter((t) => t && typeof t.id === 'string' && typeof t.name === 'string')
                          .map((t) => ({
                            id: t.id,
                            name: t.name.trim() || 'Task',
                            schedule: VALID_SCHEDULES.has(t.schedule) ? t.schedule : 'daily',
                            weeklyDay: Number.isFinite(Number(t.weeklyDay))
                              ? Math.min(6, Math.max(0, Math.floor(Number(t.weeklyDay))))
                              : 5,
                            minutes:
                              t.minutes !== null &&
                              t.minutes !== undefined &&
                              Number.isFinite(Number(t.minutes)) &&
                              Number(t.minutes) > 0
                                ? Math.floor(Number(t.minutes))
                                : null,
                            startedAt: typeof t.startedAt === 'string' ? t.startedAt : null,
                            lastDoneAt: typeof t.lastDoneAt === 'string' ? t.lastDoneAt : null,
                            lastDoneDate: typeof t.lastDoneDate === 'string' ? t.lastDoneDate : null,
                            lastDoneWeekKey: typeof t.lastDoneWeekKey === 'string' ? t.lastDoneWeekKey : null,
                            lastDoneMorningDate:
                              typeof t.lastDoneMorningDate === 'string' ? t.lastDoneMorningDate : null,
                            lastDoneFinishingDate:
                              typeof t.lastDoneFinishingDate === 'string' ? t.lastDoneFinishingDate : null,
                            prevDoneAt: typeof t.prevDoneAt === 'string' ? t.prevDoneAt : null,
                            prevDoneDate: typeof t.prevDoneDate === 'string' ? t.prevDoneDate : null,
                            prevDoneWeekKey: typeof t.prevDoneWeekKey === 'string' ? t.prevDoneWeekKey : null,
                            prevDoneMorningDate:
                              typeof t.prevDoneMorningDate === 'string' ? t.prevDoneMorningDate : null,
                            prevDoneFinishingDate:
                              typeof t.prevDoneFinishingDate === 'string' ? t.prevDoneFinishingDate : null,
                          }))
                      : [],
                  })
                )
            : [];

          const fresh = createLocation({
            id: loc.id,
            name: loc.name.trim() || 'Floor',
            kind: loc.kind === 'storage' ? 'storage' : 'floor',
            active: loc.active !== undefined ? Boolean(loc.active) : true,
            inactiveNote: typeof loc.inactiveNote === 'string' ? loc.inactiveNote : '',
            needsCart: VALID_CART_VALUES.has(loc.needsCart) ? loc.needsCart : 'unsure',
            hasFruitCheck:
              loc.hasFruitCheck !== undefined
                ? Boolean(loc.hasFruitCheck)
                : loc.id === 'loc-27' || loc.id === 'loc-28',
            cleanTimerMinutes: 0,
            espressoPowderSchedule:
              loc.espressoPowderSchedule === 'last_run' || loc.espressoPowderSchedule === 'weekly'
                ? loc.espressoPowderSchedule
                : 'daily',
            machines,
            notes: typeof loc.notes === 'string' ? loc.notes : '',
          });

          fresh.notesUpdatedAt = typeof loc.notesUpdatedAt === 'string' ? loc.notesUpdatedAt : null;
          fresh.lastCheckedAt = typeof loc.lastCheckedAt === 'string' ? loc.lastCheckedAt : null;
          fresh.enabledItemIds = Array.isArray(loc.enabledItemIds)
            ? loc.enabledItemIds.filter((id) => typeof id === 'string')
            : [];
          fresh.disabledItemIds = Array.isArray(loc.disabledItemIds)
            ? loc.disabledItemIds.filter((id) => typeof id === 'string')
            : [];
          fresh.reminders = Array.isArray(loc.reminders)
            ? loc.reminders
                .filter((r) => r && typeof r.id === 'string' && typeof r.text === 'string')
                .map((r) => ({
                  id: r.id,
                  text: r.text.trim() || 'Reminder',
                  priority: r.priority === 'now' || r.priority === 'wait' ? r.priority : 'next',
                  done: Boolean(r.done),
                  createdAt: typeof r.createdAt === 'string' ? r.createdAt : new Date().toISOString(),
                  doneAt: typeof r.doneAt === 'string' ? r.doneAt : null,
                  flaggedWorkday:
                    typeof r.flaggedWorkday === 'string' && r.flaggedWorkday
                      ? r.flaggedWorkday
                      : null,
                }))
            : [];

          if (loc.inventory && typeof loc.inventory === 'object') {
            for (const [itemId, entry] of Object.entries(loc.inventory)) {
              if (!entry || typeof entry !== 'object') continue;
              const itemDef = itemMap.get(itemId);
              const isLevel = itemDef?.trackMode === 'level' || itemDef?.trackMode === 'rough';
              const allowHalf = Boolean(itemDef?.allowHalfSteps) && !isLevel;

              const activeCount = normalizeNullableNumber(
                entry.activeCount !== undefined ? entry.activeCount : entry.count,
                isLevel,
                allowHalf
              );
              const reserveCount = normalizeNullableNumber(entry.reserveCount, isLevel, allowHalf);
              const fallbackTarget = isLevel ? DEFAULT_LEVEL_TARGET : DEFAULT_TARGET_COUNT;
              const fallbackLow = isLevel ? DEFAULT_LEVEL_LOW : DEFAULT_LOW_LEVEL;

              fresh.inventory[itemId] = {
                activeCount,
                activeTarget: Number.isFinite(Number(entry.activeTarget ?? entry.target))
                  ? Math.max(0, Number(entry.activeTarget ?? entry.target))
                  : fallbackTarget,
                activeLowAt: Number.isFinite(Number(entry.activeLowAt ?? entry.lowAt))
                  ? Math.max(0, Number(entry.activeLowAt ?? entry.lowAt))
                  : fallbackLow,
                reserveEnabled: Boolean(entry.reserveEnabled) || reserveCount !== null,
                reserveCount,
                reserveTarget: Number.isFinite(Number(entry.reserveTarget))
                  ? Math.max(0, Number(entry.reserveTarget))
                  : fallbackTarget,
                reserveLowAt: Number.isFinite(Number(entry.reserveLowAt))
                  ? Math.max(0, Number(entry.reserveLowAt))
                  : fallbackLow,
                alwaysBring: Boolean(entry.alwaysBring),
                alwaysBringQty:
                  Number.isFinite(Number(entry.alwaysBringQty)) && Number(entry.alwaysBringQty) > 0
                    ? Number(entry.alwaysBringQty)
                    : 1,
                alertSnoozedWorkday:
                  typeof entry.alertSnoozedWorkday === 'string' && entry.alertSnoozedWorkday
                    ? entry.alertSnoozedWorkday
                    : null,
                checkStatus:
                  entry.checkStatus === 'now' ||
                  entry.checkStatus === 'next' ||
                  entry.checkStatus === 'wait' ||
                  entry.checkStatus === 'ok'
                    ? entry.checkStatus
                    : null,
                checkedWorkday:
                  typeof entry.checkedWorkday === 'string' && entry.checkedWorkday
                    ? entry.checkedWorkday
                    : null,
                checkedWeekKey:
                  typeof entry.checkedWeekKey === 'string' && entry.checkedWeekKey
                    ? entry.checkedWeekKey
                    : null,
                flaggedWorkday:
                  typeof entry.flaggedWorkday === 'string' && entry.flaggedWorkday
                    ? entry.flaggedWorkday
                    : null,
                milkAlertPriority:
                  entry.milkAlertPriority === 'now' ||
                  entry.milkAlertPriority === 'next' ||
                  entry.milkAlertPriority === 'wait'
                    ? entry.milkAlertPriority
                    : null,
              };
            }
          }

          if (Array.isArray(loc.expirations)) {
            fresh.expirations = loc.expirations
              .filter(
                (e) => e && typeof e.id === 'string' && typeof e.itemId === 'string' && typeof e.date === 'string'
              )
              .map((e) => ({
                id: e.id,
                itemId: e.itemId,
                date: e.date,
                qty: Number.isFinite(Number(e.qty)) && Number(e.qty) > 0 ? Math.floor(Number(e.qty)) : null,
                fullness: typeof e.fullness === 'string' && e.fullness.trim() ? e.fullness.trim() : null,
                photoDataUrl:
                  typeof e.photoDataUrl === 'string' && e.photoDataUrl.startsWith('data:image/')
                    ? e.photoDataUrl
                    : null,
                createdAt: typeof e.createdAt === 'string' ? e.createdAt : new Date().toISOString(),
              }))
              .sort((a, b) => a.date.localeCompare(b.date));
          }

          return fresh;
        })
    : base.locations;

  const cleaning = {};
  if (input.cleaning && typeof input.cleaning === 'object') {
    for (const [locId, entry] of Object.entries(input.cleaning)) {
      if (entry && typeof entry === 'object') {
        cleaning[locId] = { ...entry };
      }
    }
  }

  const bringPickedUp = {};
  if (input.bringPickedUp && typeof input.bringPickedUp === 'object') {
    for (const [key, val] of Object.entries(input.bringPickedUp)) {
      if (val) bringPickedUp[key] = true;
    }
  }

  const contacts = Array.isArray(input.contacts)
    ? input.contacts
        .filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
        .map((c) => ({
          id: c.id,
          name: c.name.trim(),
          role: typeof c.role === 'string' ? c.role.trim() : '',
          phone: typeof c.phone === 'string' ? c.phone.trim() : '',
        }))
    : [];

  const floorRuns = {};
  if (input.floorRuns && typeof input.floorRuns === 'object') {
    for (const [locId, runs] of Object.entries(input.floorRuns)) {
      if (!runs || typeof runs !== 'object') continue;
      floorRuns[locId] = {};
      for (const rId of ['morning', 'finishing']) {
        const r = runs[rId];
        if (r && typeof r === 'object') {
          floorRuns[locId][rId] = {
            date: typeof r.date === 'string' ? r.date : '',
            status: r.status === 'done' || r.status === 'in_progress' ? r.status : 'not_started',
            updatedAt: typeof r.updatedAt === 'string' ? r.updatedAt : null,
          };
        }
      }
    }
  }

  const notes = Array.isArray(input.notes)
    ? input.notes
        .filter((n) => n && typeof n.id === 'string' && typeof n.text === 'string' && n.text.trim())
        .map((n) => ({
          id: n.id,
          text: n.text.trim(),
          locationId: typeof n.locationId === 'string' && n.locationId ? n.locationId : null,
          done: Boolean(n.done),
          createdAt: typeof n.createdAt === 'string' ? n.createdAt : new Date().toISOString(),
          updatedAt: typeof n.updatedAt === 'string' ? n.updatedAt : null,
          doneAt: typeof n.doneAt === 'string' ? n.doneAt : null,
        }))
    : [];

  return {
    dataVersion: DATA_VERSION,
    createdAt: typeof input.createdAt === 'string' ? input.createdAt : base.createdAt,
    lastBackupAt: typeof input.lastBackupAt === 'string' ? input.lastBackupAt : null,
    settings: {
      expiringSoonDays,
      alwaysShowWeeklyClean: Boolean(input.settings?.alwaysShowWeeklyClean),
      alwaysShowFridayReserve: Boolean(input.settings?.alwaysShowFridayReserve),
      minimalFloorView:
        input.settings?.minimalFloorView === undefined
          ? true
          : Boolean(input.settings.minimalFloorView),
      themeMode:
        input.settings?.themeMode === 'light' || input.settings?.themeMode === 'auto'
          ? input.settings.themeMode
          : 'dark',
    },
    machineTypes,
    categories,
    items,
    locations,
    floorRuns,
    lastWorkdayDate:
      typeof input.lastWorkdayDate === 'string' && input.lastWorkdayDate
        ? input.lastWorkdayDate
        : getWorkdayDateString(new Date()),
    cleaning,
    bringPickedUp,
    contacts,
    notes,
    quickLog: Array.isArray(input.quickLog) ? input.quickLog.slice(0, 12) : [],
    actionHistory: Array.isArray(input.actionHistory)
      ? input.actionHistory
          .filter((h) => h && typeof h.id === 'string' && typeof h.label === 'string' && h.undoSnapshot)
          .slice(0, 40)
      : [],
    fullyOutOfStockItemIds: Array.isArray(input.fullyOutOfStockItemIds)
      ? Array.from(new Set(input.fullyOutOfStockItemIds.filter((id) => typeof id === 'string' && id)))
      : [],
  };
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function idbGet(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbSet(key, value) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

async function idbDelete(key) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    tx.oncomplete = () => db.close();
  });
}

function readLocalMirror(lsKey) {
  try {
    if (typeof localStorage === 'undefined') return undefined;
    const raw = localStorage.getItem(lsKey);
    if (!raw) return undefined;
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeLocalMirror(lsKey, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(lsKey, JSON.stringify(value));
  } catch {
    // Ignore quota / private browsing errors on fallback mirror.
  }
}

function deleteLocalMirror(lsKey) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(lsKey);
  } catch {
    // Ignore errors.
  }
}

export async function loadAppState() {
  let raw;
  try {
    raw = await idbGet(PRIMARY_KEY);
  } catch {
    raw = undefined;
  }

  if (raw === undefined) {
    raw = readLocalMirror(LS_PRIMARY_KEY);
  }

  if (raw === undefined) {
    const initial = createInitialData();
    await saveAppState(initial);
    return initial;
  }

  const migrated = migrateData(raw);
  if (raw.dataVersion !== migrated.dataVersion) {
    await saveAppState(migrated);
  }
  return migrated;
}

export async function saveAppState(data) {
  const clean = migrateData(data);
  writeLocalMirror(LS_PRIMARY_KEY, clean);
  try {
    await idbSet(PRIMARY_KEY, clean);
  } catch {
    // Fallback mirror already saved if IndexedDB is blocked.
  }
  return clean;
}

export async function requestPersistentStorage() {
  if (typeof navigator === 'undefined' || !navigator.storage) {
    return { supported: false, persisted: false };
  }
  try {
    let persisted = false;
    if (typeof navigator.storage.persisted === 'function') {
      persisted = await navigator.storage.persisted();
    }
    if (!persisted && typeof navigator.storage.persist === 'function') {
      persisted = await navigator.storage.persist();
    }
    return { supported: true, persisted };
  } catch {
    return { supported: true, persisted: false };
  }
}

export function buildBackupPayload(data, now = new Date()) {
  return {
    app: 'Pantry Route',
    format: 'pantry-route-backup',
    appVersion: APP_VERSION,
    dataVersion: DATA_VERSION,
    exportedAt: now.toISOString(),
    data: migrateData(data),
  };
}

export function validateBackupPayload(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { valid: false, error: 'That file does not contain valid backup data.' };
  }

  const isTaggedBackup =
    parsed.format === 'pantry-route-backup' || parsed.app === 'Pantry Route';

  if (!isTaggedBackup || !parsed.data || typeof parsed.data !== 'object') {
    return {
      valid: false,
      error: 'This file is not a Pantry Route backup.',
    };
  }

  const d = parsed.data;
  if (
    !Array.isArray(d.locations) ||
    !Array.isArray(d.items) ||
    !Array.isArray(d.categories) ||
    !d.settings ||
    typeof d.settings !== 'object'
  ) {
    return {
      valid: false,
      error: 'This backup file is incomplete or damaged (missing floors, items, or settings).',
    };
  }

  const invalidLocation = d.locations.some(
    (loc) => !loc || typeof loc.id !== 'string' || typeof loc.name !== 'string'
  );
  const invalidItem = d.items.some(
    (it) => !it || typeof it.id !== 'string' || typeof it.name !== 'string'
  );
  const invalidCat = d.categories.some(
    (c) => !c || typeof c.id !== 'string' || typeof c.name !== 'string'
  );

  if (invalidLocation || invalidItem || invalidCat) {
    return {
      valid: false,
      error: 'Some floor or item entries in this backup file are corrupted.',
    };
  }

  const migrated = migrateData(d);
  return {
    valid: true,
    appVersion: typeof parsed.appVersion === 'string' ? parsed.appVersion : 'Unknown',
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : null,
    summary: {
      floorsCount: migrated.locations.length,
      itemsCount: migrated.items.length,
      contactsCount: migrated.contacts.length,
    },
    data: migrated,
  };
}

export async function shareOrDownloadBackup(data, now = new Date()) {
  const payload = buildBackupPayload(data, now);
  const jsonText = JSON.stringify(payload, null, 2);
  const filename = `pantry-route-backup-${getLocalDateString(now)}.json`;

  if (typeof File !== 'undefined' && typeof navigator !== 'undefined' && navigator.share) {
    try {
      const file = new File([jsonText], filename, { type: 'application/json' });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: 'Pantry Route Backup',
        });
        return { ok: true, method: 'share', filename };
      }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return { ok: false, cancelled: true, filename };
      }
    }
  }

  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  setTimeout(() => {
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }, 500);

  return { ok: true, method: 'download', filename };
}

export async function saveRestoreSafetyCopy(currentData, now = new Date()) {
  const snapshot = {
    savedAt: now.toISOString(),
    data: migrateData(currentData),
  };
  writeLocalMirror(LS_SAFETY_KEY, snapshot);
  try {
    await idbSet(SAFETY_KEY, snapshot);
  } catch {
    // Mirror already stored.
  }
  return snapshot;
}

export async function loadRestoreSafetyCopy() {
  let snapshot;
  try {
    snapshot = await idbGet(SAFETY_KEY);
  } catch {
    snapshot = undefined;
  }
  if (snapshot === undefined) {
    snapshot = readLocalMirror(LS_SAFETY_KEY);
  }
  if (!snapshot || !snapshot.data) return null;
  return {
    savedAt: snapshot.savedAt,
    data: migrateData(snapshot.data),
  };
}

export async function clearRestoreSafetyCopy() {
  deleteLocalMirror(LS_SAFETY_KEY);
  try {
    await idbDelete(SAFETY_KEY);
  } catch {
    // Ignore errors.
  }
}
