import { useEffect, useRef, useState } from 'react'
import { useGetActiveSessionQuery } from './sessionsApi.ts'

/**
 * How far the server's clock is ahead of the browser's (negative: behind), in milliseconds.
 * The server wrote `serverTime` somewhere between the moment the request left and the moment the
 * answer arrived, so the middle of that span is the best guess of what the browser's clock said at
 * that moment. (Using the arrival time alone would make every clock run late by the whole trip.)
 * Zero until the first answer.
 */
export function serverOffsetMs(
  serverTime: string | undefined,
  requestedAt: number | undefined,
  fulfilledAt: number | undefined,
): number {
  if (serverTime === undefined || requestedAt === undefined || fulfilledAt === undefined) return 0
  const server = Date.parse(serverTime)
  return Number.isNaN(server) ? 0 : server - (requestedAt + fulfilledAt) / 2
}

/**
 * The current time on the server's clock, as milliseconds. While `ticking` the component re-renders
 * once a second. The tick is only a trigger: the value is computed from the clock each time, so a
 * throttled background tab or a sleeping laptop shows the right time as soon as it wakes up.
 */
export function useServerNowMs(offsetMs: number, ticking: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now() + offsetMs)
  useEffect(() => {
    const read = () => setNowMs(Date.now() + offsetMs)
    read() // catch up at once when the offset arrives or the timer resumes
    if (!ticking) return
    const id = setInterval(read, 1000)
    return () => clearInterval(id)
  }, [offsetMs, ticking])
  return nowMs
}

/**
 * Calls `refetch` when the window regains focus or the tab becomes visible, so a timer started or
 * stopped on another tab or device shows up here without polling.
 */
export function useRefetchOnReturn(refetch: () => unknown, busy: boolean) {
  // Always the latest values, without re-subscribing the listeners on every render.
  const latest = useRef({ refetch, busy })
  useEffect(() => {
    latest.current = { refetch, busy }
  })

  useEffect(() => {
    function onReturn() {
      if (document.visibilityState === 'hidden' || latest.current.busy) return
      void latest.current.refetch()
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
    }
  }, [])
}

/**
 * A function that returns "now" on the server's clock, for checks like "must end in the past".
 * It reads the same `/active` answer as the timer bar, so every screen uses one corrected clock.
 */
export function useServerNowGetter(): () => number {
  const { data, startedTimeStamp, fulfilledTimeStamp } = useGetActiveSessionQuery()
  const offsetMs = serverOffsetMs(data?.serverTime, startedTimeStamp, fulfilledTimeStamp)
  return () => Date.now() + offsetMs
}
