/**
 * Local date and time helpers.
 *
 * Every rule here uses the phone's LOCAL calendar and clock — never UTC —
 * because an Eastern/Pacific evening in UTC is already tomorrow.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const TWELVE_HOURS_MS = 12 * 60 * 60 * 1000;
export const WORKDAY_RESET_HOUR = 15; // 3:00 PM local time shifts into next workday prep

export const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

export function getWeekdayName(dayIndex) {
  return WEEKDAY_NAMES[Number(dayIndex)] || 'Friday';
}

/**
 * Formats a Date object as 'YYYY-MM-DD' in the device's local timezone.
 * @param {Date} [date]
 * @returns {string}
 */
export function getLocalDateString(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns true at or after 3:00 PM local time, when the app resets completed daily
 * walks and cleaning so you can prepare for the next day.
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isAfterWorkdayReset(now = new Date()) {
  return now.getHours() >= WORKDAY_RESET_HOUR;
}

/**
 * Returns a Date anchored at local noon for the active pantry workday.
 * Before 3:00 PM -> today's calendar day.
 * At or after 3:00 PM -> tomorrow's calendar day ("Getting ready for next day").
 * @param {Date} [now]
 * @returns {Date}
 */
export function getWorkdayDate(now = new Date()) {
  const offsetDays = isAfterWorkdayReset(now) ? 1 : 0;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + offsetDays, 12, 0, 0, 0);
}

/**
 * Returns the 'YYYY-MM-DD' key for the active pantry workday (rolls over at 3:00 PM).
 * @param {Date} [now]
 * @returns {string}
 */
export function getWorkdayDateString(now = new Date()) {
  return getLocalDateString(getWorkdayDate(now));
}

/**
 * Returns the Monday-to-Sunday week key for the active pantry workday.
 * @param {Date} [now]
 * @returns {string}
 */
export function getWorkdayWeekKey(now = new Date()) {
  return getLocalWeekKey(getWorkdayDate(now));
}

/**
 * Strictly parses a 'YYYY-MM-DD' string as a local calendar date.
 * Returns null if the format or calendar date is invalid (e.g. '2026-02-30').
 * @param {string} dateStr
 * @returns {{ year: number, month: number, day: number, date: Date } | null}
 */
export function parseLocalDateString(dateStr) {
  if (typeof dateStr !== 'string') return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);

  // Construct at local noon so Daylight Saving Time transitions never shift the day.
  const localNoon = new Date(year, month - 1, day, 12, 0, 0, 0);
  if (
    localNoon.getFullYear() !== year ||
    localNoon.getMonth() !== month - 1 ||
    localNoon.getDate() !== day
  ) {
    return null;
  }

  return { year, month, day, date: localNoon };
}

/**
 * Computes exact whole calendar days from fromDateStr to toDateStr.
 * Uses UTC timestamps ONLY on already-extracted local (year, month, day) values
 * so 23-hour and 25-hour Daylight Saving Time days remain exact whole days.
 * @param {string} fromDateStr
 * @param {string} toDateStr
 * @returns {number | null}
 */
export function daysBetweenLocalDates(fromDateStr, toDateStr) {
  const from = parseLocalDateString(fromDateStr);
  const to = parseLocalDateString(toDateStr);
  if (!from || !to) return null;

  const fromUtcDay = Date.UTC(from.year, from.month - 1, from.day);
  const toUtcDay = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toUtcDay - fromUtcDay) / DAY_MS);
}

/**
 * Number of local calendar days from today until targetDateStr.
 * Negative = already past (expired), 0 = today, positive = future days left.
 * @param {string} targetDateStr
 * @param {Date} [now]
 * @returns {number | null}
 */
export function daysUntilDate(targetDateStr, now = new Date()) {
  return daysBetweenLocalDates(getLocalDateString(now), targetDateStr);
}

/**
 * Classifies an expiration date against the user's "expiring soon" window.
 * - daysLeft < 0 => 'expired'
 * - 0 <= daysLeft <= expiringSoonDays => 'expiring_soon'
 * - daysLeft > expiringSoonDays => 'ok'
 * @param {string} targetDateStr
 * @param {number} [expiringSoonDays]
 * @param {Date} [now]
 */
export function classifyExpiration(targetDateStr, expiringSoonDays = 2, now = new Date()) {
  const daysLeft = daysUntilDate(targetDateStr, now);
  if (daysLeft === null) return null;

  const safeThreshold = Math.max(0, Math.floor(Number(expiringSoonDays) || 0));

  if (daysLeft < 0) {
    const daysAgo = Math.abs(daysLeft);
    return {
      status: 'expired',
      daysLeft,
      label: daysAgo === 1 ? 'Expired yesterday' : `Expired ${daysAgo} days ago`,
    };
  }

  if (daysLeft <= safeThreshold) {
    let label = `Expires in ${daysLeft} days`;
    if (daysLeft === 0) label = 'Expires today';
    else if (daysLeft === 1) label = 'Expires tomorrow';
    return {
      status: 'expiring_soon',
      daysLeft,
      label,
    };
  }

  return {
    status: 'ok',
    daysLeft,
    label: daysLeft === 1 ? 'Expires tomorrow' : `Expires in ${daysLeft} days`,
  };
}

/**
 * Returns the 'YYYY-MM-DD' local date of the Monday starting the current week.
 * Weeks run Monday to Sunday in local time.
 * @param {Date} [now]
 * @returns {string}
 */
export function getLocalWeekKey(now = new Date()) {
  const dayOfWeek = now.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
  const daysSinceMonday = (dayOfWeek + 6) % 7;
  const monday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - daysSinceMonday,
    12,
    0,
    0,
    0
  );
  return getLocalDateString(monday);
}

/**
 * True when the local day is Friday.
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isFriday(now = new Date()) {
  return now.getDay() === 5;
}

/**
 * Weekly deep clean shows on Fridays, or every day if enabled in Settings.
 * @param {Date} [now]
 * @param {boolean} [alwaysShowWeeklyClean]
 * @returns {boolean}
 */
export function shouldShowWeeklyClean(now = new Date(), alwaysShowWeeklyClean = false) {
  return Boolean(alwaysShowWeeklyClean) || isFriday(getWorkdayDate(now));
}

/**
 * Checks whether a floor's daily clean is done for the current pantry workday.
 * Automatically resets at 3:00 PM local time for the next day.
 * @param {{ lastDailyDate?: string | null } | undefined} cleaningEntry
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isDailyCleanDone(cleaningEntry, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.lastDailyDate) return false;
  return cleaningEntry.lastDailyDate === getWorkdayDateString(now);
}

/**
 * Checks whether a floor's weekly deep clean is done for the active Monday–Sunday workday week.
 * Automatically resets after Sunday 3:00 PM local time.
 * @param {{ lastWeeklyWeekKey?: string | null } | undefined} cleaningEntry
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isWeeklyCleanDone(cleaningEntry, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.lastWeeklyWeekKey) return false;
  return cleaningEntry.lastWeeklyWeekKey === getWorkdayWeekKey(now);
}

export function isMorningCleanDone(cleaningEntry, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.lastMorningDate) return false;
  return cleaningEntry.lastMorningDate === getWorkdayDateString(now);
}

export function isFinishingCleanDone(cleaningEntry, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.lastFinishingDate) return false;
  return cleaningEntry.lastFinishingDate === getWorkdayDateString(now);
}

export function isFruitCheckDone(cleaningEntry, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.lastFruitWeekKey) return false;
  return cleaningEntry.lastFruitWeekKey === getWorkdayWeekKey(now);
}

export function getFloorCleanTimerStatus(cleaningEntry, floor, now = new Date()) {
  if (!cleaningEntry || !cleaningEntry.timerStartedAt || !floor?.cleanTimerMinutes) return null;
  const startMs = new Date(cleaningEntry.timerStartedAt).getTime();
  if (!Number.isFinite(startMs)) return null;
  if (getWorkdayDateString(new Date(startMs)) !== getWorkdayDateString(now)) return null;

  const totalMs = Math.max(1, Number(floor.cleanTimerMinutes)) * 60 * 1000;
  const readyAt = new Date(startMs + totalMs);
  const remainingMs = readyAt.getTime() - now.getTime();
  const remainingMinutes = Math.max(0, Math.ceil(remainingMs / 60000));

  let readyTimeLabel = '';
  try {
    readyTimeLabel = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(readyAt);
  } catch {
    readyTimeLabel = readyAt.toTimeString().slice(0, 5);
  }

  return {
    startedAt: cleaningEntry.timerStartedAt,
    readyAtIso: readyAt.toISOString(),
    readyTimeLabel,
    remainingMs,
    remainingMinutes,
    isReady: remainingMs <= 0,
  };
}

/**
 * Checks whether a twice-daily (every 12 hours) task is still within its 12-hour window.
 * @param {{ lastDoneAt?: string | null } | undefined} taskEntry
 * @param {Date} [now]
 * @returns {boolean}
 */
export function isTwiceDailyTaskDone(taskEntry, now = new Date()) {
  if (!taskEntry || !taskEntry.lastDoneAt) return false;
  const doneTime = new Date(taskEntry.lastDoneAt).getTime();
  if (!Number.isFinite(doneTime)) return false;
  const elapsed = now.getTime() - doneTime;
  return elapsed >= 0 && elapsed < TWELVE_HOURS_MS;
}

/**
 * Returns the natural default daily run based on local phone time:
 * - Before 11:30 AM -> 'morning' (6:30 AM run)
 * - 11:30 AM to 2:59 PM -> 'finishing' (12:00 PM run)
 * - At or after 3:00 PM -> 'morning' (getting ready for tomorrow's 6:30 AM run)
 * @param {Date} [now]
 * @returns {'morning' | 'finishing'}
 */
export function getDefaultRunId(now = new Date()) {
  if (isAfterWorkdayReset(now)) return 'morning';
  const mins = now.getHours() * 60 + now.getMinutes();
  return mins < 11 * 60 + 30 ? 'morning' : 'finishing';
}

/**
 * Checks whether a twice-daily machine task is done for the current workday.
 * Resets at 3:00 PM local time ready for the next day.
 * @param {{ schedule?: string, lastDoneDate?: string | null, lastDoneAt?: string | null, lastDoneWeekKey?: string | null, lastDoneMorningDate?: string | null, lastDoneFinishingDate?: string | null }} task
 * @param {Date} [now]
 * @param {'morning' | 'finishing' | null} [runId]
 * @returns {boolean}
 */
export function isMachineTaskDone(task, now = new Date(), runId = null) {
  if (!task) return false;
  const workdayStr = getWorkdayDateString(now);

  if (task.schedule === 'twice_daily') {
    if (runId === 'morning') {
      return task.lastDoneMorningDate === workdayStr;
    }
    if (runId === 'finishing') {
      return task.lastDoneFinishingDate === workdayStr;
    }
    if (task.lastDoneAt && getWorkdayDateString(new Date(task.lastDoneAt)) !== workdayStr) {
      return false;
    }
    return isTwiceDailyTaskDone(task, now);
  }
  if (task.schedule === 'weekly') {
    return Boolean(task.lastDoneWeekKey && task.lastDoneWeekKey === getWorkdayWeekKey(now));
  }
  return Boolean(task.lastDoneDate && task.lastDoneDate === workdayStr);
}

/**
 * Computes timer status for a running machine cleaning task (e.g. 30-min clean).
 * Returns null if no timer is currently active.
 */
export function getMachineTaskTimerStatus(task, now = new Date()) {
  if (!task || !task.startedAt || !task.minutes) return null;
  const startMs = new Date(task.startedAt).getTime();
  if (!Number.isFinite(startMs)) return null;
  if (getWorkdayDateString(new Date(startMs)) !== getWorkdayDateString(now)) return null;
  if (task.lastDoneAt && new Date(task.lastDoneAt).getTime() >= startMs) return null;

  const totalMs = Math.max(1, Number(task.minutes)) * 60 * 1000;
  const readyAt = new Date(startMs + totalMs);
  const remainingMs = readyAt.getTime() - now.getTime();
  const remainingMinutes = Math.max(0, Math.ceil(remainingMs / 60000));

  let readyTimeLabel = '';
  try {
    readyTimeLabel = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(readyAt);
  } catch {
    readyTimeLabel = readyAt.toTimeString().slice(0, 5);
  }

  return {
    startedAt: task.startedAt,
    readyAtIso: readyAt.toISOString(),
    readyTimeLabel,
    remainingMs,
    remainingMinutes,
    isReady: remainingMs <= 0,
  };
}

/**
 * Determines whether a repeating machine task should appear on Cleaning today.
 * Daily and twice-daily tasks always appear; weekly tasks appear on their chosen weekday
 * (or every day if `alwaysShowWeeklyClean` is enabled).
 */
export function shouldShowMachineTask(task, now = new Date(), alwaysShowWeeklyClean = false) {
  if (!task) return false;
  if (task.schedule === 'weekly') {
    const targetDay = Number.isFinite(Number(task.weeklyDay)) ? Number(task.weeklyDay) : 5;
    return Boolean(alwaysShowWeeklyClean) || getWorkdayDate(now).getDay() === targetDay;
  }
  return true;
}

/**
 * Friday reserve refill shows on Friday workdays (including Thu after 3 PM prep),
 * or every day if enabled in Settings.
 */
export function shouldShowFridayReserveRefill(now = new Date(), alwaysShowFridayReserve = false) {
  return Boolean(alwaysShowFridayReserve) || isFriday(getWorkdayDate(now));
}

/**
 * Determines whether the Home screen should show the backup reminder banner.
 * Triggers if the last backup was more than `overdueDays` (default 7) days ago,
 * or if the user has never backed up and started using the app more than `overdueDays` ago.
 * @param {string | null | undefined} lastBackupAt
 * @param {string | null | undefined} createdAt
 * @param {Date} [now]
 * @param {number} [overdueDays]
 * @returns {{ overdue: boolean, neverBackedUp: boolean, daysAgo: number | null }}
 */
export function getBackupReminderStatus(
  lastBackupAt,
  createdAt,
  now = new Date(),
  overdueDays = 7
) {
  const thresholdMs = overdueDays * DAY_MS;

  if (lastBackupAt) {
    const backupTime = new Date(lastBackupAt).getTime();
    if (Number.isFinite(backupTime)) {
      const elapsedMs = now.getTime() - backupTime;
      const daysAgo = Math.max(0, Math.floor(elapsedMs / DAY_MS));
      return {
        overdue: elapsedMs > thresholdMs,
        neverBackedUp: false,
        daysAgo,
      };
    }
  }

  if (createdAt) {
    const createdTime = new Date(createdAt).getTime();
    if (Number.isFinite(createdTime)) {
      const elapsedMs = now.getTime() - createdTime;
      const daysAgo = Math.max(0, Math.floor(elapsedMs / DAY_MS));
      return {
        overdue: elapsedMs > thresholdMs,
        neverBackedUp: true,
        daysAgo,
      };
    }
  }

  return { overdue: false, neverBackedUp: true, daysAgo: null };
}

/**
 * Formats today's date heading in plain local style, e.g. "Mon, Dec 7, 2026".
 * @param {Date} [now]
 * @returns {string}
 */
export function formatTodayHeading(now = new Date()) {
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(now);
  } catch {
    return getLocalDateString(now);
  }
}

/**
 * Formats the upcoming workday name for After-3:00-PM prep labels, e.g. "Wednesday, Dec 16".
 */
export function formatWorkdayHeading(now = new Date()) {
  const wd = getWorkdayDate(now);
  try {
    return new Intl.DateTimeFormat(undefined, {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    }).format(wd);
  } catch {
    return getLocalDateString(wd);
  }
}

/**
 * Formats a 'YYYY-MM-DD' local date string cleanly, e.g. "Dec 9, 2026".
 * @param {string} dateStr
 * @returns {string}
 */
export function formatLocalDate(dateStr) {
  const parsed = parseLocalDateString(dateStr);
  if (!parsed) return String(dateStr || '');
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    }).format(parsed.date);
  } catch {
    return dateStr;
  }
}

/**
 * Formats an ISO timestamp in local time, using Today / Yesterday when recent.
 * @param {string | null | undefined} isoString
 * @param {Date} [now]
 * @returns {string}
 */
export function formatLocalDateTime(isoString, now = new Date()) {
  if (!isoString) return 'Never';
  const dt = new Date(isoString);
  if (!Number.isFinite(dt.getTime())) return 'Unknown';

  const todayStr = getLocalDateString(now);
  const dtStr = getLocalDateString(dt);
  const dayDiff = daysBetweenLocalDates(dtStr, todayStr);

  let timePart = '';
  try {
    timePart = new Intl.DateTimeFormat(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    }).format(dt);
  } catch {
    timePart = dt.toTimeString().slice(0, 5);
  }

  if (dayDiff === 0) return `Today, ${timePart}`;
  if (dayDiff === 1) return `Yesterday, ${timePart}`;

  try {
    const datePart = new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
    }).format(dt);
    return `${datePart}, ${timePart}`;
  } catch {
    return `${dtStr} ${timePart}`;
  }
}
