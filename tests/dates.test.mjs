import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyExpiration,
  daysBetweenLocalDates,
  daysUntilDate,
  getBackupReminderStatus,
  getLocalDateString,
  getLocalWeekKey,
  isDailyCleanDone,
  isFriday,
  isMachineTaskDone,
  isTwiceDailyTaskDone,
  isWeeklyCleanDone,
  parseLocalDateString,
  shouldShowFridayReserveRefill,
  shouldShowMachineTask,
  shouldShowWeeklyClean,
} from '../js/dates.js';

function localTime(year, month, day, hour = 12, minute = 0, second = 0) {
  return new Date(year, month - 1, day, hour, minute, second, 0);
}

test('getLocalDateString uses local calendar date even late at night', () => {
  const lateNight = localTime(2026, 12, 15, 23, 55, 0);
  assert.equal(getLocalDateString(lateNight), '2026-12-15');

  const justAfterMidnight = localTime(2026, 12, 16, 0, 0, 1);
  assert.equal(getLocalDateString(justAfterMidnight), '2026-12-16');
});

test('parseLocalDateString validates real calendar dates and leap years', () => {
  assert.ok(parseLocalDateString('2026-12-15'));
  assert.equal(parseLocalDateString('2026-02-29'), null);
  assert.ok(parseLocalDateString('2028-02-29'));
  assert.equal(parseLocalDateString('2026-04-31'), null);
  assert.equal(parseLocalDateString('not-a-date'), null);
});

test('expiration math works cleanly with the new 3-day default threshold', () => {
  const now = localTime(2026, 12, 15, 22, 30, 0);

  assert.equal(classifyExpiration('2026-12-14', 3, now).status, 'expired');
  assert.equal(classifyExpiration('2026-12-15', 3, now).status, 'expiring_soon');
  assert.equal(classifyExpiration('2026-12-16', 3, now).status, 'expiring_soon');
  assert.equal(classifyExpiration('2026-12-17', 3, now).status, 'expiring_soon');
  assert.equal(classifyExpiration('2026-12-18', 3, now).status, 'expiring_soon'); // +3 days = soon
  assert.equal(classifyExpiration('2026-12-19', 3, now).status, 'ok'); // +4 days = ok

  // Custom threshold still works
  assert.equal(classifyExpiration('2026-12-18', 2, now).status, 'ok');
});

test('expiration math stays exact across Daylight Saving Time and year rollover', () => {
  const springBefore = localTime(2026, 3, 7, 23, 0, 0);
  assert.equal(daysUntilDate('2026-03-08', springBefore), 1);
  assert.equal(daysUntilDate('2026-03-09', springBefore), 2);

  const fallBefore = localTime(2026, 10, 31, 23, 0, 0);
  assert.equal(daysUntilDate('2026-11-02', fallBefore), 2);

  assert.equal(daysBetweenLocalDates('2026-12-30', '2027-01-02'), 3);
});

test('daily cleaning resets cleanly at local midnight', () => {
  const day1Morning = localTime(2026, 12, 15, 9, 15, 0);
  const day1Night = localTime(2026, 12, 15, 23, 59, 59);
  const day2Midnight = localTime(2026, 12, 16, 0, 0, 0);

  const entry = {
    lastDailyDate: getLocalDateString(day1Morning),
    lastDailyAt: day1Morning.toISOString(),
  };

  assert.equal(isDailyCleanDone(entry, day1Morning), true);
  assert.equal(isDailyCleanDone(entry, day1Night), true);
  assert.equal(isDailyCleanDone(entry, day2Midnight), false);
});

test('twice-daily machine task resets every 12 hours', () => {
  const morningRinse = localTime(2026, 12, 15, 8, 0, 0);
  const task = {
    schedule: 'twice_daily',
    lastDoneAt: morningRinse.toISOString(),
    lastDoneDate: getLocalDateString(morningRinse),
  };

  // Still done at 7:59 PM (11h59m later)
  assert.equal(isTwiceDailyTaskDone(task, localTime(2026, 12, 15, 19, 59, 0)), true);
  assert.equal(isMachineTaskDone(task, localTime(2026, 12, 15, 19, 59, 0)), true);

  // Resets right at 8:00 PM (12 hours later)
  assert.equal(isTwiceDailyTaskDone(task, localTime(2026, 12, 15, 20, 0, 0)), false);
  assert.equal(isMachineTaskDone(task, localTime(2026, 12, 15, 20, 0, 0)), false);
});

test('Friday weekly cleaning, Friday machine task, and Friday reserve refill visibility', () => {
  const tue = localTime(2026, 12, 15, 8, 0, 0);
  const fri = localTime(2026, 12, 18, 9, 0, 0);
  const sunNight = localTime(2026, 12, 20, 23, 59, 59);
  const nextMonMidnight = localTime(2026, 12, 21, 0, 0, 0);

  assert.equal(isFriday(fri), true);
  assert.equal(isFriday(tue), false);
  assert.equal(shouldShowWeeklyClean(tue, false), false);
  assert.equal(shouldShowWeeklyClean(fri, false), true);
  assert.equal(shouldShowWeeklyClean(tue, true), true);

  assert.equal(shouldShowFridayReserveRefill(tue, false), false);
  assert.equal(shouldShowFridayReserveRefill(fri, false), true);
  assert.equal(shouldShowFridayReserveRefill(tue, true), true);

  const fridayBrewerTask = {
    schedule: 'weekly',
    weeklyDay: 5,
    lastDoneWeekKey: getLocalWeekKey(fri),
    lastDoneAt: fri.toISOString(),
  };

  assert.equal(shouldShowMachineTask(fridayBrewerTask, tue, false), false);
  assert.equal(shouldShowMachineTask(fridayBrewerTask, fri, false), true);
  assert.equal(shouldShowMachineTask(fridayBrewerTask, tue, true), true);

  assert.equal(isMachineTaskDone(fridayBrewerTask, fri), true);
  assert.equal(isMachineTaskDone(fridayBrewerTask, sunNight), true);
  assert.equal(isMachineTaskDone(fridayBrewerTask, nextMonMidnight), false);

  const weeklyEntry = {
    lastWeeklyWeekKey: getLocalWeekKey(fri),
    lastWeeklyAt: fri.toISOString(),
  };
  assert.equal(isWeeklyCleanDone(weeklyEntry, fri), true);
  assert.equal(isWeeklyCleanDone(weeklyEntry, sunNight), true);
  assert.equal(isWeeklyCleanDone(weeklyEntry, nextMonMidnight), false);
});

test('backup reminder triggers only when more than 7 days have elapsed', () => {
  const created = localTime(2026, 12, 1, 10, 0, 0).toISOString();
  const sixDaysLater = localTime(2026, 12, 7, 10, 0, 0);
  const eightDaysLater = localTime(2026, 12, 9, 10, 0, 0);

  assert.equal(getBackupReminderStatus(null, created, sixDaysLater, 7).overdue, false);
  assert.equal(getBackupReminderStatus(null, created, eightDaysLater, 7).overdue, true);
});
