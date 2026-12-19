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
 * Returns the workweek key (Monday 'YYYY-MM-DD') for the active pantry workday.
 * Weeks conclude on Friday at 3:00 PM local time: from Friday 3:00 PM onward,
 * the key rolls forward to the upcoming Monday's workweek.
 * @param {Date} [now]
 * @returns {string}
 */
export function getWorkdayWeekKey(now = new Date()) {
  const wd = getWorkdayDate(now);
  const dow = wd.getDay(); // 0=Sun, 1=Mon, ..., 5=Fri, 6=Sat
  const offsetDays = dow === 6 ? 2 : dow === 0 ? 1 : -(dow - 1);
  const monday = new Date(wd.getFullYear(), wd.getMonth(), wd.getDate() + offsetDays, 12, 0, 0, 0);
  return getLocalDateString(monday);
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
 * On Fridays (including Thursday after 3 PM prep), automatically expands the window
 * through the weekend (Saturday & Sunday) so weekend-expiring milk is caught before Monday.
 * - daysLeft < 0 => 'expired'
 * - 0 <= daysLeft <= effectiveThreshold => 'expiring_soon'
 * - daysLeft > effectiveThreshold => 'ok'
 * @param {string} targetDateStr
 * @param {number} [expiringSoonDays]
 * @param {Date} [now]
 * @param {{ includeWeekend?: boolean }} [options]
 */
export function classifyExpiration(
  targetDateStr,
  expiringSoonDays = 3,
  now = new Date(),
  { includeWeekend = true } = {}
) {
  const daysLeft = daysUntilDate(targetDateStr, now);
  if (daysLeft === null) return null;

  const targetParsed = parseLocalDateString(targetDateStr);
  const targetDow = targetParsed ? targetParsed.date.getDay() : -1;
  const workday = getWorkdayDate(now);
  const isFridayWorkday = workday.getDay() === 5;
  const nowDow = now.getDay();
  const isWeekendToday = nowDow === 0 || nowDow === 6;
  const isFridayOrWeekend = isFridayWorkday || nowDow === 5 || isWeekendToday;

  let safeThreshold = Math.max(0, Math.floor(Number(expiringSoonDays) || 0));
  if (includeWeekend && isFridayOrWeekend) {
    const daysToSunday = nowDow === 4 ? 3 : nowDow === 5 ? 2 : nowDow === 6 ? 1 : 0;
    safeThreshold = Math.max(safeThreshold, daysToSunday);
  }

  if (daysLeft < 0) {
    const daysAgo = Math.abs(daysLeft);
    return {
      status: 'expired',
      daysLeft,
      isWeekend: false,
      label: daysAgo === 1 ? 'Expired yesterday' : `Expired ${daysAgo} days ago`,
    };
  }

  if (daysLeft <= safeThreshold) {
    const isUpcomingWeekend =
      includeWeekend && isFridayOrWeekend && (targetDow === 6 || targetDow === 0);
    let label = `Expires in ${daysLeft} days`;
    if (daysLeft === 0) label = 'Expires today';
    else if (isUpcomingWeekend) {
      label = targetDow === 6 ? 'Expires Sat (weekend)' : 'Expires Sun (weekend)';
    } else if (daysLeft === 1) label = 'Expires tomorrow';
    return {
      status: 'expiring_soon',
      daysLeft,
      isWeekend: Boolean(isUpcomingWeekend),
      label,
    };
  }

  return {
    status: 'ok',
    daysLeft,
    isWeekend: false,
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

export const MONTH_NAME_MAP = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function buildIsoCandidate(year, month, day) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return parseLocalDateString(candidate) ? candidate : null;
}

export function inferYearForMonthDay(month, day, now = new Date()) {
  const thisYear = now.getFullYear();
  const todayStr = getLocalDateString(now);
  const candThisYear = buildIsoCandidate(thisYear, month, day);
  if (candThisYear) {
    const diff = daysBetweenLocalDates(todayStr, candThisYear);
    if (diff !== null && diff < -30 && buildIsoCandidate(thisYear + 1, month, day)) {
      return thisYear + 1;
    }
    return thisYear;
  }
  if (buildIsoCandidate(thisYear + 1, month, day)) {
    return thisYear + 1;
  }
  return thisYear;
}

/**
 * Finds and parses natural or numeric dates inside text (Quick Log or direct date input).
 * Supports:
 * - YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
 * - Month Day (optional Year): "Dec 24", "December 24, 2026", "Jan 12 27"
 * - Day Month (optional Year): "24 Dec", "24-Dec-26", "12 January 2027"
 * - Numeric M/D/YY(YY), M-D-YY(YY), M.D.YY(YY)
 * - Short M/D, M-D, M.D without year (e.g. "12/24", "1/12", "12-24", "01.05")
 *   while protecting bare "1/2", "1/4", "3/4" fullness fractions in Quick Log unless marked with an exp keyword
 * - Relative keywords ("today", "tomorrow", "in 4 days", "+3 days" when direct)
 */
export function parseNaturalDateMatch(
  rawText,
  now = new Date(),
  { allowBareFractionsAsDates = false, allowDirectRelative = false, allowCompactDigits = false } = {}
) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // 1. Year-first: YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD
  const isoRe = /\b(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})\b/;
  const isoMatch = isoRe.exec(text);
  if (isoMatch) {
    const iso = buildIsoCandidate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
    if (iso) return { dateStr: iso, matchedText: isoMatch[0] };
  }

  // 2. Day + Month name (+ optional year), checked before Month+Day so "24-Dec-26" parses as Dec 24, 2026
  // Ignores floor prepositions directly before the day (e.g. "in 27 Dec 19").
  const dayFirstRe =
    /(?:^|[\s,(])(\d{1,2})(?:st|nd|rd|th)?(?:\s+|-)([a-z]{3,9})\.?(?:(?:\s*,?\s*'?|\s*-\s*)(\d{4}|\d{2}))?\b/gi;
  let df;
  while ((df = dayFirstRe.exec(text)) !== null) {
    const prefixBefore = text.slice(0, df.index).trim().toLowerCase();
    if (/(?:\b(?:floor|fl|room|in|on|at|to|for))$/.test(prefixBefore)) continue;
    const month = MONTH_NAME_MAP[df[2].toLowerCase()];
    if (!month) continue;
    const day = Number(df[1]);
    let year = df[3] ? Number(df[3]) : null;
    if (year !== null && year < 100) year += 2000;
    if (year === null) year = inferYearForMonthDay(month, day, now);
    const iso = buildIsoCandidate(year, month, day);
    if (iso) {
      const matched = df[0].replace(/^[\s,(]+/, '');
      return { dateStr: iso, matchedText: matched };
    }
  }

  // 3. Month name + Day (+ optional year), e.g. "Dec 24", "January 12, 2027", "Jan. 12th '27"
  const monthFirstRe =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?(?:\s+|-)(\d{1,2})(?:st|nd|rd|th)?(?:(?:\s*,?\s*'?|\s*-\s*)(\d{4}|\d{2}))?\b/i;
  const mf = monthFirstRe.exec(text);
  if (mf) {
    const month = MONTH_NAME_MAP[mf[1].toLowerCase()];
    const day = Number(mf[2]);
    let year = mf[3] ? Number(mf[3]) : null;
    if (year !== null && year < 100) year += 2000;
    if (year === null) year = inferYearForMonthDay(month, day, now);
    const iso = buildIsoCandidate(year, month, day);
    if (iso) return { dateStr: iso, matchedText: mf[0] };
  }

  // 4. Numeric M/D/YY(YY), M-D-YY(YY), M.D.YY(YY)
  const fullNumRe = /\b(\d{1,2})\s*([\/\-.])\s*(\d{1,2})\s*\2\s*(\d{2,4})\b/g;
  let fn;
  while ((fn = fullNumRe.exec(text)) !== null) {
    const month = Number(fn[1]);
    const day = Number(fn[3]);
    let year = Number(fn[4]);
    if (year < 100) year += 2000;
    const iso = buildIsoCandidate(year, month, day);
    if (iso) return { dateStr: iso, matchedText: fn[0] };
  }

  // 5. Explicit expiration cue + short numeric date ("exp: 12/24", "expires on 1/2", "use by 12-24", "exp 12.24")
  const kwShortRe =
    /\b(?:exp(?:ires?|iration|iring|\.)?|best\s+by|use\s+by|sell\s+by|good\s+(?:til|until)|dated?)\s*(?:date\s*)?[:\-]?\s*(?:on\s+|by\s+|is\s+)?(\d{1,2})\s*([\/\-.])\s*(\d{1,2})\b/gi;
  let ks;
  while ((ks = kwShortRe.exec(text)) !== null) {
    const month = Number(ks[1]);
    const day = Number(ks[3]);
    const year = inferYearForMonthDay(month, day, now);
    const iso = buildIsoCandidate(year, month, day);
    if (iso) return { dateStr: iso, matchedText: ks[0] };
  }

  // 6. Bare short numeric date ("12/24", "01/05", "12-24", "1/15", "12.24")
  // Skips unpadded fullness fractions like 1/2, 1/4, 3/4 in Quick Log unless allowBareFractionsAsDates is true.
  const bareShortRe = /(?:^|[\s,(])(\d{1,2})([\/\-.])(\d{1,2})(?=$|[\s,.)])/g;
  let bs;
  while ((bs = bareShortRe.exec(text)) !== null) {
    const rawM = bs[1];
    const sep = bs[2];
    const rawD = bs[3];
    const month = Number(rawM);
    const day = Number(rawD);

    if (!allowBareFractionsAsDates) {
      // Protect fraction notation like "1/2 full", "1/4", "3/4" when no year or exp keyword was given
      if (sep === '/' && rawM.length === 1 && rawD.length === 1 && ((month === 1 && (day === 2 || day === 4)) || (month === 3 && day === 4))) {
        continue;
      }
      // Protect decimals like "1.5 jugs" or "2.5 cartons"; allow dot dates when clearly calendar-formatted (e.g. 12.24 or 01.05)
      if (sep === '.' && !(rawM.length === 2 || rawD.length === 2)) {
        continue;
      }
    }

    const year = inferYearForMonthDay(month, day, now);
    const iso = buildIsoCandidate(year, month, day);
    if (iso) {
      return { dateStr: iso, matchedText: `${rawM}${sep}${rawD}` };
    }
  }

  // 7. Relative phrases ("expires tomorrow", "expires in 4 days", or direct "today"/"tomorrow"/"+3 days")
  const relRe = allowDirectRelative
    ? /^(?:(?:exp(?:ires?|iration|iring|\.)?|best\s+by|use\s+by|good\s+(?:til|until))\s*[:\-]?\s*)?(today|tomorrow|\+\s*(\d{1,3})\s*(?:d|days?)?|in\s+(\d{1,3})\s+days?)$/i
    : /\b(?:exp(?:ires?|iration|iring|\.)?|best\s+by|use\s+by|good\s+(?:til|until))\s*[:\-]?\s*(today|tomorrow|in\s+(\d{1,3})\s+days?)\b/i;
  const rel = relRe.exec(text);
  if (rel) {
    let offset = 0;
    if (/tomorrow/i.test(rel[1])) offset = 1;
    else if (rel[2]) offset = Number(rel[2]);
    else if (rel[3]) offset = Number(rel[3]);
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset, 12, 0, 0, 0);
    return { dateStr: getLocalDateString(d), matchedText: rel[0] };
  }

  // 8. Compact numeric strings ONLY for direct Add Date input (e.g. "1224", "122426", "12242026", "20261224")
  if (allowCompactDigits && /^\d{4,8}$/.test(text)) {
    if (text.length === 8) {
      const yFirst = buildIsoCandidate(Number(text.slice(0, 4)), Number(text.slice(4, 6)), Number(text.slice(6, 8)));
      if (yFirst) return { dateStr: yFirst, matchedText: text };
      const mFirst = buildIsoCandidate(Number(text.slice(4, 8)), Number(text.slice(0, 2)), Number(text.slice(2, 4)));
      if (mFirst) return { dateStr: mFirst, matchedText: text };
    } else if (text.length === 6) {
      const mFirst = buildIsoCandidate(2000 + Number(text.slice(4, 6)), Number(text.slice(0, 2)), Number(text.slice(2, 4)));
      if (mFirst) return { dateStr: mFirst, matchedText: text };
    } else if (text.length === 4) {
      const month = Number(text.slice(0, 2));
      const day = Number(text.slice(2, 4));
      const iso = buildIsoCandidate(inferYearForMonthDay(month, day, now), month, day);
      if (iso) return { dateStr: iso, matchedText: text };
    }
  }

  return null;
}

/**
 * Parses any user-entered date string in Add Date fields ("12/24", "12-24-26", "Dec 24", "2026-12-24", etc.)
 * into a local 'YYYY-MM-DD' string, or null if invalid.
 */
export function parseFlexibleDateInput(rawInput, now = new Date()) {
  const hit = parseNaturalDateMatch(rawInput, now, {
    allowBareFractionsAsDates: true,
    allowDirectRelative: true,
    allowCompactDigits: true,
  });
  return hit ? hit.dateStr : null;
}
