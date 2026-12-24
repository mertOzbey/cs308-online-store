// Sales screens pick whole calendar days in the store's time zone. The backend
// (backend/src/localDateRange.js) turns them into UTC; these helpers only
// validate and display, mirroring the same rules so users see errors early.

export const STORE_TIME_ZONE = 'Europe/Istanbul'
export const MAX_RANGE_DAYS = 366
const DAY_MS = 86_400_000
const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/
const dayFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: STORE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
})
const dateTimeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: STORE_TIME_ZONE, dateStyle: 'medium', timeStyle: 'short',
})
const shortDayFormatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', day: 'numeric', month: 'short' })

function toUtcDay(value) {
  const match = datePattern.exec(value ?? '')
  if (!match) return null
  const [year, month, day] = match.slice(1).map(Number)
  const time = Date.UTC(year, month - 1, day)
  const probe = new Date(time)
  if (year < 2000 || year > 2100 || probe.getUTCMonth() !== month - 1 || probe.getUTCDate() !== day) return null
  return time
}

// Today's calendar date in Istanbul, e.g. "2026-12-24".
export function storeToday(now = new Date()) {
  return dayFormatter.format(now)
}

export function shiftDay(value, days) {
  const time = toUtcDay(value)
  return time === null ? null : new Date(time + days * DAY_MS).toISOString().slice(0, 10)
}

// The last `days` days ending today, both ends included.
export function defaultSalesRange(days = 30, now = new Date()) {
  const to = storeToday(now)
  return { from: shiftDay(to, -(days - 1)), to }
}

// Returns an English message, or '' when the range is acceptable.
export function validateSalesRange({ from, to }) {
  const start = toUtcDay(from)
  const end = toUtcDay(to)
  if (start === null || end === null) return 'Choose a valid start and end date.'
  if (start > end) return 'The start date must be on or before the end date.'
  if ((end - start) / DAY_MS + 1 > MAX_RANGE_DAYS) return `Choose a period of at most ${MAX_RANGE_DAYS} days.`
  return ''
}

// Every calendar day from..to, used to label chart buckets.
export function daysBetween(from, to) {
  const start = toUtcDay(from)
  const end = toUtcDay(to)
  if (start === null || end === null || start > end) return []
  const days = []
  for (let time = start; time <= end; time += DAY_MS) days.push(new Date(time).toISOString().slice(0, 10))
  return days
}

export function formatStoreDateTime(iso) {
  return dateTimeFormatter.format(new Date(iso))
}

// "24 Dec" for a YYYY-MM-DD day key (no time zone shift: the key is already local).
export function formatDayLabel(value) {
  const time = toUtcDay(value)
  return time === null ? value : shortDayFormatter.format(new Date(time))
}
