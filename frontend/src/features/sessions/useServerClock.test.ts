import { describe, expect, it } from 'vitest'
import { serverOffsetMs } from './useServerClock.ts'

describe('serverOffsetMs', () => {
  const serverTime = '2026-12-22T12:00:00.000Z'
  const at = (iso: string) => Date.parse(iso)

  it('is zero until an answer has arrived', () => {
    expect(serverOffsetMs(undefined, undefined, undefined)).toBe(0)
    expect(serverOffsetMs(serverTime, at(serverTime), undefined)).toBe(0)
  })

  it('compares the server time with the middle of the request, not with its end', () => {
    // The request left at 12:00:00.000 and the answer came 800 ms later: the server wrote its time
    // around 12:00:00.400 browser time, so the server clock is 400 ms behind that moment.
    const started = at('2026-12-22T12:00:00.000Z')
    expect(serverOffsetMs('2026-12-22T12:00:00.000Z', started, started + 800)).toBe(-400)
  })

  it('is positive when the server is ahead', () => {
    const started = at('2026-12-22T12:00:00.000Z')
    expect(serverOffsetMs('2026-12-22T12:05:00.000Z', started, started)).toBe(5 * 60_000)
  })

  it('ignores an unreadable server time', () => {
    expect(serverOffsetMs('nonsense', 1, 2)).toBe(0)
  })
})
