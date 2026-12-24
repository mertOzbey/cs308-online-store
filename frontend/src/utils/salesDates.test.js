import { describe, expect, it } from 'vitest'
import { daysBetween, defaultSalesRange, formatDayLabel, formatStoreDateTime, shiftDay, storeToday, validateSalesRange } from './salesDates.js'

describe('sales date helpers', () => {
  it('uses the Istanbul calendar day for today and the default range', () => {
    // 22:30 UTC on 31 December is already 1 January in Istanbul.
    const now = new Date('2026-12-31T22:30:00Z')
    expect(storeToday(now)).toBe('2027-01-01')
    expect(defaultSalesRange(30, now)).toEqual({ from: '2026-12-03', to: '2027-01-01' })
    expect(defaultSalesRange(1, now)).toEqual({ from: '2027-01-01', to: '2027-01-01' })
  })

  it('validates real dates, order and the 366-day limit like the API', () => {
    expect(validateSalesRange({ from: '2028-01-01', to: '2028-12-31' })).toBe('')
    expect(validateSalesRange({ from: '2028-01-01', to: '2029-01-01' })).toMatch(/at most 366 days/)
    expect(validateSalesRange({ from: '2026-12-02', to: '2026-12-01' })).toMatch(/on or before/)
    for (const bad of ['2026-02-30', '2026-13-01', '2026-1-05', '', undefined, '1999-12-31']) {
      expect(validateSalesRange({ from: bad, to: '2026-12-01' })).toBe('Choose a valid start and end date.')
    }
  })

  it('lists every day of a range, across a month end and a leap day', () => {
    expect(daysBetween('2028-02-28', '2028-03-01')).toEqual(['2028-02-28', '2028-02-29', '2028-03-01'])
    expect(daysBetween('2026-12-02', '2026-12-01')).toEqual([])
    expect(shiftDay('2026-03-01', -1)).toBe('2026-02-28')
  })

  it('formats instants in Istanbul time and day keys without shifting them', () => {
    expect(formatStoreDateTime('2026-12-01T21:30:00.000Z')).toMatch(/2 Dec 2026, 00:30/)
    expect(formatDayLabel('2026-12-24')).toBe('24 Dec')
  })
})
