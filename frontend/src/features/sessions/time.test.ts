import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  activeMs,
  ceilToMinute,
  floorToMinute,
  formatClock,
  formatDayHeading,
  formatDuration,
  formatShortDay,
  formatTimeRange,
  localDayKey,
  localToInstant,
  parseDateTimeInput,
  parseLocal,
  periodRange,
  startOfLocalDay,
  startOfLocalMonth,
  startOfLocalWeek,
  toDateInput,
  toDateTimeInput,
  toTimeInput,
} from './time.ts'

// Instants are written with explicit offsets, local dates with the Date constructor, so the tests
// give the same answer in any time zone.
const at = (iso: string) => Date.parse(iso)

describe('activeMs', () => {
  const base = { startedAt: '2026-12-22T10:00:00.000Z', endedAt: null, pauses: [] }

  it('counts from the start to now while running', () => {
    expect(activeMs(base, at('2026-12-22T10:05:30.000Z'))).toBe(5 * 60_000 + 30_000)
  })

  it('subtracts closed pauses', () => {
    const session = {
      ...base,
      pauses: [{ pausedAt: '2026-12-22T10:10:00.000Z', resumedAt: '2026-12-22T10:15:00.000Z' }],
    }
    expect(activeMs(session, at('2026-12-22T10:20:00.000Z'))).toBe(15 * 60_000)
  })

  it('freezes while an open pause lasts', () => {
    const session = { ...base, pauses: [{ pausedAt: '2026-12-22T10:10:00.000Z', resumedAt: null }] }
    expect(activeMs(session, at('2026-12-22T10:11:00.000Z'))).toBe(10 * 60_000)
    expect(activeMs(session, at('2026-12-22T11:00:00.000Z'))).toBe(10 * 60_000)
  })

  it('stops counting at endedAt, whatever "now" is', () => {
    const session = { ...base, endedAt: '2026-12-22T11:00:00.000Z' }
    expect(activeMs(session, at('2026-12-23T00:00:00.000Z'))).toBe(60 * 60_000)
  })

  it('clips a pause that reaches past the end', () => {
    const session = {
      ...base,
      endedAt: '2026-12-22T10:30:00.000Z',
      pauses: [{ pausedAt: '2026-12-22T10:20:00.000Z', resumedAt: '2026-12-22T11:00:00.000Z' }],
    }
    expect(activeMs(session, at('2026-12-22T12:00:00.000Z'))).toBe(20 * 60_000)
  })

  it('never goes below zero', () => {
    expect(activeMs(base, at('2026-12-22T09:59:00.000Z'))).toBe(0)
  })
})

describe('formatClock', () => {
  it('writes H:MM:SS and floors the seconds', () => {
    expect(formatClock(0)).toBe('0:00:00')
    expect(formatClock(999)).toBe('0:00:00')
    expect(formatClock(61_000)).toBe('0:01:01')
    expect(formatClock(3_661_999)).toBe('1:01:01')
  })

  it('does not cap the hours', () => {
    expect(formatClock(30 * 3_600_000)).toBe('30:00:00')
  })

  it('treats a negative value as zero', () => {
    expect(formatClock(-5000)).toBe('0:00:00')
  })
})

describe('formatDuration', () => {
  it.each([
    [0, '< 1 min'],
    [59, '< 1 min'],
    [60, '1 min'],
    [45 * 60, '45 min'],
    [3600, '1 h'],
    [3600 + 25 * 60 + 59, '1 h 25 min'],
    [10 * 3600 + 5 * 60, '10 h 5 min'],
  ])('%i seconds -> %s', (seconds, text) => {
    expect(formatDuration(seconds)).toBe(text)
  })
})

describe('local dates', () => {
  // 2026-12-22 is a Tuesday; 2026-12-27 a Sunday; 2026-12-28 a Monday.
  it('finds the start of the local day, the Monday week and the month', () => {
    const tuesday = new Date(2026, 11, 22, 15, 30)
    expect(startOfLocalDay(tuesday)).toEqual(new Date(2026, 11, 22))
    expect(startOfLocalWeek(tuesday)).toEqual(new Date(2026, 11, 21))
    expect(startOfLocalMonth(tuesday)).toEqual(new Date(2026, 11, 1))
  })

  it('starts the week on Monday, so Sunday belongs to the week before', () => {
    expect(startOfLocalWeek(new Date(2026, 11, 27, 23, 59))).toEqual(new Date(2026, 11, 21))
    expect(startOfLocalWeek(new Date(2026, 11, 28, 0, 0))).toEqual(new Date(2026, 11, 28))
  })

  it('writes the values of date, time and datetime-local inputs', () => {
    const date = new Date(2026, 0, 5, 7, 9)
    expect(toDateInput(date)).toBe('2026-01-05')
    expect(toTimeInput(date)).toBe('07:09')
    expect(toDateTimeInput(date)).toBe('2026-01-05T07:09')
  })

  it('turns local date + time into an instant and back', () => {
    const instant = localToInstant('2026-12-22', '18:30')
    expect(instant).toBe(new Date(2026, 11, 22, 18, 30).toISOString())
    expect(parseLocal('2026-12-22', '18:30')).toEqual(new Date(2026, 11, 22, 18, 30))
  })

  it('rejects text that is not a real moment', () => {
    expect(localToInstant('2026-02-30', '10:00')).toBeNull()
    expect(localToInstant('2026-12-22', '25:00')).toBeNull()
    expect(localToInstant('', '10:00')).toBeNull()
    expect(localToInstant('22/12/2026', '10:00')).toBeNull()
    expect(localToInstant('2026-12-22', '')).toBeNull()
  })

  it('reads a datetime-local value', () => {
    expect(parseDateTimeInput('2026-12-22T19:30')).toEqual(new Date(2026, 11, 22, 19, 30))
    expect(parseDateTimeInput('')).toBeNull()
  })

  it('rounds to whole minutes in both directions', () => {
    const date = new Date(Date.UTC(2026, 11, 22, 10, 0, 30))
    expect(ceilToMinute(date).toISOString()).toBe('2026-12-22T10:01:00.000Z')
    expect(floorToMinute(date).toISOString()).toBe('2026-12-22T10:00:00.000Z')
    expect(ceilToMinute(new Date(Date.UTC(2026, 11, 22, 10, 1, 0))).toISOString()).toBe('2026-12-22T10:01:00.000Z')
  })

  it('groups an instant under its local day', () => {
    expect(localDayKey(new Date(2026, 11, 22, 23, 59).toISOString())).toBe('2026-12-22')
    expect(localDayKey(new Date(2026, 11, 23, 0, 1).toISOString())).toBe('2026-12-23')
  })

  it('writes a day heading in English', () => {
    expect(formatDayHeading('2026-12-22')).toBe('Tuesday, 22 December 2026')
    expect(formatDayHeading('not a date')).toBe('not a date')
  })

  it('writes a local time range', () => {
    const start = new Date(2026, 11, 22, 10, 0).toISOString()
    const end = new Date(2026, 11, 22, 11, 25).toISOString()
    expect(formatTimeRange(start, end)).toBe('10:00–11:25')
    expect(formatTimeRange(start, null)).toBe('10:00–')
  })
})

describe('periodRange', () => {
  const now = new Date(2026, 11, 22, 15, 30) // Tuesday

  it('this week starts on Monday and has no end', () => {
    expect(periodRange('week', now)).toEqual({ from: new Date(2026, 11, 21).toISOString() })
  })

  it('last 7 days is today and the six days before, from midnight', () => {
    expect(periodRange('7days', now)).toEqual({ from: new Date(2026, 11, 16).toISOString() })
  })

  it('this month starts on the 1st', () => {
    expect(periodRange('month', now)).toEqual({ from: new Date(2026, 11, 1).toISOString() })
  })

  it('all time has no bounds', () => {
    expect(periodRange('all', now)).toEqual({})
  })

  it('a custom range includes the last day: `to` is the start of the next day', () => {
    expect(periodRange('custom', now, '2026-12-01', '2026-12-31')).toEqual({
      from: new Date(2026, 11, 1).toISOString(),
      to: new Date(2027, 0, 1).toISOString(),
    })
  })

  it('a custom range may be open on one side or empty', () => {
    expect(periodRange('custom', now, '2026-12-01', '')).toEqual({ from: new Date(2026, 11, 1).toISOString(), to: undefined })
    expect(periodRange('custom', now, 'junk', '')).toEqual({ from: undefined, to: undefined })
  })
})

describe('time zones where midnight does not exist', () => {
  // Chile moves its clocks forward at midnight: on 6 September 2026 the day starts at 01:00.
  // stubEnv sets TZ for the test and unstubAllEnvs puts the old value back.
  beforeEach(() => {
    vi.stubEnv('TZ', 'America/Santiago')
  })
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('is really running in that zone (otherwise the tests below prove nothing)', () => {
    expect(new Date(2026, 8, 6, 0, 0).getHours()).toBe(1)
  })

  it('accepts a date-only value on that day: it means the start of the day', () => {
    expect(parseLocal('2026-09-06')).toEqual(new Date(2026, 8, 6))
    expect(localToInstant('2026-09-06')).toBe(new Date(2026, 8, 6).toISOString())
    expect(parseLocal('2026-02-30')).toBeNull()
  })

  it('still refuses a typed time that does not exist', () => {
    expect(parseLocal('2026-09-06', '00:30')).toBeNull()
    expect(parseLocal('2026-09-06', '01:00')).not.toBeNull()
  })

  it('a custom period starting or ending on that day works', () => {
    const range = periodRange('custom', new Date(2026, 8, 20), '2026-09-06', '2026-09-06')
    expect(range.from).toBe(new Date(2026, 8, 6).toISOString())
    expect(range.to).toBe(new Date(2026, 8, 7).toISOString())
  })
})

describe('formatShortDay', () => {
  it('writes the weekday, day and month', () => {
    expect(formatShortDay(new Date(2026, 11, 22, 10).toISOString())).toBe('Tue 22 Dec')
    expect(formatShortDay(new Date(2026, 0, 5, 23, 59).toISOString())).toBe('Mon 5 Jan')
  })
})
