import test from 'node:test';
import assert from 'node:assert/strict';

import {
  classifyExpiration,
  daysBetweenLocalDates,
  daysUntilDate,
  getBackupReminderStatus,
  getDefaultRunId,
  getFloorCleanTimerStatus,
  getLocalDateString,
  getLocalWeekKey,
  getMachineTaskTimerStatus,
  getWorkdayDateString,
  getWorkdayWeekKey,
  isAfterWorkdayReset,
  isDailyCleanDone,
  isFinishingCleanDone,
  isFriday,
  isFruitCheckDone,
  isMachineTaskDone,
  isMorningCleanDone,
  isTwiceDailyTaskDone,
  isWeeklyCleanDone,
  parseFlexibleDateInput,
  parseLocalDateString,
  parseNaturalDateMatch,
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

test('daily cleaning resets cleanly at 3:00 PM ready for next workday', () => {
  const day1Morning = localTime(2026, 12, 15, 9, 15, 0);
  const beforeReset = localTime(2026, 12, 15, 14, 59, 59);
  const atThreePm = localTime(2026, 12, 15, 15, 0, 0);

  const entry = {
    lastDailyDate: getWorkdayDateString(day1Morning),
    lastDailyAt: day1Morning.toISOString(),
  };

  assert.equal(isDailyCleanDone(entry, day1Morning), true);
  assert.equal(isDailyCleanDone(entry, beforeReset), true);
  assert.equal(isDailyCleanDone(entry, atThreePm), false);
});

test('twice-daily machine task resets after 12h or at 3:00 PM workday reset', () => {
  const morningRinse = localTime(2026, 12, 15, 8, 0, 0);
  const task = {
    schedule: 'twice_daily',
    lastDoneAt: morningRinse.toISOString(),
    lastDoneDate: getWorkdayDateString(morningRinse),
  };

  // Still done at 2:59 PM (same workday & < 12h)
  assert.equal(isTwiceDailyTaskDone(task, localTime(2026, 12, 15, 14, 59, 0)), true);
  assert.equal(isMachineTaskDone(task, localTime(2026, 12, 15, 14, 59, 0)), true);

  // Resets at 3:00 PM for next day prep
  assert.equal(isMachineTaskDone(task, localTime(2026, 12, 15, 15, 0, 0)), false);
});

test('Friday weekly cleaning, Friday machine task, and Friday reserve refill visibility', () => {
  const tue = localTime(2026, 12, 15, 8, 0, 0);
  const thuBefore3 = localTime(2026, 12, 17, 14, 0, 0);
  const thuAfter3 = localTime(2026, 12, 17, 15, 5, 0);
  const fri = localTime(2026, 12, 18, 9, 0, 0);
  const sunBefore3 = localTime(2026, 12, 20, 14, 59, 0);
  const sunAfter3 = localTime(2026, 12, 20, 15, 0, 0);

  assert.equal(isFriday(fri), true);
  assert.equal(isFriday(tue), false);
  assert.equal(shouldShowWeeklyClean(tue, false), false);
  assert.equal(shouldShowWeeklyClean(thuBefore3, false), false);
  assert.equal(shouldShowWeeklyClean(thuAfter3, false), true); // Prepping Friday after 3 PM!
  assert.equal(shouldShowWeeklyClean(fri, false), true);
  assert.equal(shouldShowWeeklyClean(tue, true), true);

  assert.equal(shouldShowFridayReserveRefill(tue, false), false);
  assert.equal(shouldShowFridayReserveRefill(fri, false), true);
  assert.equal(shouldShowFridayReserveRefill(tue, true), true);

  const fridayBrewerTask = {
    schedule: 'weekly',
    weeklyDay: 5,
    lastDoneWeekKey: getWorkdayWeekKey(fri),
    lastDoneAt: fri.toISOString(),
  };

  assert.equal(shouldShowMachineTask(fridayBrewerTask, tue, false), false);
  assert.equal(shouldShowMachineTask(fridayBrewerTask, fri, false), true);
  assert.equal(shouldShowMachineTask(fridayBrewerTask, tue, true), true);

  assert.equal(isMachineTaskDone(fridayBrewerTask, fri), true);
  assert.equal(isMachineTaskDone(fridayBrewerTask, localTime(2026, 12, 18, 14, 59, 0)), true);
  assert.equal(isMachineTaskDone(fridayBrewerTask, localTime(2026, 12, 18, 15, 0, 0)), false); // Week concludes Fri 3 PM!
  assert.equal(isMachineTaskDone(fridayBrewerTask, sunBefore3), false);
  assert.equal(isMachineTaskDone(fridayBrewerTask, sunAfter3), false);

  const weeklyEntry = {
    lastWeeklyWeekKey: getWorkdayWeekKey(fri),
    lastWeeklyAt: fri.toISOString(),
  };
  assert.equal(isWeeklyCleanDone(weeklyEntry, fri), true);
  assert.equal(isWeeklyCleanDone(weeklyEntry, localTime(2026, 12, 18, 14, 59, 0)), true);
  assert.equal(isWeeklyCleanDone(weeklyEntry, localTime(2026, 12, 18, 15, 0, 0)), false); // Week concludes Fri 3 PM!
});

test('backup reminder triggers only when more than 7 days have elapsed', () => {
  const created = localTime(2026, 12, 1, 10, 0, 0).toISOString();
  const sixDaysLater = localTime(2026, 12, 7, 10, 0, 0);
  const eightDaysLater = localTime(2026, 12, 9, 10, 0, 0);

  assert.equal(getBackupReminderStatus(null, created, sixDaysLater, 7).overdue, false);
  assert.equal(getBackupReminderStatus(null, created, eightDaysLater, 7).overdue, true);
});

test('getDefaultRunId picks Morning before 11:30 AM, Finishing 11:30–2:59 PM, and resets to Morning at 3:00 PM', () => {
  assert.equal(getDefaultRunId(localTime(2026, 12, 15, 6, 30, 0)), 'morning');
  assert.equal(getDefaultRunId(localTime(2026, 12, 15, 11, 29, 0)), 'morning');
  assert.equal(getDefaultRunId(localTime(2026, 12, 15, 11, 30, 0)), 'finishing');
  assert.equal(getDefaultRunId(localTime(2026, 12, 15, 14, 59, 0)), 'finishing');
  assert.equal(getDefaultRunId(localTime(2026, 12, 15, 15, 0, 0)), 'morning');
  assert.equal(isAfterWorkdayReset(localTime(2026, 12, 15, 14, 59, 0)), false);
  assert.equal(isAfterWorkdayReset(localTime(2026, 12, 15, 15, 0, 0)), true);
});

test('twice-daily machine rinse tracks Morning (6:30 AM) and Finishing (12:00 PM) runs separately', () => {
  const morning630 = localTime(2026, 12, 15, 6, 30, 0);
  const finishing1200 = localTime(2026, 12, 15, 12, 0, 0);
  const nextMorning = localTime(2026, 12, 16, 6, 30, 0);

  const task = {
    schedule: 'twice_daily',
    lastDoneAt: morning630.toISOString(),
    lastDoneDate: getLocalDateString(morning630),
    lastDoneMorningDate: getLocalDateString(morning630),
    lastDoneFinishingDate: null,
  };

  assert.equal(isMachineTaskDone(task, finishing1200, 'morning'), true);
  assert.equal(isMachineTaskDone(task, finishing1200, 'finishing'), false);

  task.lastDoneFinishingDate = getLocalDateString(finishing1200);
  assert.equal(isMachineTaskDone(task, finishing1200, 'finishing'), true);
  assert.equal(isMachineTaskDone(task, nextMorning, 'morning'), false);
  assert.equal(isMachineTaskDone(task, nextMorning, 'finishing'), false);
});

test('getMachineTaskTimerStatus tracks 30-minute cleaning countdown and clears when finished', () => {
  const start = localTime(2026, 12, 15, 6, 30, 0);
  const tenMinLater = localTime(2026, 12, 15, 6, 40, 0);
  const thirtyMinLater = localTime(2026, 12, 15, 7, 0, 0);

  const task = {
    schedule: 'daily',
    minutes: 30,
    startedAt: start.toISOString(),
    lastDoneAt: null,
    lastDoneDate: null,
  };

  const statusRunning = getMachineTaskTimerStatus(task, tenMinLater);
  assert.equal(statusRunning.isReady, false);
  assert.equal(statusRunning.remainingMinutes, 20);

  const statusReady = getMachineTaskTimerStatus(task, thirtyMinLater);
  assert.equal(statusReady.isReady, true);
  assert.equal(statusReady.remainingMinutes, 0);

  // Clear timer status once marked done today
  task.lastDoneAt = thirtyMinLater.toISOString();
  task.lastDoneDate = getLocalDateString(thirtyMinLater);
  assert.equal(getMachineTaskTimerStatus(task, thirtyMinLater), null);
});

test('generic Morning clean, Last run clean, Weekly fruit check, and 30m floor clean timer work across 3 PM & Sunday resets', () => {
  const tueMorning = localTime(2026, 12, 15, 7, 0, 0);
  const tueBefore3 = localTime(2026, 12, 15, 14, 59, 0);
  const tueAfter3 = localTime(2026, 12, 15, 15, 1, 0);
  const sunBefore3 = localTime(2026, 12, 20, 14, 0, 0);
  const sunAfter3 = localTime(2026, 12, 20, 15, 5, 0);

  const cleaningEntry = {
    lastMorningDate: getWorkdayDateString(tueMorning),
    lastFinishingDate: getWorkdayDateString(tueMorning),
    lastFruitWeekKey: getWorkdayWeekKey(tueMorning),
    timerStartedAt: tueMorning.toISOString(),
  };

  assert.equal(isMorningCleanDone(cleaningEntry, tueBefore3), true);
  assert.equal(isFinishingCleanDone(cleaningEntry, tueBefore3), true);
  assert.equal(isMorningCleanDone(cleaningEntry, tueAfter3), false);
  assert.equal(isFinishingCleanDone(cleaningEntry, tueAfter3), false);

  // Weekly fruit stays done through Friday 2:59 PM and resets when the week concludes Friday at 3:00 PM
  assert.equal(isFruitCheckDone(cleaningEntry, localTime(2026, 12, 18, 14, 59, 0)), true);
  assert.equal(isFruitCheckDone(cleaningEntry, localTime(2026, 12, 18, 15, 0, 0)), false);
  assert.equal(isFruitCheckDone(cleaningEntry, sunBefore3), false);
  assert.equal(isFruitCheckDone(cleaningEntry, sunAfter3), false);

  const floor = { cleanTimerMinutes: 30 };
  const running = getFloorCleanTimerStatus(cleaningEntry, floor, localTime(2026, 12, 15, 7, 10, 0));
  assert.equal(running.isReady, false);
  assert.equal(running.remainingMinutes, 20);
  const ready = getFloorCleanTimerStatus(cleaningEntry, floor, localTime(2026, 12, 15, 7, 30, 0));
  assert.equal(ready.isReady, true);
});

test('parseFlexibleDateInput and parseNaturalDateMatch support all date formats including 12/24', () => {
  const now = localTime(2026, 12, 16, 10, 0, 0);

  // Direct Add Date formats
  assert.equal(parseFlexibleDateInput('12/24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12/24/26', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12/24/2026', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12-24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12-24-2026', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12.24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('12.24.26', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('2026-12-24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('2026/12/24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('Dec 24', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('24 Dec', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('24-Dec-26', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('December 24, 2026', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('1/2', now), '2027-01-02');
  assert.equal(parseFlexibleDateInput('122426', now), '2026-12-24');
  assert.equal(parseFlexibleDateInput('tomorrow', now), '2026-12-17');
  assert.equal(parseFlexibleDateInput('+5 days', now), '2026-12-21');

  // Quick Log matching: accepts bare "12/24" without keyword while protecting "1/2 full" fullness fraction
  assert.equal(parseNaturalDateMatch('whole milk 12/24 in 27', now)?.dateStr, '2026-12-24');
  assert.equal(parseNaturalDateMatch('coconut 12-24 in 2140', now)?.dateStr, '2026-12-24');
  assert.equal(parseNaturalDateMatch('whole milk 1/2 full in 27', now), null);
  assert.equal(parseNaturalDateMatch('whole milk 1/2 full 12/24 in 27', now)?.dateStr, '2026-12-24');
  assert.equal(parseNaturalDateMatch('skim milk expires 1/2 in 2130', now)?.dateStr, '2027-01-02');
});

test('v3 Friday 3 PM week rollover and weekend milk expiration alerts trigger even with low threshold', () => {
  const thuAfter3 = localTime(2026, 12, 17, 15, 10, 0); // Prepping Friday
  const friMorning = localTime(2026, 12, 18, 9, 0, 0);
  const friBefore3 = localTime(2026, 12, 18, 14, 59, 0);
  const friAt3 = localTime(2026, 12, 18, 15, 0, 0);
  const monMorning = localTime(2026, 12, 21, 7, 0, 0);

  // Weeks conclude Friday at 3:00 PM local time
  assert.equal(getWorkdayWeekKey(friBefore3), '2026-12-14');
  assert.equal(getWorkdayWeekKey(friAt3), '2026-12-21');
  assert.equal(getWorkdayWeekKey(monMorning), '2026-12-21');

  // Even when expiringSoonDays = 1, Saturday (12/19) & Sunday (12/20) milk alerts on Thu>=3PM and Fri
  const satFromThu = classifyExpiration('2026-12-19', 1, thuAfter3);
  const sunFromThu = classifyExpiration('2026-12-20', 1, thuAfter3);
  assert.equal(satFromThu.status, 'expiring_soon');
  assert.equal(satFromThu.isWeekend, true);
  assert.equal(satFromThu.label, 'Expires Sat (weekend)');
  assert.equal(sunFromThu.status, 'expiring_soon');
  assert.equal(sunFromThu.isWeekend, true);
  assert.equal(sunFromThu.label, 'Expires Sun (weekend)');

  const sunFromFri = classifyExpiration('2026-12-20', 1, friMorning);
  assert.equal(sunFromFri.status, 'expiring_soon');
  assert.equal(sunFromFri.isWeekend, true);
  assert.equal(sunFromFri.label, 'Expires Sun (weekend)');

  // Friday after 3 PM still catches upcoming weekend milk
  const satFromFriAfter3 = classifyExpiration('2026-12-19', 1, friAt3);
  assert.equal(satFromFriAfter3.status, 'expiring_soon');
  assert.equal(satFromFriAfter3.isWeekend, true);

  // On Wednesday, Sunday (4 days out) is still ok with threshold 1
  const wed = localTime(2026, 12, 16, 10, 0, 0);
  assert.equal(classifyExpiration('2026-12-20', 1, wed).status, 'ok');
});
