import test from 'node:test';
import assert from 'node:assert/strict';

import {
  FLAVIA_POD_ITEM_IDS,
  NESPRESSO_POD_ITEM_IDS,
  createInitialData,
} from '../js/seed-data.js';
import {
  addFloorReminder,
  addLocationExpiration,
  addNewMilkCarton,
  addNote,
  applyQuickLogCommand,
  buildCategoryMap,
  checkAllCategoryItems,
  checkAllWeeklyEspressoSupplies,
  computeAlerts,
  computeBringList,
  deleteFloorReminder,
  deleteNote,
  fillAllLocationItemsToTarget,
  getFloorEspressoPowderSchedule,
  getFloorFinishCheck,
  getFloorRunningTimers,
  getFloorRunStatus,
  getFullyOutOfStockSummary,
  getAdjacentActiveFloor,
  getItemStockStatus,
  getLocationItemEntry,
  getLocationStatusSummary,
  getRecommendedResumeFloor,
  getSortedChecklistItems,
  getSortedFloorReminders,
  getSupplyChecklistStatus,
  getSupplyEffectiveSchedule,
  getUrgencyRank,
  isItemEnabledOnLocation,
  isItemFullyOutOfStock,
  isVisualCheckMinimalItem,
  markAllRemindersDone,
  markBringLineDelivered,
  previewQuickLogCommand,
  promoteAgedCanWaitItems,
  recordActionHistory,
  replaceMilkExpiration,
  setFloorRunStatus,
  setItemFullyOutOfStock,
  setLocationItemConfig,
  setLocationItemCount,
  setMilkAlertPriority,
  setSupplyPriority,
  snoozeLowAlertUntilNextDay,
  startFloorCleanTimer,
  stepLocationItemCount,
  syncWorkdayRollover,
  toggleFinishingClean,
  toggleFloorReminderDone,
  toggleFruitCheck,
  toggleMorningClean,
  toggleNoteDone,
  toggleSupplyChecked,
  undoBatchAction,
  undoBringLineDelivered,
  undoHistoryEntry,
  undoQuickLogEntry,
  unsnoozeLowAlert,
  updateNoteText,
} from '../js/logic.js';
import {
  buildBackupPayload,
  migrateData,
  validateBackupPayload,
} from '../js/storage.js';
import { isFinishingCleanDone, isFruitCheckDone, isMorningCleanDone } from '../js/dates.js';

function localTime(year, month, day, hour = 10, minute = 0) {
  return new Date(year, month - 1, day, hour, minute, 0, 0);
}

test('v8 initial seed data sets route order with 27 Front & Back, 3-day window, Milk target 1/low 0.5, Fruit check on 27 Front/28, Skim + 10 Snacks on 2130, Coconut on 2140, Espresso schedules, Always Bring on 13/14, and zero counts/dates', () => {
  const now = localTime(2026, 12, 15);
  const data = createInitialData(now);

  assert.equal(data.dataVersion, 15);
  assert.equal(data.settings.expiringSoonDays, 3);

  assert.deepEqual(
    data.locations.map((l) => l.name),
    [
      '27 - Front',
      '27 - Back',
      '28',
      '25',
      '21 - Room 2100',
      '21 - Room 2130',
      '21 - Room 2140',
      '19',
      '18',
      '17',
      '16',
      '14',
      '13',
    ]
  );

  const f25 = data.locations.find((l) => l.name === '25');
  assert.equal(f25.active, false);
  assert.equal(f25.inactiveNote, 'Not open yet');

  const f2140 = data.locations.find((l) => l.name === '21 - Room 2140');
  assert.equal(
    f2140.notes,
    'Check only. Fill if needed. Best done in the morning when the floor is empty.'
  );
  assert.equal(f2140.machines.length, 2);

  // Tea starts empty
  const teaCat = data.categories.find((c) => c.name === 'Tea');
  assert.equal(data.items.filter((i) => i.categoryId === teaCat.id).length, 0);

  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const f28 = data.locations.find((l) => l.name === '28');
  assert.equal(f27.hasFruitCheck, false);
  assert.equal(f28.hasFruitCheck, false);
  assert.equal(f27.cleanTimerMinutes, 0);

  const f19 = data.locations.find((l) => l.name === '19');
  assert.equal(f19.hasFruitCheck, false);

  const f18 = data.locations.find((l) => l.name === '18');
  assert.equal(f18.machines.length, 0);

  // No counts, levels, or dates preloaded -> 0 alerts
  const alerts = computeAlerts(data, now);
  assert.equal(alerts.totalCount, 0);
  assert.equal(alerts.reserveLow.length, 0);

  // Always bring on 13 & 14 NIO supplies, NOT on 2140
  const f13 = data.locations.find((l) => l.name === '13');
  const f14 = data.locations.find((l) => l.name === '14');
  const milkPowder = data.items.find((i) => i.name === 'Milk Powder');

  assert.equal(getLocationItemEntry(f13, milkPowder).alwaysBring, true);
  assert.equal(getLocationItemEntry(f14, milkPowder).alwaysBring, true);
  assert.equal(getLocationItemEntry(f2140, milkPowder).alwaysBring, false);

  // Machine-only items hide when floor has no matching machine (e.g. 2100 only has Flavia)
  const f2100 = data.locations.find((l) => l.name === '21 - Room 2100');
  const catMap = buildCategoryMap(data.categories);
  const co2 = data.items.find((i) => i.name === 'CO2 Tank');
  const flavia = data.items.find((i) => i.id === 'item-flavia-peets-french-roast');
  assert.equal(isItemEnabledOnLocation(f2100, co2, catMap), false);
  assert.equal(isItemEnabledOnLocation(f2100, flavia, catMap), true);
  assert.equal(isItemEnabledOnLocation(f19, co2, catMap), true);
});

test('Level tracking logic: Empty = OUT, 1/4 = LOW, 1/2 and Full = OK, null = uncounted', () => {
  const now = localTime(2026, 12, 15);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const pods = data.items.find((i) => i.id === 'item-nesp-forte');

  assert.equal(pods.trackMode, 'level');
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, pods), pods), 'uncounted');

  setLocationItemCount(data, f27.id, pods.id, 0, now); // Empty
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, pods), pods), 'out');

  setLocationItemCount(data, f27.id, pods.id, 0.25, now); // 1/4
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, pods), pods), 'low');

  setLocationItemCount(data, f27.id, pods.id, 0.5, now); // 1/2
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, pods), pods), 'ok');

  setLocationItemCount(data, f27.id, pods.id, 1, now); // Full
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, pods), pods), 'ok');
});

test('Milk half steps step by 0.5 with target 1 and low <= 0.5', () => {
  const now = localTime(2026, 12, 15);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const whole = data.items.find((i) => i.name === 'Whole');

  assert.equal(getLocationItemEntry(f27, whole).activeTarget, 1);
  assert.equal(getLocationItemEntry(f27, whole).activeLowAt, 0.5);

  stepLocationItemCount(data, f27.id, whole.id, 1, now);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 0.5);
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, whole), whole), 'low');

  stepLocationItemCount(data, f27.id, whole.id, 1, now);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 1);
  assert.equal(getItemStockStatus(getLocationItemEntry(f27, whole), whole), 'ok');

  stepLocationItemCount(data, f27.id, whole.id, 1, now);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 1.5);

  stepLocationItemCount(data, f27.id, whole.id, -1, now);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 1);
});

test('v11 removes reserve tracking cleanly on upgrade while preserving active counts and dates', () => {
  const tue = localTime(2026, 12, 15);
  const fri = localTime(2026, 12, 18);
  const oldV10 = createInitialData(tue);
  oldV10.dataVersion = 10;
  oldV10.settings.alwaysShowFridayReserve = true;
  const f27Old = oldV10.locations.find((l) => l.name === '27 - Front');
  f27Old.inventory['item-whole-milk'] = {
    activeCount: 0,
    activeTarget: 3,
    activeLowAt: 1,
    reserveEnabled: true,
    reserveCount: 1,
    reserveTarget: 2,
    reserveLowAt: 1,
    alwaysBring: false,
    alwaysBringQty: 1,
  };
  addLocationExpiration(oldV10, f27Old.id, 'item-whole-milk', '2026-12-20', 1, 'Full', tue);

  const data = migrateData(oldV10);
  assert.equal(data.dataVersion, 15);
  assert.equal(data.settings.alwaysShowFridayReserve, false);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const whole = data.items.find((i) => i.name === 'Whole');
  const entry = getLocationItemEntry(f27, whole);

  // Reserve wiped off, active count + target + expiration preserved
  assert.equal(entry.reserveEnabled, false);
  assert.equal(entry.reserveCount, null);
  assert.equal(entry.activeCount, 0);
  assert.equal(entry.activeTarget, 3);
  assert.equal(f27.expirations.length, 1);

  const alerts = computeAlerts(data, tue);
  assert.equal(alerts.out.length, 1);
  assert.equal(alerts.reserveLow.length, 0);

  // Bring list asks for full target (3) with zero reserve deduction and no Friday reserve group
  const friBring = computeBringList(data, fri, { includeOut: true });
  assert.equal(friBring.showFridayReserve, false);
  assert.equal(friBring.groups.find((g) => g.id === 'friday_reserve'), undefined);
  const friMorning = friBring.groups.find((g) => g.id === 'morning');
  const f27WholeLine = friMorning.floors
    .find((fl) => fl.location.id === f27.id)
    .items.find((it) => it.item.id === whole.id);
  assert.equal(f27WholeLine.fromReserve, 0);
  assert.equal(f27WholeLine.fromCart, 3);
});

test('v11 Fully Out of Stock workflow collects missing floors, keeps expired dates visible, holds back Bring items, and Undoes cleanly', () => {
  const now = localTime(2026, 12, 16, 9, 0);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const f16 = data.locations.find((l) => l.name === '16');
  const f17 = data.locations.find((l) => l.name === '17');
  const oat = data.items.find((i) => i.id === 'item-oat-milk');

  // Oat milk: 27 OUT (0), 16 Low (0.5) + EXPIRED date, 17 Full (1)
  setLocationItemCount(data, f27.id, oat.id, 0, now);
  setLocationItemCount(data, f16.id, oat.id, 0.5, now);
  addLocationExpiration(data, f16.id, oat.id, '2026-12-10', 1, '1/2', now);
  setLocationItemCount(data, f17.id, oat.id, 1, now);

  // Before marking fully out: 1 expired, 1 out, 1 low
  const before = computeAlerts(data, now);
  assert.equal(before.expired.length, 1);
  assert.equal(before.out.length, 1);
  assert.equal(before.low.length, 1);
  assert.equal(before.fullyOutOfStock.length, 0);

  // Mark oat milk fully out of stock via Quick Log (no floor number needed!)
  const qRes = applyQuickLogCommand(data, 'oat milk fully out of stock', now);
  assert.equal(qRes.ok, true);
  assert.equal(isItemFullyOutOfStock(data, oat.id), true);

  // Expired date stays visible so bad carton gets tossed; Out & Low move into fullyOutOfStock
  const after = computeAlerts(data, now);
  assert.equal(after.expired.length, 1);
  assert.equal(after.out.length, 0);
  assert.equal(after.low.length, 0);
  assert.equal(after.fullyOutOfStock.length, 1);

  const summary = getFullyOutOfStockSummary(data, oat.id, now);
  assert.deepEqual(
    summary.missingFloors.map((m) => [m.location.id, m.status]),
    [
      [f27.id, 'out'],
      [f16.id, 'low'],
    ]
  );
  assert.equal(summary.stockedFloors.length, 1);
  assert.equal(summary.stockedFloors[0].location.id, f17.id);
  assert.ok(summary.uncountedFloors.length > 0);

  // Bring list holds back fully out of stock oat milk and reports it cleanly
  const bring = computeBringList(data, now, { includeOut: true, includeLow: true });
  assert.equal(bring.totalLines, 0);
  assert.deepEqual(
    bring.fullyOutSkippedItems.map((it) => it.id),
    [oat.id]
  );

  // Undo Quick Log restores Out & Low alerts cleanly (even without locationId!)
  assert.equal(undoQuickLogEntry(data, qRes.entry.id), true);
  assert.equal(isItemFullyOutOfStock(data, oat.id), false);
  const undone = computeAlerts(data, now);
  assert.equal(undone.out.length, 1);
  assert.equal(undone.low.length, 1);

  // Direct API toggle + Undo + adjacent active floor clamping check
  const direct = setItemFullyOutOfStock(data, oat.id, true);
  assert.equal(direct.changed, true);
  assert.equal(undoBatchAction(data, direct.undoSnapshot), true);
  assert.equal(isItemFullyOutOfStock(data, oat.id), false);

  const firstActive = data.locations.find((l) => l.active);
  const lastActive = [...data.locations].reverse().find((l) => l.active);
  assert.equal(getAdjacentActiveFloor(data, firstActive.id, -1), null);
  assert.ok(getAdjacentActiveFloor(data, firstActive.id, 1));
  assert.equal(getAdjacentActiveFloor(data, lastActive.id, 1), null);
  assert.ok(getAdjacentActiveFloor(data, lastActive.id, -1));
});

test('Always Bring items stay behind optional toggle on Bring List (default shows Needed now + Next run)', () => {
  const tue = localTime(2026, 12, 15);
  const data = createInitialData(tue);
  const defaultBring = computeBringList(data, tue);
  assert.equal(defaultBring.totalLines, 0);
  assert.ok(defaultBring.counts.always > 0);

  const bring = computeBringList(data, tue, { includeAlways: true });
  const finishing = bring.groups.find((g) => g.id === 'finishing');
  const f13 = finishing.floors.find((fl) => fl.location.id === 'loc-13');
  const f14 = finishing.floors.find((fl) => fl.location.id === 'loc-14');
  const f2140 = finishing.floors.find((fl) => fl.location.id === 'loc-21-2140');

  assert.ok(f13 && f13.items.length > 0);
  assert.ok(f14 && f14.items.length > 0);
  assert.equal(f2140, undefined); // 2140 NIO supplies are counted normally, not Always Bring
});

test('generic Morning clean, Finishing clean, Weekly fruit check, and expiration fullness work cleanly', () => {
  const morning = localTime(2026, 12, 15, 8, 0);
  const data = createInitialData(morning);
  const f27 = data.locations.find((l) => l.name === '27 - Front');

  toggleMorningClean(data, f27.id, morning);
  assert.equal(isMorningCleanDone(data.cleaning[f27.id], localTime(2026, 12, 15, 14, 0)), true);
  assert.equal(isMorningCleanDone(data.cleaning[f27.id], localTime(2026, 12, 15, 15, 5)), false);
  assert.equal(isFinishingCleanDone(data.cleaning[f27.id], localTime(2026, 12, 15, 12, 0)), false);

  toggleFinishingClean(data, f27.id, localTime(2026, 12, 15, 12, 15));
  assert.equal(isFinishingCleanDone(data.cleaning[f27.id], localTime(2026, 12, 15, 14, 30)), true);

  toggleFruitCheck(data, f27.id, morning);
  assert.equal(isFruitCheckDone(data.cleaning[f27.id], localTime(2026, 12, 18, 12, 0)), true);
  assert.equal(isFruitCheckDone(data.cleaning[f27.id], localTime(2026, 12, 20, 15, 5)), false);

  const exp = addLocationExpiration(data, f27.id, 'item-whole-milk', '2026-12-19', 1, '1/2', morning);
  assert.equal(exp.fullness, '1/2');
});

test('upgrading v1 saved data & restoring an old v1 backup file preserves all user data', () => {
  const oldV1Backup = {
    app: 'Pantry Route',
    format: 'pantry-route-backup',
    appVersion: '1.0.0',
    dataVersion: 1,
    exportedAt: '2026-12-10T15:00:00.000Z',
    data: {
      dataVersion: 1,
      createdAt: '2026-12-07T15:00:00.000Z',
      lastBackupAt: '2026-12-10T15:00:00.000Z',
      settings: {
        expiringSoonDays: 2,
        alwaysShowWeeklyClean: false,
      },
      categories: [
        { id: 'cat-milk', name: 'Milk', requiresEspresso: false },
        { id: 'cat-espresso', name: 'Espresso beans', requiresEspresso: true },
        { id: 'cat-tea', name: 'Tea', requiresEspresso: false },
      ],
      items: [
        {
          id: 'item-whole-milk',
          name: 'Whole Milk',
          categoryId: 'cat-milk',
          unit: 'jugs',
          tracksExpiration: true,
          bringTiming: 'morning',
          defaultTarget: 2,
          defaultLowAt: 1,
          isExample: true,
        },
        {
          id: 'item-custom-tea',
          name: 'Earl Grey',
          categoryId: 'cat-tea',
          unit: 'boxes',
          tracksExpiration: false,
          bringTiming: 'last_run',
          defaultTarget: 2,
          defaultLowAt: 1,
          isExample: false,
        },
      ],
      locations: [
        {
          id: 'loc-27',
          kind: 'floor',
          name: '27',
          active: true,
          inactiveNote: '',
          needsCart: 'yes',
          hasEspresso: true,
          espressoBrand: 'La Colombe',
          machineName: 'Super Espresso',
          notes: 'Old note on 27',
          notesUpdatedAt: '2026-12-08T10:00:00.000Z',
          lastCheckedAt: '2026-12-08T10:05:00.000Z',
          disabledItemIds: [],
          inventory: {
            'item-whole-milk': { count: 1, target: 4, lowAt: 1 },
            'item-custom-tea': { count: 2, target: 2, lowAt: 1 },
          },
          expirations: [
            { id: 'exp-1', itemId: 'item-whole-milk', date: '2026-12-17', qty: 2 },
          ],
        },
        {
          id: 'loc-21-2140',
          kind: 'floor',
          name: '21 - Room 2140',
          active: true,
          needsCart: 'no',
          hasEspresso: true,
          notes: '',
          inventory: {},
          expirations: [],
        },
      ],
      cleaning: {
        'loc-27': {
          lastDailyDate: '2026-12-10',
          lastDailyAt: '2026-12-10T14:00:00.000Z',
        },
      },
      bringPickedUp: { 'loc-27::item-whole-milk': true },
      contacts: [{ id: 'c-1', name: 'Sam Tech', role: 'Espresso', phone: '555-0199' }],
    },
  };

  const validated = validateBackupPayload(oldV1Backup);
  assert.equal(validated.valid, true);
  const upgraded = validated.data;

  assert.equal(upgraded.dataVersion, 15);
  assert.equal(upgraded.settings.expiringSoonDays, 3);
  assert.equal(upgraded.settings.alwaysShowFridayReserve, false);
  const teaItem = upgraded.items.find((i) => i.name === 'Earl Grey');
  assert.equal(teaItem.bringTiming, 'finishing');

  // Preserved user's custom tea item and upgraded old example Whole Milk -> Whole
  assert.ok(upgraded.items.some((i) => i.name === 'Earl Grey'));
  assert.ok(upgraded.items.some((i) => i.id === 'item-whole-milk' && i.name === 'Whole'));

  // Preserved user's counts, targets, notes, expirations, cleaning, contacts, and v10 cleanup
  const f27 = upgraded.locations.find((l) => l.id === 'loc-27');
  assert.equal(f27.hasFruitCheck, false);
  assert.equal(f27.inventory['item-whole-milk'].activeCount, 1);
  assert.equal(f27.inventory['item-whole-milk'].activeTarget, 4);
  assert.equal(f27.inventory['item-custom-tea'].checkStatus, 'ok');
  assert.equal(f27.notes, 'Old note on 27');
  assert.equal(f27.expirations[0].date, '2026-12-17');
  assert.ok(f27.machines[0].notes.includes('Super Espresso'));
  assert.equal(upgraded.cleaning['loc-27'].lastDailyDate, '2026-12-10');
  assert.equal(upgraded.contacts[0].phone, '555-0199');

  // Preloaded 2140 note filled in because old note was blank
  const f2140 = upgraded.locations.find((l) => l.id === 'loc-21-2140');
  assert.ok(f2140.notes.includes('Check only. Fill if needed.'));
});

test('upgrading v2 data to v3 updates default Milk targets to 1 / low 0.5 without touching customized Milk targets', () => {
  const v2Data = createInitialData(localTime(2026, 12, 15));
  v2Data.dataVersion = 2;
  // Simulate v2 default on Whole and custom target 3 on Silk Oat
  const wholeDef = v2Data.items.find((i) => i.id === 'item-whole-milk');
  wholeDef.defaultTarget = 2;
  wholeDef.defaultLowAt = 1;
  const f27 = v2Data.locations.find((l) => l.id === 'loc-27');
  f27.inventory['item-whole-milk'] = { activeCount: null, activeTarget: 2, activeLowAt: 1 };
  f27.inventory['item-oat-milk'] = { activeCount: 1, activeTarget: 3, activeLowAt: 1 };

  const upgraded = migrateData(v2Data);
  assert.equal(upgraded.dataVersion, 15);
  const upF27 = upgraded.locations.find((l) => l.id === 'loc-27');
  assert.equal(upF27.inventory['item-whole-milk'].activeTarget, 1);
  assert.equal(upF27.inventory['item-whole-milk'].activeLowAt, 0.5);
  assert.equal(upF27.inventory['item-oat-milk'].activeTarget, 3);
  assert.equal(upF27.inventory['item-oat-milk'].activeCount, 1);
});

test('upgrading v3 data to v4 maps midday/last_run to finishing and migrates twice-daily rinse times', () => {
  const v3 = createInitialData(localTime(2026, 12, 15, 6, 30));
  v3.dataVersion = 3;
  delete v3.floorRuns;
  v3.items.find((i) => i.id === 'item-white-sugar').bringTiming = 'last_run';
  v3.items.find((i) => i.id === 'item-illy-regular').bringTiming = 'midday';
  const f19 = v3.locations.find((l) => l.id === 'loc-19');
  f19.machines[0].tasks[0].lastDoneAt = localTime(2026, 12, 15, 6, 30).toISOString();
  f19.machines[0].tasks[0].lastDoneDate = '2026-12-15';

  const upgraded = migrateData(v3);
  assert.equal(upgraded.dataVersion, 15);
  assert.equal(upgraded.items.find((i) => i.id === 'item-white-sugar').bringTiming, 'finishing');
  assert.equal(upgraded.items.find((i) => i.id === 'item-illy-regular').bringTiming, 'finishing');

  const upF19Task = upgraded.locations.find((l) => l.id === 'loc-19').machines[0].tasks[0];
  assert.equal(upF19Task.lastDoneMorningDate, '2026-12-15');
  assert.equal(upF19Task.lastDoneFinishingDate, null);
});

test('floor walk tracks Morning/Finishing runs separately and supports pausing Floor 27 without a timer', () => {
  const t630 = localTime(2026, 12, 15, 6, 30);
  const t645 = localTime(2026, 12, 15, 6, 45);
  const t700 = localTime(2026, 12, 15, 7, 0);
  const data = createInitialData(t630);
  const f27 = data.locations.find((l) => l.id === 'loc-27');
  const f27Back = data.locations.find((l) => l.id === 'loc-27-back');
  const f28 = data.locations.find((l) => l.id === 'loc-28');

  // 30-min timer removed in v3.0.0
  assert.equal(f27.cleanTimerMinutes, 0);
  assert.equal(startFloorCleanTimer(data, f27.id, 'morning', t630), null);

  // Pause Floor 27 - Front in progress; Finishing run remains untouched
  setFloorRunStatus(data, f27.id, 'morning', 'in_progress', t630);
  assert.equal(getFloorRunStatus(data, f27.id, 'morning', t645), 'in_progress');
  assert.equal(getFloorRunStatus(data, f27.id, 'finishing', t645), 'not_started');

  // Recommended resume floor moves to Floor 27 - Back, then Floor 28
  assert.equal(getRecommendedResumeFloor(data, 'morning', t645).id, f27Back.id);
  setFloorRunStatus(data, f27Back.id, 'morning', 'done', t645);
  assert.equal(getRecommendedResumeFloor(data, 'morning', t645).id, f28.id);

  // Next day resets walk status automatically
  const tomorrow = localTime(2026, 12, 16, 6, 30);
  setFloorRunStatus(data, f27.id, 'morning', 'done', t700);
  assert.equal(getFloorRunStatus(data, f27.id, 'morning', t700), 'done');
  assert.equal(getFloorRunStatus(data, f27.id, 'morning', tomorrow), 'not_started');
});

test('getFloorFinishCheck warns when milks or items are uncounted, and clears warning when targets are hit', () => {
  const now = localTime(2026, 12, 15, 6, 30);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.id === 'loc-27');

  // Fresh floor with 0 milks counted warns clearly without auto-marking as full
  const checkEmpty = getFloorFinishCheck(data, f27.id, now);
  assert.equal(checkEmpty.needsWarning, true);
  assert.equal(checkEmpty.countedMilks, 0);
  assert.ok(checkEmpty.reasons.some((r) => r.includes('not counted any milk')));

  // Filling everything to target makes items fine and clears uncounted warnings
  fillAllLocationItemsToTarget(data, f27.id, now);
  const checkFull = getFloorFinishCheck(data, f27.id, now);
  assert.equal(checkFull.uncountedCount, 0);
  assert.equal(checkFull.needsWarning, false);
});

test('one-tap Bring List Delivered updates stock to target and Undo restores exact prior values', () => {
  const now = localTime(2026, 12, 15, 7, 0);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.id === 'loc-27');
  const whole = data.items.find((i) => i.id === 'item-whole-milk');

  setLocationItemConfig(data, f27.id, whole.id, {
    activeTarget: 2,
    activeLowAt: 0.5,
  });
  setLocationItemCount(data, f27.id, whole.id, 0, now); // Out -> needs 2

  data.bringPickedUp[`${f27.id}::${whole.id}`] = true;

  const snap = markBringLineDelivered(data, f27.id, whole.id, {}, now);
  assert.ok(snap);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 2);
  assert.equal(data.bringPickedUp[`${f27.id}::${whole.id}`], undefined);

  assert.equal(undoBringLineDelivered(data, snap), true);
  assert.equal(getLocationItemEntry(f27, whole).activeCount, 0);
  assert.equal(data.bringPickedUp[`${f27.id}::${whole.id}`], true);
});

test('skipping half-full milk alert hides it until next workday after 3 PM, and clears if milk drops to 0 OUT', () => {
  const morning10 = localTime(2026, 12, 15, 10, 0);
  const before3pm = localTime(2026, 12, 15, 14, 59);
  const after3pm = localTime(2026, 12, 15, 15, 5);
  const data = createInitialData(morning10);
  const f27 = data.locations.find((l) => l.id === 'loc-27');
  const whole = data.items.find((i) => i.id === 'item-whole-milk');

  // Half full milk (0.5) triggers low alert initially
  setLocationItemCount(data, f27.id, whole.id, 0.5, morning10);
  assert.equal(computeAlerts(data, morning10).low.length, 1);
  assert.equal(computeAlerts(data, morning10).totalCount, 1);

  // Skip alert til tomorrow -> suppressed for the rest of today's workday, still listed under snoozed
  snoozeLowAlertUntilNextDay(data, f27.id, whole.id, morning10);
  const duringDay = computeAlerts(data, before3pm);
  assert.equal(duringDay.low.length, 0);
  assert.equal(duringDay.totalCount, 0);
  assert.equal(duringDay.snoozed.length, 1);

  // After 3:00 PM reset (getting ready for tomorrow), the alert wakes back up automatically!
  const nextWorkdayAlerts = computeAlerts(data, after3pm);
  assert.equal(nextWorkdayAlerts.low.length, 1);
  assert.equal(nextWorkdayAlerts.totalCount, 1);

  // Re-snooze then bring back manually OR drop to 0 OUT (urgent OUT must never stay hidden)
  snoozeLowAlertUntilNextDay(data, f27.id, whole.id, after3pm);
  assert.equal(computeAlerts(data, after3pm).totalCount, 0);
  unsnoozeLowAlert(data, f27.id, whole.id);
  assert.equal(computeAlerts(data, after3pm).totalCount, 1);

  snoozeLowAlertUntilNextDay(data, f27.id, whole.id, after3pm);
  setLocationItemCount(data, f27.id, whole.id, 0, after3pm);
  assert.equal(computeAlerts(data, after3pm).out.length, 1);
});

test('3:00 PM rollover resets floor walks and cart checkmarks without erasing shelf counts or milk dates', () => {
  const midday = localTime(2026, 12, 15, 12, 30);
  const after3pm = localTime(2026, 12, 15, 15, 1);
  const data = createInitialData(midday);
  const f27 = data.locations.find((l) => l.id === 'loc-27');

  setFloorRunStatus(data, f27.id, 'finishing', 'done', midday);
  setLocationItemCount(data, f27.id, 'item-whole-milk', 0.5, midday);
  addLocationExpiration(data, f27.id, 'item-whole-milk', '2026-12-19', 1, '1/2', midday);
  data.bringPickedUp['loc-27::item-whole-milk'] = true;

  assert.equal(getFloorRunStatus(data, f27.id, 'finishing', midday), 'done');

  // At 3:01 PM: floor walk resets to 'not_started' & bringPickedUp clears, while milk count & date remain intact!
  assert.equal(syncWorkdayRollover(data, after3pm), true);
  assert.equal(getFloorRunStatus(data, f27.id, 'finishing', after3pm), 'not_started');
  assert.deepEqual(data.bringPickedUp, {});
  assert.equal(f27.inventory['item-whole-milk'].activeCount, 0.5);
  assert.equal(f27.expirations.length, 1);
});

test('supply checklist color hierarchy (Red > Orange > Blue > Gray > Green), daily reset of Checked only, and floor reminders', () => {
  const morning = localTime(2026, 12, 15, 8, 0);
  const after3pm = localTime(2026, 12, 15, 15, 5);
  const data = createInitialData(morning);
  const catMap = buildCategoryMap(data.categories);
  const f27 = data.locations.find((l) => l.id === 'loc-27');

  const whiteSugar = data.items.find((i) => i.id === 'item-white-sugar');
  const splenda = data.items.find((i) => i.id === 'item-splenda');
  const rawSugar = data.items.find((i) => i.id === 'item-raw-sugar');

  setSupplyPriority(data, f27.id, rawSugar.id, 'wait', morning);
  setSupplyPriority(data, f27.id, splenda.id, 'now', morning);
  toggleSupplyChecked(data, f27.id, whiteSugar.id, morning); // 'ok'

  const sorted = getSortedChecklistItems(f27, [whiteSugar, rawSugar, splenda], morning);
  assert.deepEqual(
    sorted.map((i) => i.id),
    ['item-splenda', 'item-raw-sugar', 'item-white-sugar']
  );

  // Add sorted reminders
  const remWait = addFloorReminder(data, f27.id, 'Clean cabinet later', 'wait', morning);
  const remNow = addFloorReminder(data, f27.id, 'Bring extra stirrers', 'now', morning);
  const sortedRems = getSortedFloorReminders(f27);
  assert.equal(sortedRems[0].id, remNow.id);
  assert.equal(sortedRems[1].id, remWait.id);

  // Alerts count Red + Orange (1 supply 'now' + 1 reminder 'now' = 2) and separates 'wait'
  const alerts = computeAlerts(data, morning);
  assert.equal(alerts.checklistNow.length, 1);
  assert.equal(alerts.remindersNow.length, 1);
  assert.equal(alerts.checklistWait.length, 1);
  assert.equal(alerts.remindersWait.length, 1);
  assert.equal(alerts.totalCount, 2);
  assert.equal(alerts.waitCount, 2);
  assert.equal(getLocationStatusSummary(f27, data.items, catMap, alerts, morning).color, 'red');

  // After 3 PM: Checked ('ok') resets to unchecked (null), while Needed now ('now') and Can wait ('wait') stay active!
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f27, whiteSugar), whiteSugar, after3pm), null);
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f27, splenda), splenda, after3pm), 'now');
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f27, rawSugar), rawSugar, after3pm), 'wait');

  // Bring List delivers supply & reminder cleanly with Undo
  const bring = computeBringList(data, morning);
  assert.equal(bring.canWaitLines.length, 2);
  const snap = markBringLineDelivered(data, f27.id, splenda.id, { isChecklistSupply: true }, morning);
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f27, splenda), splenda, morning), 'ok');
  undoBringLineDelivered(data, snap);
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f27, splenda), splenda, morning), 'now');

  toggleFloorReminderDone(data, f27.id, remNow.id, morning);
  assert.equal(remNow.done, true);
  assert.equal(deleteFloorReminder(data, f27.id, remWait.id), true);
});

test('Quick Log parses natural offline commands (milk, supplies, cleaning, fruit, reminders) and supports full Undo', () => {
  const now = localTime(2026, 12, 15, 9, 0);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const f16 = data.locations.find((l) => l.name === '16');
  const f28 = data.locations.find((l) => l.name === '28');

  // "replaced whole milk in 27"
  const res1 = applyQuickLogCommand(data, 'replaced whole milk in 27', now);
  assert.equal(res1.ok, true);
  assert.equal(getLocationItemEntry(f27, { id: 'item-whole-milk' }).activeCount, 1);

  // Undo restores Whole Milk back to null
  assert.equal(undoQuickLogEntry(data, res1.entry.id), true);
  assert.equal(getLocationItemEntry(f27, { id: 'item-whole-milk' }).activeCount, null);

  // "added oat milk to 16" & "added 2 oat milk to 16"
  const res2 = applyQuickLogCommand(data, 'added oat milk to 16', now);
  assert.equal(res2.ok, true);
  assert.equal(getLocationItemEntry(f16, { id: 'item-oat-milk' }).activeCount, 1);
  const res3 = applyQuickLogCommand(data, 'added 2 oat milk to 16', now);
  assert.equal(res3.ok, true);
  assert.equal(getLocationItemEntry(f16, { id: 'item-oat-milk' }).activeCount, 3);

  // "replaced 2% in 28" does not confuse 2% with floor 2
  const res2pct = applyQuickLogCommand(data, 'replaced 2% in 28', now);
  assert.equal(res2pct.ok, true);
  assert.equal(getLocationItemEntry(f28, { id: 'item-2pct-milk' }).activeCount, 1);

  // Supply priority via chat + fruit check + reminder fallback
  assert.equal(applyQuickLogCommand(data, 'need white sugar now on 27', now).ok, true);
  assert.equal(f27.inventory['item-white-sugar'].checkStatus, 'now');
  assert.equal(applyQuickLogCommand(data, 'fruit checked on 27', now).ok, true);
  assert.equal(isFruitCheckDone(data.cleaning[f27.id], now), true);
  assert.equal(applyQuickLogCommand(data, 'need honey now on 28', now).ok, true);
  assert.equal(f28.reminders[0].priority, 'now');

  // Missing floor returns helpful ok: false without modifying data
  assert.equal(applyQuickLogCommand(data, 'replaced whole milk', now).ok, false);
});

test('Quick Log parses natural milk fullness and expiration dates (including January 12 2027) and Undoes cleanly', () => {
  const now = localTime(2026, 12, 16, 7, 45);
  const data = createInitialData(now);
  const f2140 = data.locations.find((l) => l.id === 'loc-21-2140');
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const f16 = data.locations.find((l) => l.name === '16');

  // Exact user phrasing: Soy milk half full expiring January 12 2027 on floor 2140
  const soyRes = applyQuickLogCommand(
    data,
    'floor 2140, there is soy milk it’s half full, and it expires January 12 2027',
    now
  );
  assert.equal(soyRes.ok, true);
  assert.equal(f2140.inventory['item-soy-milk'].activeCount, 0.5);
  assert.equal(f2140.expirations.length, 1);
  assert.equal(f2140.expirations[0].itemId, 'item-soy-milk');
  assert.equal(f2140.expirations[0].date, '2027-01-12');
  assert.equal(f2140.expirations[0].fullness, '1/2');
  assert.equal(f2140.expirations[0].qty, 1);

  // Undo removes BOTH the count AND the expiration date
  assert.equal(undoQuickLogEntry(data, soyRes.entry.id), true);
  assert.equal(f2140.inventory['item-soy-milk'].activeCount, null);
  assert.equal(f2140.expirations.length, 0);

  // "half and half" item name does not confuse fullness when it says "it is full"
  const hhRes = applyQuickLogCommand(data, 'floor 27 there is half and half it is full expires Jan 10', now);
  assert.equal(hhRes.ok, true);
  assert.equal(f27.inventory['item-half-and-half'].activeCount, 1);
  assert.equal(f27.expirations[0].date, '2027-01-10'); // Smart next-year rollover from Dec 16 -> Jan 10
  assert.equal(f27.expirations[0].fullness, 'Full');

  // Date day "13" inside "January 13 2027" must not hijack Floor 16 -> Floor 13!
  const f16Res = applyQuickLogCommand(data, 'oat milk on 16 1/4 full exp 1/13/27', now);
  assert.equal(f16Res.ok, true);
  assert.equal(f16.inventory['item-oat-milk'].activeCount, 0.5);
  assert.equal(f16.expirations[0].date, '2027-01-13');
  assert.equal(f16.expirations[0].fullness, '1/4');
});

test('Quick Log v2 handles multi-item sentences, dictation typos, tossing expired milk dates, open-floor mode, and large-qty confirmation', () => {
  const now = localTime(2026, 12, 16, 7, 50);
  const data = createInitialData(now);
  const f27 = data.locations.find((l) => l.name === '27 - Front');
  const f16 = data.locations.find((l) => l.name === '16');
  const f28 = data.locations.find((l) => l.name === '28');
  const f2140 = data.locations.find((l) => l.id === 'loc-21-2140');

  // 1. Multi-item batch in one breath + bare follow-up ("need cups and lids now") + batch Undo
  const f27Back = data.locations.find((l) => l.id === 'loc-27-back');
  const multi = applyQuickLogCommand(
    data,
    'floor 27 back, replaced whole milk, soy milk is half full expires Jan 12 2027, need cups and lids now',
    now
  );
  assert.equal(multi.ok, true);
  assert.equal(f27Back.inventory['item-whole-milk'].activeCount, 1);
  assert.equal(f27Back.inventory['item-soy-milk'].activeCount, 0.5);
  assert.equal(f27Back.expirations.length, 1);
  assert.equal(f27Back.expirations[0].date, '2027-01-12');
  assert.equal(f27Back.inventory['item-cups'].checkStatus, 'now');
  assert.equal(f27Back.inventory['item-lids'].checkStatus, 'now');

  assert.equal(undoQuickLogEntry(data, multi.entry.id), true);
  assert.equal(f27Back.inventory['item-whole-milk'].activeCount, null);
  assert.equal(f27Back.inventory['item-soy-milk'].activeCount, null);
  assert.equal(f27Back.expirations.length, 0);
  assert.equal(f27Back.inventory['item-cups'].checkStatus, null);
  assert.equal(f27Back.inventory['item-lids'].checkStatus, null);

  // 2. Typo & iPhone dictation tolerance ("oak milk", "whloe milk", "splender")
  assert.equal(applyQuickLogCommand(data, 'oak milk in 27', now).ok, true);
  assert.equal(f27.inventory['item-oat-milk'].activeCount, 1);
  assert.equal(applyQuickLogCommand(data, 'whloe milk in 28', now).ok, true);
  assert.equal(f28.inventory['item-whole-milk'].activeCount, 1);
  assert.equal(applyQuickLogCommand(data, 'splender needed now in 16', now).ok, true);
  assert.equal(f16.inventory['item-splenda'].checkStatus, 'now');

  // 3. Toss expired milk date & restore on Undo
  setLocationItemCount(data, f27.id, 'item-whole-milk', 1, now);
  addLocationExpiration(data, f27.id, 'item-whole-milk', '2026-12-10', 1, '1/2', now);
  const tossRes = applyQuickLogCommand(data, 'tossed expired whole milk in 27', now);
  assert.equal(tossRes.ok, true);
  assert.equal(f27.expirations.filter((e) => e.itemId === 'item-whole-milk').length, 0);
  assert.equal(f27.inventory['item-whole-milk'].activeCount, 0);
  assert.equal(undoQuickLogEntry(data, tossRes.entry.id), true);
  assert.equal(f27.expirations.filter((e) => e.itemId === 'item-whole-milk').length, 1);
  assert.equal(f27.inventory['item-whole-milk'].activeCount, 1);

  // 4. Open-floor defaultLocationId lets user skip floor number inside a floor screen
  const inFloorRes = applyQuickLogCommand(data, 'soy milk half full expires Feb 1 2027', now, {
    defaultLocationId: f2140.id,
  });
  assert.equal(inFloorRes.ok, true);
  assert.equal(f2140.inventory['item-soy-milk'].activeCount, 0.5);
  assert.equal(f2140.expirations[0].date, '2027-02-01');

  // 5. Large quantity guardrail prompts confirmation (>= 5) before committing
  const largeGuard = applyQuickLogCommand(data, 'added 15 oat milk to 16', now);
  assert.equal(largeGuard.ok, false);
  assert.equal(largeGuard.needsConfirm, true);
  assert.equal(f16.inventory['item-oat-milk']?.activeCount ?? null, null);
  const forcedLarge = applyQuickLogCommand(data, 'added 15 oat milk to 16', now, { forceLargeQty: true });
  assert.equal(forcedLarge.ok, true);
  assert.equal(f16.inventory['item-oat-milk'].activeCount, 15);
});

test('v7 Skim (2130 only), Coconut (2140 only), Quick Log 12/24 format, and Espresso/Powders Last-Run vs Weekly schedules work cleanly across upgrades', () => {
  const tueMorning = localTime(2026, 12, 16, 7, 30);
  const tueEvening = localTime(2026, 12, 16, 16, 0);
  const sunAfter3 = localTime(2026, 12, 20, 15, 5);

  // Simulate upgrading existing saved v6 data to v7 without losing counts
  const v6 = createInitialData(tueMorning);
  v6.dataVersion = 6;
  v6.items = v6.items.filter((i) => i.id !== 'item-skim-milk' && i.id !== 'item-coconut-milk');
  for (const loc of v6.locations) {
    delete loc.espressoPowderSchedule;
    loc.disabledItemIds = [];
  }
  const f27v6 = v6.locations.find((l) => l.id === 'loc-27');
  setLocationItemCount(v6, f27v6.id, 'item-whole-milk', 0.5, tueMorning);

  const data = migrateData(v6);
  assert.equal(data.dataVersion, 15);

  const catMap = buildCategoryMap(data.categories);
  const skim = data.items.find((i) => i.id === 'item-skim-milk');
  const coconut = data.items.find((i) => i.id === 'item-coconut-milk');
  assert.ok(skim && coconut);

  const f27 = data.locations.find((l) => l.id === 'loc-27');
  const f2130 = data.locations.find((l) => l.id === 'loc-21-2130');
  const f2140 = data.locations.find((l) => l.id === 'loc-21-2140');
  const f13 = data.locations.find((l) => l.id === 'loc-13');
  const f14 = data.locations.find((l) => l.id === 'loc-14');
  const f16 = data.locations.find((l) => l.id === 'loc-16');
  const f17 = data.locations.find((l) => l.id === 'loc-17');
  const f19 = data.locations.find((l) => l.id === 'loc-19');

  // Existing Whole milk count preserved, Skim ONLY on 2130, Coconut ONLY on 2140
  assert.equal(f27.inventory['item-whole-milk'].activeCount, 0.5);
  assert.equal(isItemEnabledOnLocation(f2130, skim, catMap), true);
  assert.equal(isItemEnabledOnLocation(f2130, coconut, catMap), false);
  assert.equal(isItemEnabledOnLocation(f2140, coconut, catMap), true);
  assert.equal(isItemEnabledOnLocation(f2140, skim, catMap), false);
  assert.equal(isItemEnabledOnLocation(f27, skim, catMap), false);
  assert.equal(isItemEnabledOnLocation(f27, coconut, catMap), false);

  // Can enable Skim on Floor 27 later cleanly
  f27.disabledItemIds = f27.disabledItemIds.filter((id) => id !== skim.id);
  f27.enabledItemIds.push(skim.id);
  assert.equal(isItemEnabledOnLocation(f27, skim, catMap), true);

  // Quick Log bare 12/24 date format works everywhere (including date before item without triggering qty confirm)
  const cocoLog = applyQuickLogCommand(data, 'coconut 12/24', tueMorning, { defaultLocationId: f2140.id });
  assert.equal(cocoLog.ok, true);
  assert.equal(f2140.expirations[0].itemId, 'item-coconut-milk');
  assert.equal(f2140.expirations[0].date, '2026-12-24');

  const skimLog = applyQuickLogCommand(data, '12/24 skin milk 1/2 full in 2130', tueMorning);
  assert.equal(skimLog.ok, true);
  assert.equal(f2130.inventory['item-skim-milk'].activeCount, 0.5);
  assert.equal(f2130.expirations[0].date, '2026-12-24');
  assert.equal(f2130.expirations[0].fullness, '1/2');

  // Undo clears Skim count & date cleanly
  assert.equal(undoQuickLogEntry(data, skimLog.entry.id), true);
  assert.equal(f2130.inventory['item-skim-milk'].activeCount, null);
  assert.equal(f2130.expirations.length, 0);

  // Espresso & Powders schedule defaults
  assert.equal(getFloorEspressoPowderSchedule(f13), 'last_run');
  assert.equal(getFloorEspressoPowderSchedule(f14), 'last_run');
  assert.equal(getFloorEspressoPowderSchedule(f16), 'weekly');
  assert.equal(getFloorEspressoPowderSchedule(f17), 'weekly');
  assert.equal(getFloorEspressoPowderSchedule(f19), 'weekly');
  assert.equal(getFloorEspressoPowderSchedule(f2140), 'daily');

  const vanilla = data.items.find((i) => i.id === 'item-french-vanilla');
  assert.equal(getSupplyEffectiveSchedule(f13, vanilla), 'last_run');
  assert.equal(getSupplyEffectiveSchedule(f16, vanilla), 'weekly');

  // Floor 16 (weekly big containers): Finish Floor ignores unchecked weekly espresso/powders
  // Fill milks & daily supplies on 16 so Morning/Daily check passes without touching weekly powders
  for (const it of data.items) {
    if (!isItemEnabledOnLocation(f16, it, catMap)) continue;
    if (it.tracksExpiration) setLocationItemCount(data, f16.id, it.id, 1, tueMorning);
    else if (getSupplyEffectiveSchedule(f16, it) !== 'weekly') toggleSupplyChecked(data, f16.id, it.id, tueMorning);
  }
  assert.equal(getFloorFinishCheck(data, f16.id, tueMorning, 'morning').needsWarning, false);

  // Checking weekly espresso/powders on Floor 16 stays green past 3:00 PM daily reset and resets only Sunday 3:00 PM
  const updatedIds = checkAllWeeklyEspressoSupplies(data, f16.id, tueMorning);
  assert.ok(updatedIds.length > 0);
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f16, vanilla), vanilla, tueMorning, { location: f16 }), 'ok');
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f16, vanilla), vanilla, tueEvening, { location: f16 }), 'ok');
  assert.equal(getSupplyChecklistStatus(getLocationItemEntry(f16, vanilla), vanilla, sunAfter3, { location: f16 }), null);

  // Floors 13 & 14 (Last run, tested in full checkbox mode): Morning run ignores unchecked daily espresso/powders
  data.settings.minimalFloorView = false;
  f13.inventory['item-french-vanilla'].alwaysBring = false;
  for (const it of data.items) {
    if (!isItemEnabledOnLocation(f13, it, catMap)) continue;
    if (it.tracksExpiration) setLocationItemCount(data, f13.id, it.id, 1, tueMorning);
    else if (getSupplyEffectiveSchedule(f13, it) === 'daily' && !getLocationItemEntry(f13, it).alwaysBring) {
      toggleSupplyChecked(data, f13.id, it.id, tueMorning);
    }
  }
  assert.equal(getFloorFinishCheck(data, f13.id, tueMorning, 'morning').needsWarning, false);
  assert.equal(getFloorFinishCheck(data, f13.id, tueMorning, 'finishing').needsWarning, true);

  // Leading floor number & "needs" wording: "14 needs co2" and "floor 14 needs co2 tank" flag Next run (never Checked stocked!)
  f14.enabledItemIds.push('item-co2-tank');
  const bareCo2 = applyQuickLogCommand(data, '14 needs co2', tueMorning);
  assert.equal(bareCo2.ok, true);
  assert.equal(f14.inventory['item-co2-tank'].checkStatus, 'next');

  const floorCo2 = applyQuickLogCommand(data, 'floor 14 needs co2 tank now', tueMorning);
  assert.equal(floorCo2.ok, true);
  assert.equal(f14.inventory['item-co2-tank'].checkStatus, 'now');
});

test('v8 upgrade adds 10 Snacks only on 2130 and splits Floor 27 into Front & Back cleanly', () => {
  const now = localTime(2026, 12, 19, 10, 0);
  const v7 = createInitialData(now);
  v7.dataVersion = 7;
  v7.categories = v7.categories.filter((c) => c.id !== 'cat-snacks');
  v7.items = v7.items.filter((i) => !i.id.startsWith('item-snack-'));
  v7.locations = v7.locations.filter((l) => l.id !== 'loc-27-back');
  const old27 = v7.locations.find((l) => l.id === 'loc-27');
  old27.name = '27';
  old27.disabledItemIds = ['item-skim-milk', 'item-coconut-milk'];
  setLocationItemCount(v7, 'loc-27', 'item-whole-milk', 0.5, now);

  const data = migrateData(v7);
  assert.equal(data.dataVersion, 15);
  const catMap = buildCategoryMap(data.categories);

  const front = data.locations.find((l) => l.id === 'loc-27');
  const back = data.locations.find((l) => l.id === 'loc-27-back');
  const f2130 = data.locations.find((l) => l.id === 'loc-21-2130');

  assert.equal(front.name, '27 - Front');
  assert.equal(back.name, '27 - Back');
  assert.equal(front.inventory['item-whole-milk'].activeCount, 0.5);
  assert.equal(front.hasFruitCheck, false);
  assert.equal(front.cleanTimerMinutes, 0);

  // Front: has Nespresso pods/sugar/milk, NO tableware/supplies/espresso/powders/CO2/Flavia
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-nesp-forte'), catMap), true);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-flavia-peets-french-roast'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-cups'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-lids'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-stirrers'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-sleeves'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-forks'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-plates'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-compass-emblem'), catMap), false);
  assert.equal(isItemEnabledOnLocation(front, data.items.find((i) => i.id === 'item-co2-tank'), catMap), false);

  // Back: ONLY Compass Emblem espresso, tableware ON, NO CO2/pods/Flavia/powders
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-compass-emblem'), catMap), true);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-illy-regular'), catMap), false);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-nesp-forte'), catMap), false);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-flavia-peets-french-roast'), catMap), false);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-french-vanilla'), catMap), false);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-co2-tank'), catMap), false);
  assert.equal(isItemEnabledOnLocation(back, data.items.find((i) => i.id === 'item-forks'), catMap), true);

  // Snacks: all 10 ON on 2130, OFF on Front/Back
  const snacks = data.items.filter((i) => i.categoryId === 'cat-snacks');
  assert.equal(snacks.length, 10);
  for (const s of snacks) {
    assert.equal(isItemEnabledOnLocation(f2130, s, catMap), true);
    assert.equal(isItemEnabledOnLocation(front, s, catMap), false);
    assert.equal(isItemEnabledOnLocation(back, s, catMap), false);
  }

  // Quick Log: "27 back", "27 front", "pistachos", "blue almond"
  assert.equal(applyQuickLogCommand(data, '27 back needs compass', now).ok, true);
  assert.equal(back.inventory['item-compass-emblem'].checkStatus, 'next');

  assert.equal(applyQuickLogCommand(data, '27 front needs forte now', now).ok, true);
  assert.equal(front.inventory['item-nesp-forte'].checkStatus, 'now');

  assert.equal(applyQuickLogCommand(data, '2130 needs pistachos and blue almond', now).ok, true);
  assert.equal(f2130.inventory['item-snack-pistachios'].activeCount, 0.25);
  assert.equal(f2130.inventory['item-snack-blue-almond'].activeCount, 0.25);
  assert.equal(f2130.inventory['item-almond-milk']?.activeCount ?? null, null);
});

test('v12 adds 9 Flavia (3x3) + 12 Nespresso flavors and upgrades 2130 snacks to rough levels + expiration dates', () => {
  const now = localTime(2026, 12, 23, 9, 45);
  const v11 = createInitialData(now);
  v11.dataVersion = 11;
  // Simulate v11 generic pods & checklist snacks
  v11.items = v11.items.filter(
    (it) => !FLAVIA_POD_ITEM_IDS.includes(it.id) && !NESPRESSO_POD_ITEM_IDS.includes(it.id)
  );
  v11.items.push(
    { id: 'item-flavia-packets', name: 'Flavia Packets', categoryId: 'cat-pods', unit: 'boxes', trackMode: 'level', tracksExpiration: false, requiresMachine: true, bringTiming: 'finishing', defaultTarget: 1, defaultLowAt: 0.25 },
    { id: 'item-nespresso-pods', name: 'Nespresso Pods', categoryId: 'cat-pods', unit: 'boxes', trackMode: 'level', tracksExpiration: false, requiresMachine: true, bringTiming: 'finishing', defaultTarget: 1, defaultLowAt: 0.25 }
  );
  for (const it of v11.items) {
    if (it.categoryId === 'cat-snacks') {
      it.trackMode = 'count';
      it.tracksExpiration = false;
    }
  }
  const f2140Old = v11.locations.find((l) => l.id === 'loc-21-2140');
  f2140Old.machines[0].usedItemIds = ['item-flavia-packets'];
  const f27Old = v11.locations.find((l) => l.id === 'loc-27');
  f27Old.machines[0].usedItemIds = ['item-nespresso-pods'];

  const data = migrateData(v11);
  assert.equal(data.dataVersion, 15);

  // Flavia 10 in exact shelf order (original 3x3 + Cocoa Bliss)
  const flaviaItems = data.items.filter((it) => it.podBrand === 'flavia');
  assert.deepEqual(
    flaviaItems.map((it) => it.id),
    FLAVIA_POD_ITEM_IDS
  );
  assert.equal(flaviaItems.length, 10);
  assert.ok(flaviaItems.some((it) => it.name === 'Cocoa Bliss'));
  assert.ok(flaviaItems.some((it) => it.name === 'Bright Lemon'));
  assert.ok(flaviaItems.some((it) => it.name === 'Bright Chai Spice'));
  assert.ok(flaviaItems.some((it) => it.name === 'Lavazza Decaf'));
  assert.ok(flaviaItems.some((it) => it.name === "Peet's French Roast"));
  assert.ok(flaviaItems.some((it) => it.name === 'Bright English Breakfast'));
  assert.ok(flaviaItems.some((it) => it.name === 'Starbucks Veranda'));
  assert.ok(flaviaItems.some((it) => it.name === 'Alterra French Vanilla'));

  // Nespresso 12 flavors
  const nespItems = data.items.filter((it) => it.podBrand === 'nespresso');
  assert.equal(nespItems.length, 12);

  const catMap = buildCategoryMap(data.categories);
  const f2140 = data.locations.find((l) => l.id === 'loc-21-2140');
  const f2130 = data.locations.find((l) => l.id === 'loc-21-2130');
  const f27 = data.locations.find((l) => l.id === 'loc-27');
  assert.equal(flaviaItems.every((it) => isItemEnabledOnLocation(f2140, it, catMap)), true);
  assert.equal(nespItems.every((it) => isItemEnabledOnLocation(f27, it, catMap)), true);

  // Floor 2130 snacks: rough levels (Full=1, Half=0.5 fine, Almost out=0.25 low, Out=0 out) + expiration dates
  const kind = data.items.find((i) => i.id === 'item-snack-kind');
  assert.equal(kind.trackMode, 'rough');
  assert.equal(kind.tracksExpiration, true);

  setLocationItemCount(data, f2130.id, kind.id, 0.5, now);
  assert.equal(getItemStockStatus(getLocationItemEntry(f2130, kind), kind), 'ok');

  setLocationItemCount(data, f2130.id, kind.id, 0.25, now);
  assert.equal(getItemStockStatus(getLocationItemEntry(f2130, kind), kind), 'low');

  addLocationExpiration(data, f2130.id, kind.id, '2026-12-10', 1, null, now);
  const alerts = computeAlerts(data, now);
  assert.equal(alerts.expired.length, 1);
  assert.equal(alerts.low.length, 1);

  // Setting snack Out clears its old expiration dates
  setLocationItemCount(data, f2130.id, kind.id, 0, now);
  assert.equal(f2130.expirations.filter((e) => e.itemId === kind.id).length, 0);
  assert.equal(getItemStockStatus(getLocationItemEntry(f2130, kind), kind), 'out');

  // Quick Log rough snack commands work cleanly
  assert.equal(applyQuickLogCommand(data, 'pistachios almost out on 2130', now).ok, true);
  assert.equal(f2130.inventory['item-snack-pistachios'].activeCount, 0.25);
});

test('v13 adds Cocoa Bliss on upgrade and records/undoes changes across Settings actionHistory (supplies, reminders, Bring list, dates, Quick Log)', () => {
  const now = localTime(2026, 12, 23, 11, 15);
  const v12 = createInitialData(now);
  v12.dataVersion = 12;
  v12.items = v12.items.filter((it) => it.id !== 'item-flavia-cocoa-bliss');
  delete v12.actionHistory;
  const f2140Old = v12.locations.find((l) => l.id === 'loc-21-2140');
  f2140Old.machines[0].usedItemIds = f2140Old.machines[0].usedItemIds.filter(
    (id) => id !== 'item-flavia-cocoa-bliss'
  );

  const data = migrateData(v12);
  assert.equal(data.dataVersion, 15);
  assert.ok(Array.isArray(data.actionHistory));
  const f2140 = data.locations.find((l) => l.id === 'loc-21-2140');
  const f27 = data.locations.find((l) => l.id === 'loc-27');
  const f17 = data.locations.find((l) => l.id === 'loc-17');
  const catMap = buildCategoryMap(data.categories);
  const cocoa = data.items.find((it) => it.id === 'item-flavia-cocoa-bliss');
  assert.ok(cocoa);
  assert.equal(isItemEnabledOnLocation(f2140, cocoa, catMap), true);
  assert.equal(isItemEnabledOnLocation(f27, cocoa, catMap), false);

  // 1. Supply alert fulfilled -> recorded -> Undo restores it
  setSupplyPriority(data, f17.id, 'item-cups', 'now', now);
  const prevSlot = { ...getLocationItemEntry(f17, { id: 'item-cups' }) };
  setSupplyPriority(data, f17.id, 'item-cups', 'ok', now);
  const histSupply = recordActionHistory(
    data,
    '17 — Cups filled',
    { kind: 'inventory', locationId: f17.id, itemId: 'item-cups', prevSlot, prevLastCheckedAt: f17.lastCheckedAt },
    now
  );
  assert.equal(f17.inventory['item-cups'].checkStatus, 'ok');
  assert.equal(undoHistoryEntry(data, histSupply.id).ok, true);
  assert.equal(f17.inventory['item-cups'].checkStatus, 'now');

  // 2. Deleted reminder -> Undo restores it
  const rem = addFloorReminder(data, f17.id, 'Wipe counter', 'next', now);
  const remCopy = { ...rem };
  deleteFloorReminder(data, f17.id, rem.id);
  const histRem = recordActionHistory(
    data,
    'Deleted reminder',
    { kind: 'reminder_restore', locationId: f17.id, reminder: remCopy },
    now
  );
  assert.equal(f17.reminders.length, 0);
  assert.equal(undoHistoryEntry(data, histRem.id).ok, true);
  assert.equal(f17.reminders.length, 1);
  assert.equal(f17.reminders[0].text, 'Wipe counter');

  // 3. Bring list delivery -> Undo restores it
  const bringSnap = markBringLineDelivered(data, f17.id, 'item-cups', { isChecklistSupply: true }, now);
  const histBring = recordActionHistory(data, 'Bring list — Cups placed', bringSnap, now);
  assert.equal(f17.inventory['item-cups'].checkStatus, 'ok');
  assert.equal(undoHistoryEntry(data, histBring.id).ok, true);
  assert.equal(f17.inventory['item-cups'].checkStatus, 'now');

  // 4. Quick Log auto-records in actionHistory & Undo from history restores it
  const qRes = applyQuickLogCommand(data, 'whole milk out on 27 front', now);
  assert.equal(qRes.ok, true);
  const qHist = data.actionHistory[0];
  assert.ok(qHist.label.startsWith('Quick Log:'));
  assert.equal(undoHistoryEntry(data, qHist.id).ok, true);
  assert.equal(f27.inventory['item-whole-milk'].activeCount, null);
  assert.equal(data.quickLog[0].undone, true);
});

test('v9 features: Can wait auto-promotion, OUT clears milk dates, replace swaps dates with Undo, Check all, Alert hierarchy, and milk priority override', () => {
  const wed = localTime(2026, 12, 16, 10, 0);
  const thu = localTime(2026, 12, 17, 10, 0);

  // v8 -> v9 migration clears legacy cleanTimerMinutes and preserves counts + photoDataUrl
  const v8 = createInitialData(wed);
  v8.dataVersion = 8;
  const f17v8 = v8.locations.find((l) => l.id === 'loc-17');
  f17v8.cleanTimerMinutes = 30;
  f17v8.expirations.push({
    id: 'exp-old',
    itemId: 'item-oat-milk',
    date: '2026-12-20',
    qty: 1,
    fullness: 'Full',
    photoDataUrl: 'data:image/jpeg;base64,AAAA',
    createdAt: wed.toISOString(),
  });
  const data = migrateData(v8);
  assert.equal(data.dataVersion, 15);
  const f17 = data.locations.find((l) => l.id === 'loc-17');
  assert.equal(f17.cleanTimerMinutes, 0);
  assert.equal(f17.expirations[0].photoDataUrl, 'data:image/jpeg;base64,AAAA');

  // Quick Log: "replaced oat milk June 17 on floor 17" removes old oat milk date(s) & adds 2027-06-17
  const rep = applyQuickLogCommand(data, 'replaced oat milk June 17 on floor 17', wed);
  assert.equal(rep.ok, true);
  assert.equal(f17.expirations.length, 1);
  assert.equal(f17.expirations[0].date, '2027-06-17');

  // Full Undo restores old expiration date & photoDataUrl and removes the new one
  assert.equal(undoQuickLogEntry(data, rep.entry.id), true);
  assert.equal(f17.expirations.length, 1);
  assert.equal(f17.expirations[0].date, '2026-12-20');
  assert.equal(f17.expirations[0].photoDataUrl, 'data:image/jpeg;base64,AAAA');

  // Clicking OUT (0) on milk clears its expiration date(s)
  setLocationItemCount(data, f17.id, 'item-oat-milk', 0, wed);
  assert.equal(f17.expirations.length, 0);

  // Can wait auto-promotes to Needed next run after 1 day (supply, milk override, reminder)
  setSupplyPriority(data, f17.id, 'item-cups', 'wait', wed);
  setLocationItemCount(data, f17.id, 'item-whole-milk', 0.5, wed);
  setMilkAlertPriority(data, f17.id, 'item-whole-milk', 'wait', wed);
  const rem = addFloorReminder(data, f17.id, 'Check filter', 'wait', wed);

  // Same day -> still wait
  assert.equal(promoteAgedCanWaitItems(data, wed), false);
  assert.equal(f17.inventory['item-cups'].checkStatus, 'wait');
  assert.equal(f17.inventory['item-whole-milk'].milkAlertPriority, 'wait');
  assert.equal(rem.priority, 'wait');

  // Next day -> auto-promoted to next!
  assert.equal(syncWorkdayRollover(data, thu), true);
  assert.equal(f17.inventory['item-cups'].checkStatus, 'next');
  assert.equal(f17.inventory['item-whole-milk'].milkAlertPriority, 'next');
  assert.equal(rem.priority, 'next');

  // Exact alert hierarchy ranks (Needed next run & Expiring soon ABOVE Out of milk!)
  assert.ok(getUrgencyRank('expired') < getUrgencyRank('now'));
  assert.ok(getUrgencyRank('now') < getUrgencyRank('expiring_soon'));
  assert.ok(getUrgencyRank('expiring_soon') < getUrgencyRank('next'));
  assert.ok(getUrgencyRank('next') < getUrgencyRank('out'));
  assert.ok(getUrgencyRank('out') < getUrgencyRank('low'));
  assert.ok(getUrgencyRank('low') < getUrgencyRank('wait'));

  // Direct replaceMilkExpiration swaps old date(s) -> Full + new date, with full Undo
  addLocationExpiration(data, f17.id, 'item-2pct-milk', '2026-12-10', 1, 'Full', thu);
  setLocationItemCount(data, f17.id, 'item-2pct-milk', 0.5, thu);
  const repl = replaceMilkExpiration(data, f17.id, 'item-2pct-milk', '2027-01-20', thu);
  assert.ok(repl);
  assert.equal(f17.inventory['item-2pct-milk'].activeCount, 1);
  assert.deepEqual(
    f17.expirations.filter((e) => e.itemId === 'item-2pct-milk').map((e) => e.date),
    ['2027-01-20']
  );
  assert.equal(undoBatchAction(data, repl.undoSnapshot), true);
  assert.equal(f17.inventory['item-2pct-milk'].activeCount, 0.5);
  assert.deepEqual(
    f17.expirations.filter((e) => e.itemId === 'item-2pct-milk').map((e) => e.date),
    ['2026-12-10']
  );

  // Milk override moves Out of milk to Needed now (distinct from default plum Out list)
  const alertsBefore = computeAlerts(data, thu);
  assert.equal(alertsBefore.out.length, 1);
  assert.equal(alertsBefore.checklistNow.length, 0);
  setMilkAlertPriority(data, f17.id, 'item-oat-milk', 'now', thu);
  const alertsAfter = computeAlerts(data, thu);
  assert.equal(alertsAfter.out.length, 0);
  assert.equal(alertsAfter.checklistNow.length, 1);

  // Check all category items marks ONLY uncounted milks Full (preserves Low/OUT) & supports Undo
  const milkRes = checkAllCategoryItems(data, f17.id, 'cat-milk', thu);
  assert.ok(milkRes.updatedIds.includes('item-almond-milk'));
  assert.equal(f17.inventory['item-oat-milk'].activeCount, 0); // OUT preserved
  assert.equal(f17.inventory['item-whole-milk'].activeCount, 0.5); // Low preserved
  assert.equal(f17.inventory['item-almond-milk'].activeCount, 1); // Uncounted -> Full
  assert.equal(undoBatchAction(data, milkRes.undoSnapshot), true);
  assert.equal(f17.inventory['item-almond-milk'].activeCount, null);

  // Mark all reminders done + Undo
  const remRes = markAllRemindersDone(data, f17.id, thu);
  assert.equal(remRes.updatedIds.length, 1);
  assert.equal(rem.done, true);
  assert.equal(undoBatchAction(data, remRes.undoSnapshot), true);
  assert.equal(rem.done, false);
});

test('v3.4.1 fixes: Quick Log pod flavors ("14 needs veranda and lemon") and individual milk date replacement', () => {
  const data = createInitialData();
  const mon = new Date(2026, 11, 28, 9, 0, 0);
  const f14 = data.locations.find((l) => l.id === 'loc-14');
  const f27Front = data.locations.find((l) => l.id === 'loc-27');
  const f27Back = data.locations.find((l) => l.id === 'loc-27-back');

  // 1. "14 needs veranda and lemon" flags BOTH Starbucks Veranda and Bright Lemon on Floor 14 as next run
  const q1 = applyQuickLogCommand(data, '14 needs veranda and lemon', mon);
  assert.equal(q1.ok, true, q1.message);
  assert.equal(f14.inventory['item-flavia-starbucks-veranda']?.checkStatus, 'next');
  assert.equal(f14.inventory['item-flavia-bright-lemon']?.checkStatus, 'next');
  assert.equal(undoBatchAction(data, q1.entry.undoSnapshot), true);
  assert.equal(f14.inventory['item-flavia-starbucks-veranda']?.checkStatus ?? null, null);
  assert.equal(f14.inventory['item-flavia-bright-lemon']?.checkStatus ?? null, null);

  // Other Flavia / Nespresso short aliases + location-aware "colombia" disambiguation
  const q2 = applyQuickLogCommand(data, '14 needs cocoa bliss and chai spice', mon);
  assert.equal(q2.ok, true, q2.message);
  assert.equal(f14.inventory['item-flavia-cocoa-bliss']?.checkStatus, 'next');
  assert.equal(f14.inventory['item-flavia-bright-chai-spice']?.checkStatus, 'next');

  const q3 = applyQuickLogCommand(data, '14 needs colombia', mon);
  assert.equal(q3.ok, true, q3.message);
  assert.equal(f14.inventory['item-flavia-alterra-colombia']?.checkStatus, 'next');

  const q4 = applyQuickLogCommand(data, '27 front needs forte, caramelo and colombia', mon);
  assert.equal(q4.ok, true, q4.message);
  assert.equal(f27Front.inventory['item-nesp-forte']?.checkStatus, 'next');
  assert.equal(f27Front.inventory['item-nesp-caramelo']?.checkStatus, 'next');
  assert.equal(f27Front.inventory['item-nesp-colombia']?.checkStatus, 'next');

  // 2. Two milks expiring tomorrow on Floor 27 - Back -> Replace ONE leaves the SECOND untouched (even if same date!)
  setLocationItemCount(data, f27Back.id, 'item-whole-milk', 2, mon);
  const exp1 = addLocationExpiration(data, f27Back.id, 'item-whole-milk', '2026-12-29', 1, 'Full', mon);
  const exp2 = addLocationExpiration(data, f27Back.id, 'item-whole-milk', '2026-12-29', 1, 'Full', mon);
  assert.notEqual(exp1.id, exp2.id);

  const replOne = replaceMilkExpiration(data, f27Back.id, 'item-whole-milk', '2027-01-14', mon, {
    expirationId: exp1.id,
  });
  assert.ok(replOne);
  assert.equal(replOne.removedCount, 1);
  assert.equal(f27Back.inventory['item-whole-milk'].activeCount, 2); // kept 2 jugs!
  const remainingDates = f27Back.expirations
    .filter((e) => e.itemId === 'item-whole-milk')
    .sort((a, b) => a.date.localeCompare(b.date));
  assert.equal(remainingDates.length, 2);
  assert.deepEqual(
    remainingDates.map((e) => e.date),
    ['2026-12-29', '2027-01-14']
  );
  assert.equal(remainingDates[0].id, exp2.id);

  // Undo restores the exact original pair
  assert.equal(undoBatchAction(data, replOne.undoSnapshot), true);
  const restored = f27Back.expirations.filter((e) => e.itemId === 'item-whole-milk');
  assert.equal(restored.length, 2);
  assert.ok(restored.some((e) => e.id === exp1.id && e.date === '2026-12-29'));
  assert.ok(restored.some((e) => e.id === exp2.id && e.date === '2026-12-29'));
});

test('v3.5.0 (data v14): Notes + chat notes, "14 needs half" = OUT (0), Straws (2100 + global Quick Log), and minimal floor view', () => {
  const now = localTime(2026, 12, 30, 10, 0);

  // Upgrade v13 -> v14 adds Straws (only on 2100), notes[], and minimalFloorView: true
  const v13 = createInitialData(now);
  v13.dataVersion = 13;
  v13.items = v13.items.filter((i) => i.id !== 'item-straws');
  delete v13.notes;
  delete v13.settings.minimalFloorView;
  const data = migrateData(v13);
  assert.equal(data.dataVersion, 15);
  assert.equal(data.settings.minimalFloorView, true);
  assert.deepEqual(data.notes, []);

  const catMap = buildCategoryMap(data.categories);
  const straws = data.items.find((i) => i.id === 'item-straws');
  assert.ok(straws);
  const f2100 = data.locations.find((l) => l.id === 'loc-21-2100');
  const f14 = data.locations.find((l) => l.id === 'loc-14');
  assert.equal(isItemEnabledOnLocation(f2100, straws, catMap), true);
  assert.equal(isItemEnabledOnLocation(f14, straws, catMap), false);

  // Straws works globally via Quick Log: turns it on for Floor 14 + flags it, and Undo reverses both!
  const qStraws14 = applyQuickLogCommand(data, '14 needs straws', now);
  assert.equal(qStraws14.ok, true, qStraws14.message);
  assert.equal(isItemEnabledOnLocation(f14, straws, catMap), true);
  assert.equal(f14.inventory['item-straws'].checkStatus, 'next');
  assert.equal(undoQuickLogEntry(data, qStraws14.entry.id), true);
  assert.equal(isItemEnabledOnLocation(f14, straws, catMap), false);
  assert.equal(f14.inventory['item-straws'].checkStatus ?? null, null);

  // 2100 needs straws flags directly
  const qStraws2100 = applyQuickLogCommand(data, '2100 needs straws now', now);
  assert.equal(qStraws2100.ok, true, qStraws2100.message);
  assert.equal(f2100.inventory['item-straws'].checkStatus, 'now');

  // "14 needs half" -> Half & Half = OUT (0), NOT 0.5!
  const qHalf = applyQuickLogCommand(data, '14 needs half', now);
  assert.equal(qHalf.ok, true, qHalf.message);
  assert.equal(f14.inventory['item-half-and-half'].activeCount, 0);
  // Explicitly saying "half full" or "low" STILL sets 0.5
  const qHalfLow = applyQuickLogCommand(data, '14 half is half full', now);
  assert.equal(qHalfLow.ok, true, qHalfLow.message);
  assert.equal(f14.inventory['item-half-and-half'].activeCount, 0.5);

  // Notes via chat box (general & floor-tagged) + Undo + CRUD
  const qGenNote = applyQuickLogCommand(data, 'note buy more tape and labels', now);
  assert.equal(qGenNote.ok, true, qGenNote.message);
  assert.equal(data.notes.length, 1);
  assert.equal(data.notes[0].locationId, null);
  assert.equal(data.notes[0].text, 'buy more tape and labels');

  const qFloorNote = applyQuickLogCommand(data, 'note 14 cabinet latch is loose', now);
  assert.equal(qFloorNote.ok, true, qFloorNote.message);
  assert.equal(data.notes.length, 2);
  assert.equal(data.notes[0].locationId, f14.id);
  assert.equal(data.notes[0].text, 'cabinet latch is loose');

  assert.equal(undoQuickLogEntry(data, qFloorNote.entry.id), true);
  assert.equal(data.notes.length, 1);

  const manualNote = addNote(data, 'Check cart wheels', { locationId: null }, now);
  assert.equal(updateNoteText(data, manualNote.id, 'Check front cart wheels', now), true);
  assert.equal(toggleNoteDone(data, manualNote.id, now), true);
  assert.equal(manualNote.done, true);
  assert.equal(deleteNote(data, manualNote.id), true);

  // Minimal floor view hides unflagged cups/sugar/supplies from finish warnings, keeps Milks & Pods!
  assert.equal(isVisualCheckMinimalItem(data.items.find((i) => i.id === 'item-cups')), true);
  assert.equal(isVisualCheckMinimalItem(data.items.find((i) => i.id === 'item-flavia-starbucks-veranda')), false);
  const f14MilksAndPods = data.items.filter(
    (it) => isItemEnabledOnLocation(f14, it, catMap) && !isVisualCheckMinimalItem(it)
  );
  for (const it of f14MilksAndPods) {
    if (it.tracksExpiration) setLocationItemCount(data, f14.id, it.id, 1, now);
    else toggleSupplyChecked(data, f14.id, it.id, now);
  }
  assert.equal(getFloorFinishCheck(data, f14.id, now, 'finishing').needsWarning, false);
});

test('v4.0.0 (data v15): dark mode default, addNewMilkCarton keeps old date+count, Quick Log live preview & "&" splitting', () => {
  const now = localTime(2026, 12, 31, 10, 0);

  // Upgrade v14 -> v15 defaults themeMode to 'dark' without touching user data
  const v14 = createInitialData(now);
  v14.dataVersion = 14;
  delete v14.settings.themeMode;
  const data = migrateData(v14);
  assert.equal(data.dataVersion, 15);
  assert.equal(data.settings.themeMode, 'dark');

  const f14 = data.locations.find((l) => l.id === 'loc-14');

  // Add a fresh carton alongside a low older carton: BOTH dates stay & count adds +1!
  setLocationItemCount(data, f14.id, 'item-whole-milk', 0.5, now);
  const oldExp = addLocationExpiration(data, f14.id, 'item-whole-milk', '2027-01-01', 1, '1/2', now);
  const added = addNewMilkCarton(data, f14.id, 'item-whole-milk', '2027-01-15', 1, now);
  assert.ok(added);
  assert.equal(f14.inventory['item-whole-milk'].activeCount, 1.5);
  const wholeExps = f14.expirations.filter((e) => e.itemId === 'item-whole-milk');
  assert.deepEqual(wholeExps.map((e) => e.date), ['2027-01-01', '2027-01-15']);
  assert.equal(wholeExps[0].id, oldExp.id);

  // Undo restores 0.5 and ONLY the older carton date
  assert.equal(undoBatchAction(data, added.undoSnapshot), true);
  assert.equal(f14.inventory['item-whole-milk'].activeCount, 0.5);
  assert.deepEqual(
    f14.expirations.filter((e) => e.itemId === 'item-whole-milk').map((e) => e.date),
    ['2027-01-01']
  );

  // Live preview does NOT mutate real data & supports '&' splitting!
  const beforeStraws = Boolean(f14.enabledItemIds.includes('item-straws'));
  const prev = previewQuickLogCommand(data, 'half out, oat exp jan 12, veranda & straws', now, {
    defaultLocationId: f14.id,
  });
  assert.equal(prev.ok, true, prev.message);
  assert.equal(prev.items.length, 4);
  assert.equal(f14.inventory['item-half-and-half']?.activeCount ?? null, null);
  assert.equal(f14.enabledItemIds.includes('item-straws'), beforeStraws);
});
