import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DateRangeError, MAX_RANGE_DAYS, STORE_TIME_ZONE, parseLocalDate, parseLocalDateRange, zonedStartOfDay,
} from '../src/localDateRange.js';

function rejects(input, code, options) {
  assert.throws(() => parseLocalDateRange(input, options), (error) => {
    assert.ok(error instanceof DateRangeError);
    assert.equal(error.code, code);
    return true;
  });
}

test('an Istanbul day starts at the previous 21:00 UTC and to is exclusive the next midnight', () => {
  const range = parseLocalDateRange({ from: '2026-12-21', to: '2026-12-21' });
  assert.equal(range.timeZone, STORE_TIME_ZONE);
  assert.equal(range.days, 1);
  assert.equal(range.start.toISOString(), '2026-12-20T21:00:00.000Z');
  assert.equal(range.end.toISOString(), '2026-12-21T21:00:00.000Z');
  assert.equal(range.from, '2026-12-21');
  assert.equal(range.to, '2026-12-21');
  assert.ok(Object.isFrozen(range));
});

test('ranges cross month, year and leap-day boundaries on the real calendar', () => {
  const yearEnd = parseLocalDateRange({ from: '2026-12-31', to: '2027-01-01' });
  assert.equal(yearEnd.days, 2);
  assert.equal(yearEnd.start.toISOString(), '2026-12-30T21:00:00.000Z');
  assert.equal(yearEnd.end.toISOString(), '2027-01-01T21:00:00.000Z');
  const leap = parseLocalDateRange({ from: '2028-02-28', to: '2028-02-29' });
  assert.equal(leap.days, 2);
  assert.equal(leap.end.toISOString(), '2028-02-29T21:00:00.000Z');
  assert.equal(parseLocalDateRange({ from: '2026-02-01', to: '2026-02-28' }).days, 28);
});

test('the zone rules of the chosen day are used, not a fixed +03:00 offset', () => {
  // Turkey used UTC+2 in winter and UTC+3 in summer until it stayed on +03:00 in 2016.
  assert.equal(zonedStartOfDay({ year: 2015, month: 1, day: 15 }).toISOString(), '2015-01-14T22:00:00.000Z');
  assert.equal(zonedStartOfDay({ year: 2015, month: 7, day: 15 }).toISOString(), '2015-07-14T21:00:00.000Z');
  const utc = parseLocalDateRange({ from: '2026-12-21', to: '2026-12-22' }, { timeZone: 'UTC' });
  assert.equal(utc.start.toISOString(), '2026-12-21T00:00:00.000Z');
  assert.equal(utc.end.toISOString(), '2026-12-23T00:00:00.000Z');
});

test('only real YYYY-MM-DD calendar dates are accepted', () => {
  assert.deepEqual({ ...parseLocalDate('2028-02-29') }, { year: 2028, month: 2, day: 29 });
  for (const value of ['2026-02-29', '2026-02-30', '2026-04-31', '2026-13-01', '2026-00-10', '2026-01-00',
    '2026-1-05', '26-01-05', '2026/01/05', '2026-01-05T00:00', ' 2026-01-05', '2026-01-05 ',
    '1999-12-31', '2101-01-01', '', 'today']) {
    rejects({ from: value, to: '2026-12-31' }, 'DATE_INVALID');
    rejects({ from: '2026-01-01', to: value }, 'DATE_INVALID');
  }
});

test('both dates are required as single strings', () => {
  rejects({ to: '2026-12-01' }, 'DATE_REQUIRED');
  rejects({ from: '2026-12-01' }, 'DATE_REQUIRED');
  rejects(undefined, 'DATE_REQUIRED');
  rejects({ from: ['2026-12-01', '2026-12-02'], to: '2026-12-03' }, 'DATE_REQUIRED');
  rejects({ from: 20261201, to: '2026-12-03' }, 'DATE_REQUIRED');
});

test('from must not be after to and the range is bounded', () => {
  rejects({ from: '2026-12-22', to: '2026-12-21' }, 'DATE_RANGE_ORDER');
  // 2028 is a leap year, so 2028-01-01..2028-12-31 is exactly 366 days.
  assert.equal(parseLocalDateRange({ from: '2028-01-01', to: '2028-12-31' }).days, MAX_RANGE_DAYS);
  rejects({ from: '2028-01-01', to: '2029-01-01' }, 'DATE_RANGE_TOO_LONG');
  rejects({ from: '2026-12-01', to: '2026-12-08' }, 'DATE_RANGE_TOO_LONG', { maxDays: 7 });
  assert.equal(parseLocalDateRange({ from: '2026-12-01', to: '2026-12-07' }, { maxDays: 7 }).days, 7);
});

test('an unknown time zone is a programming error, not a client error', () => {
  assert.throws(() => parseLocalDateRange({ from: '2026-12-01', to: '2026-12-01' }, { timeZone: 'Mars/Base' }),
    RangeError);
});
