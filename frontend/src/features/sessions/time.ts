import type { LearningSession } from './sessionsApi.ts'

// Pure time helpers for sessions. No React and no `Date.now()` inside, so they are easy to test:
// the caller passes "now" in. See docs/architecture/sessions-api.md section 3 for the rules.

const SECOND = 1000
const MINUTE = 60 * SECOND

/**
 * Active milliseconds of a session at `nowMs`: (end - start) minus the pauses.
 * The same rule as the backend: each pause is clipped to [start, end], an open pause lasts until
 * the end, and an open session ends "now". It always comes from the timestamps (never from
 * counting ticks), so a throttled background tab or a reload shows the right value.
 */
export function activeMs(
  session: Pick<LearningSession, 'startedAt' | 'endedAt' | 'pauses'>,
  nowMs: number,
): number {
  const start = Date.parse(session.startedAt)
  const end = session.endedAt === null ? nowMs : Date.parse(session.endedAt)

  let paused = 0
  for (const pause of session.pauses) {
    const from = Math.max(Date.parse(pause.pausedAt), start)
    const to = Math.min(pause.resumedAt === null ? end : Date.parse(pause.resumedAt), end)
    if (to > from) paused += to - from
  }
  return Math.max(0, end - start - paused)
}

const pad2 = (value: number) => String(value).padStart(2, '0')

/** `H:MM:SS`; hours are not capped (a 30-hour session reads `30:00:00`). */
export function formatClock(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / SECOND))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  return `${hours}:${pad2(minutes)}:${pad2(totalSeconds % 60)}`
}

/** `< 1 min`, `45 min`, `1 h`, `1 h 25 min` (the same text the server writes in the activity log). */
export function formatDuration(seconds: number): string {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60)
  if (totalMinutes < 1) return '< 1 min'
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours === 0) return `${minutes} min`
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`
}

// ---- Local dates -------------------------------------------------------------------------
// The server stores instants (UTC). People think in local days, so every "day", "week" and
// "month" below is the one of the browser's time zone, turned into an instant for the API.

export function startOfLocalDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

/** The week starts on Monday (SRS 4.1). */
export function startOfLocalWeek(date: Date): Date {
  const sinceMonday = (date.getDay() + 6) % 7 // Sunday is 0 in JS
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() - sinceMonday)
}

export function startOfLocalMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1)
}

/** `YYYY-MM-DD` in local time: the value of an `<input type="date">`. */
export function toDateInput(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`
}

/** `HH:MM` in local time: the value of an `<input type="time">`. */
export function toTimeInput(date: Date): string {
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** `YYYY-MM-DDTHH:MM` in local time: the value of an `<input type="datetime-local">`. */
export function toDateTimeInput(date: Date): string {
  return `${toDateInput(date)}T${toTimeInput(date)}`
}

const DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_PATTERN = /^(\d{2}):(\d{2})$/

/**
 * A local date (and time) typed into the inputs, as a Date. Returns null for anything that is not
 * a real moment: `2026-02-30` would silently become March 2 with `new Date(...)`, so the result
 * is compared back to the parts.
 *
 * Without `timeText` it is a date only and the result is the start of that day. Only the day is
 * validated then: in some zones the clocks jump at midnight (Santiago, Havana), so 00:00 does not
 * exist on that day and checking the hour would wrongly reject a perfectly good date.
 */
export function parseLocal(dateText: string, timeText?: string): Date | null {
  const dateParts = DATE_PATTERN.exec(dateText)
  if (!dateParts) return null
  const [year, month, day] = [Number(dateParts[1]), Number(dateParts[2]), Number(dateParts[3])]

  if (timeText === undefined) {
    // Noon exists on every day in every zone, so it can be used to check the calendar day.
    const noon = new Date(year, month - 1, day, 12)
    if (noon.getFullYear() !== year || noon.getMonth() !== month - 1 || noon.getDate() !== day) return null
    // For a skipped midnight JavaScript returns the first moment that exists, which is the start of the day.
    return new Date(year, month - 1, day)
  }

  const timeParts = TIME_PATTERN.exec(timeText)
  if (!timeParts) return null
  const [hour, minute] = [Number(timeParts[1]), Number(timeParts[2])]
  const date = new Date(year, month - 1, day, hour, minute)
  const same =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute
  return same ? date : null
}

/** Local date + time to the ISO instant the API wants, or null when the text is not a real moment. */
export function localToInstant(dateText: string, timeText?: string): string | null {
  return parseLocal(dateText, timeText)?.toISOString() ?? null
}

/** A `datetime-local` value (`YYYY-MM-DDTHH:MM`) as a Date, or null. */
export function parseDateTimeInput(value: string): Date | null {
  const [dateText = '', timeText = ''] = value.split('T')
  return parseLocal(dateText, timeText)
}

/** The first whole minute at or after `date` (an input cannot hold seconds, so a start of 10:00:30 means 10:01). */
export function ceilToMinute(date: Date): Date {
  return new Date(Math.ceil(date.getTime() / MINUTE) * MINUTE)
}

export function floorToMinute(date: Date): Date {
  return new Date(Math.floor(date.getTime() / MINUTE) * MINUTE)
}

/** The local day of an instant as `YYYY-MM-DD`; sessions are grouped under it. */
export function localDayKey(iso: string): string {
  return toDateInput(new Date(iso))
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

/** `Tuesday, 22 December 2026` for a `YYYY-MM-DD` key. Written by hand so it never depends on the browser's locale. */
export function formatDayHeading(dayKey: string): string {
  const date = parseLocal(dayKey)
  if (!date) return dayKey
  return `${WEEKDAYS[date.getDay()]}, ${date.getDate()} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`
}

/** `Mon 22 Dec`: short and unambiguous, used to tell rows apart for screen readers. */
export function formatShortDay(iso: string): string {
  const date = new Date(iso)
  return `${WEEKDAYS[date.getDay()].slice(0, 3)} ${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`
}

/** `10:00–11:25` in local time (24 hours). A missing end gives `10:00–`. */
export function formatTimeRange(startedAt: string, endedAt: string | null): string {
  const start = toTimeInput(new Date(startedAt))
  return `${start}–${endedAt === null ? '' : toTimeInput(new Date(endedAt))}`
}

// ---- Periods of the history filter -------------------------------------------------------

export const PERIODS = ['week', '7days', 'month', 'all', 'custom'] as const
export type Period = (typeof PERIODS)[number]

export const PERIOD_LABELS: Record<Period, string> = {
  week: 'This week',
  '7days': 'Last 7 days',
  month: 'This month',
  all: 'All time',
  custom: 'Custom dates',
}

export interface InstantRange {
  from?: string
  to?: string
}

/**
 * The `from` / `to` instants for a period (`from <= startedAt < to`).
 * "Last 7 days" is today and the six days before it, from the start of that day, so the value
 * stays the same all day and the list is not re-requested on every render.
 * A custom `to` date is inclusive for the user, so the instant is the start of the next day.
 */
export function periodRange(period: Period, now: Date, customFrom = '', customTo = ''): InstantRange {
  switch (period) {
    case 'week':
      return { from: startOfLocalWeek(now).toISOString() }
    case '7days':
      return { from: new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6).toISOString() }
    case 'month':
      return { from: startOfLocalMonth(now).toISOString() }
    case 'all':
      return {}
    case 'custom': {
      const from = parseLocal(customFrom)
      const lastDay = parseLocal(customTo)
      return {
        from: from?.toISOString(),
        to: lastDay
          ? new Date(lastDay.getFullYear(), lastDay.getMonth(), lastDay.getDate() + 1).toISOString()
          : undefined,
      }
    }
  }
}
