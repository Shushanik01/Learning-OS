import { parseLocal, toDateInput, toTimeInput } from './time.ts'

// Form values and checks for logging a session by hand. Pure, so the rules are unit-tested.
// The server checks everything again; these checks only give an answer before the request.

export const MAX_MINUTES = 1440 // 24 hours, the server's limit for durationMinutes
export const TITLE_MAX = 200
export const NOTES_MAX = 5000

/** Everything is text, because that is what the inputs hold. */
export interface ManualTimeValues {
  /** `YYYY-MM-DD` */
  date: string
  /** `HH:MM` */
  startTime: string
  hours: string
  minutes: string
}

export type ManualTimes = { ok: true; startedAt: string; durationMinutes: number } | { ok: false; error: string }

export const FUTURE_MESSAGE = 'A logged session must end in the past.'

export function defaultManualTimes(now: Date): ManualTimeValues {
  return { date: toDateInput(now), startTime: '', hours: '0', minutes: '30' }
}

/** The values of an existing manual session, for the edit form. */
export function manualTimesOf(startedAt: string, durationSeconds: number): ManualTimeValues {
  const start = new Date(startedAt)
  const totalMinutes = Math.round(durationSeconds / 60)
  return {
    date: toDateInput(start),
    startTime: toTimeInput(start),
    hours: String(Math.floor(totalMinutes / 60)),
    minutes: String(totalMinutes % 60),
  }
}

/** A whole number from text, or null (empty text, decimals and "1e2" are not allowed). */
function wholeNumber(text: string): number | null {
  return /^\d{1,4}$/.test(text.trim()) ? Number(text) : null
}

/** Turns the typed values into what the API wants, or says what is wrong. */
export function buildManualTimes(values: ManualTimeValues, nowMs: number): ManualTimes {
  const start = parseLocal(values.date, values.startTime)
  if (!start) return { ok: false, error: 'Choose a valid date and start time.' }

  const hours = wholeNumber(values.hours)
  const minutes = wholeNumber(values.minutes)
  if (hours === null || minutes === null || minutes > 59) {
    return { ok: false, error: 'Enter the duration as whole hours (0 or more) and minutes (0 to 59).' }
  }
  const durationMinutes = hours * 60 + minutes
  if (durationMinutes < 1 || durationMinutes > MAX_MINUTES) {
    return { ok: false, error: 'The duration must be between 1 minute and 24 hours.' }
  }

  if (start.getTime() + durationMinutes * 60_000 > nowMs) return { ok: false, error: FUTURE_MESSAGE }
  return { ok: true, startedAt: start.toISOString(), durationMinutes }
}

/** Empty text becomes null (the API's "no value"); the server trims too. */
export const blankToNull = (text: string): string | null => (text.trim() === '' ? null : text.trim())
