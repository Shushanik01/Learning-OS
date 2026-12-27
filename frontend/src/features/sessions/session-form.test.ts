import { describe, expect, it } from 'vitest'
import { blankToNull, buildManualTimes, defaultManualTimes, FUTURE_MESSAGE, manualTimesOf } from './session-form.ts'

const now = new Date(2026, 11, 22, 15, 0).getTime()
const values = { date: '2026-12-22', startTime: '13:00', hours: '1', minutes: '30' }

describe('buildManualTimes', () => {
  it('builds the instant and the duration in minutes', () => {
    expect(buildManualTimes(values, now)).toEqual({
      ok: true,
      startedAt: new Date(2026, 11, 22, 13, 0).toISOString(),
      durationMinutes: 90,
    })
  })

  it('accepts a session that ends exactly now', () => {
    expect(buildManualTimes({ ...values, startTime: '13:30' }, now).ok).toBe(true)
  })

  it('refuses a session that ends in the future', () => {
    expect(buildManualTimes({ ...values, startTime: '13:31' }, now)).toEqual({ ok: false, error: FUTURE_MESSAGE })
  })

  it('refuses a missing or impossible start', () => {
    expect(buildManualTimes({ ...values, startTime: '' }, now).ok).toBe(false)
    expect(buildManualTimes({ ...values, date: '2026-02-30' }, now).ok).toBe(false)
  })

  it('refuses bad durations', () => {
    expect(buildManualTimes({ ...values, hours: '0', minutes: '0' }, now).ok).toBe(false)
    expect(buildManualTimes({ ...values, hours: '', minutes: '5' }, now).ok).toBe(false)
    expect(buildManualTimes({ ...values, hours: '1.5', minutes: '0' }, now).ok).toBe(false)
    expect(buildManualTimes({ ...values, hours: '0', minutes: '60' }, now).ok).toBe(false)
    expect(buildManualTimes({ ...values, hours: '25', minutes: '0' }, now).ok).toBe(false)
  })

  it('allows exactly 24 hours', () => {
    const result = buildManualTimes({ date: '2026-12-20', startTime: '10:00', hours: '24', minutes: '0' }, now)
    expect(result).toMatchObject({ ok: true, durationMinutes: 1440 })
  })
})

describe('form helpers', () => {
  it('starts with today and a 30 minute duration', () => {
    expect(defaultManualTimes(new Date(2026, 11, 22, 9, 5))).toEqual({
      date: '2026-12-22',
      startTime: '',
      hours: '0',
      minutes: '30',
    })
  })

  it('splits a stored duration into hours and minutes', () => {
    expect(manualTimesOf(new Date(2026, 11, 22, 9, 5).toISOString(), 85 * 60)).toEqual({
      date: '2026-12-22',
      startTime: '09:05',
      hours: '1',
      minutes: '25',
    })
  })

  it('turns blank text into null', () => {
    expect(blankToNull('   ')).toBeNull()
    expect(blankToNull(' hi ')).toBe('hi')
  })
})
