// SCRUM-40: turn calendar days chosen in the store's time zone into a UTC range.
// Reusable by later sales reports: callers get [start, end) where `start` is the
// first local midnight and `end` is the local midnight after the last chosen day.

export const STORE_TIME_ZONE = 'Europe/Istanbul';
export const MAX_RANGE_DAYS = 366;
const MIN_YEAR = 2000;
const MAX_YEAR = 2100;
const DAY_MS = 86_400_000;
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatters = new Map();

export class DateRangeError extends Error {
  constructor(message, code) {
    super(message);
    this.name = 'DateRangeError';
    this.code = code;
  }
}

function formatterFor(timeZone) {
  if (!formatters.has(timeZone)) {
    formatters.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    }));
  }
  return formatters.get(timeZone);
}

// Milliseconds the zone's wall clock is ahead of UTC at this instant.
function zoneOffsetMs(instantMs, timeZone) {
  const parts = {};
  for (const { type, value } of formatterFor(timeZone).formatToParts(new Date(instantMs))) {
    if (type !== 'literal') parts[type] = Number(value);
  }
  const wallAsUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return wallAsUtc - Math.floor(instantMs / 1000) * 1000;
}

// Uses the zone's real rules for that date (Istanbul was UTC+2 in winter before 2016).
export function zonedStartOfDay({ year, month, day }, timeZone = STORE_TIME_ZONE) {
  const wall = Date.UTC(year, month - 1, day);
  const guess = wall - zoneOffsetMs(wall, timeZone);
  return new Date(wall - zoneOffsetMs(guess, timeZone));
}

// Accepts only real calendar dates written as YYYY-MM-DD (no 2026-02-30, no 2026-1-5).
export function parseLocalDate(value, field = 'date') {
  if (typeof value !== 'string') {
    throw new DateRangeError(`${field} is required in YYYY-MM-DD format.`, 'DATE_REQUIRED');
  }
  const match = datePattern.exec(value);
  const [year, month, day] = match ? match.slice(1).map(Number) : [];
  const probe = match ? new Date(Date.UTC(year, month - 1, day)) : null;
  if (!match || year < MIN_YEAR || year > MAX_YEAR || probe.getUTCFullYear() !== year ||
      probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) {
    throw new DateRangeError(`${field} must be a real calendar date in YYYY-MM-DD format.`, 'DATE_INVALID');
  }
  return Object.freeze({ year, month, day });
}

function nextDay({ year, month, day }) {
  const next = new Date(Date.UTC(year, month - 1, day + 1));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

// `from` and `to` are both inclusive local days; the returned `end` is exclusive.
export function parseLocalDateRange({ from, to } = {}, {
  timeZone = STORE_TIME_ZONE, maxDays = MAX_RANGE_DAYS,
} = {}) {
  formatterFor(timeZone); // Throws RangeError for an unknown zone before any input is read.
  const first = parseLocalDate(from, 'from');
  const last = parseLocalDate(to, 'to');
  const days = (Date.UTC(last.year, last.month - 1, last.day) -
    Date.UTC(first.year, first.month - 1, first.day)) / DAY_MS + 1;
  if (days < 1) throw new DateRangeError('from must be on or before to.', 'DATE_RANGE_ORDER');
  if (days > maxDays) {
    throw new DateRangeError(`The date range can cover at most ${maxDays} days.`, 'DATE_RANGE_TOO_LONG');
  }
  return Object.freeze({
    from, to, timeZone, days,
    start: zonedStartOfDay(first, timeZone),
    end: zonedStartOfDay(nextDay(last), timeZone),
  });
}

const dayKeyFormatters = new Map();

// The local calendar day (YYYY-MM-DD) that contains this instant, e.g. for daily report buckets.
export function localDateKey(instant, timeZone = STORE_TIME_ZONE) {
  if (!dayKeyFormatters.has(timeZone)) {
    dayKeyFormatters.set(timeZone, new Intl.DateTimeFormat('en-CA', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }));
  }
  return dayKeyFormatters.get(timeZone).format(instant);
}

// Every local day of a parsed range, in order: from, ..., to.
export function localDaysOf(range) {
  const days = [];
  let day = parseLocalDate(range.from, 'from');
  for (let index = 0; index < range.days; index += 1) {
    days.push(`${day.year}-${String(day.month).padStart(2, '0')}-${String(day.day).padStart(2, '0')}`);
    day = nextDay(day);
  }
  return days;
}
