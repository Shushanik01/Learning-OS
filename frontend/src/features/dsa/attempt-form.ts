import { parseDateTimeInput } from '../sessions/time.ts'
import type { AttemptNotes, DsaAttempt } from './dsaApi.ts'

// Rules of the attempt forms (section 5 of docs/architecture/dsa-api.md), without React so they are easy to test.

export const NOTES_MAX = 10000
export const MAX_MINUTES = 1440
/** The server accepts a time this far ahead of its clock (clocks of two machines never agree exactly). */
export const FUTURE_ALLOWANCE_MS = 5 * 60 * 1000

/** What the three notes fields hold, as typed. */
export interface NotesText {
  approachNotes: string
  mistakes: string
  solutionNotes: string
}

export const NOTE_FIELDS: readonly { key: keyof NotesText; label: string }[] = [
  { key: 'approachNotes', label: 'Approach' },
  { key: 'mistakes', label: 'Mistakes' },
  { key: 'solutionNotes', label: 'Solution notes' },
]

export type MinutesResult = { ok: true; seconds: number | null } | { ok: false; error: string }

/** "25" minutes become 1500 seconds; an empty box means "not given". The API stores seconds (1..86400). */
export function minutesToSeconds(text: string): MinutesResult {
  const value = text.trim()
  if (value === '') return { ok: true, seconds: null }
  const minutes = Number(value)
  if (!/^\d+$/.test(value) || minutes < 1 || minutes > MAX_MINUTES) {
    return { ok: false, error: `Enter whole minutes from 1 to ${MAX_MINUTES}.` }
  }
  return { ok: true, seconds: minutes * 60 }
}

/** The minutes shown in an edit box for a stored number of seconds (rounded; a stored 90 s shows 2). */
export function secondsToMinutesText(seconds: number | null): string {
  return seconds === null ? '' : String(Math.max(1, Math.round(seconds / 60)))
}

/** The first problem with the notes, or null. */
export function notesProblem(notes: NotesText): string | null {
  for (const { key, label } of NOTE_FIELDS) {
    if (notes[key].trim().length > NOTES_MAX) return `${label} is too long (at most ${NOTES_MAX} characters).`
  }
  return null
}

export type AttemptTimeResult = { ok: true; attemptedAt: string } | { ok: false; error: string }

/**
 * A `datetime-local` value as the ISO instant the API wants. The server refuses a time later than
 * its own clock plus five minutes, so the same check is made here against the corrected clock.
 */
export function attemptInstant(value: string, nowMs: number): AttemptTimeResult {
  const date = parseDateTimeInput(value)
  if (!date) return { ok: false, error: 'Enter a valid date and time.' }
  if (date.getFullYear() < 2000 || date.getFullYear() >= 2100) {
    return { ok: false, error: 'The date must be between the years 2000 and 2099.' }
  }
  if (date.getTime() > nowMs + FUTURE_ALLOWANCE_MS) {
    return { ok: false, error: 'The attempt time cannot be in the future.' }
  }
  return { ok: true, attemptedAt: date.toISOString() }
}

const orNull = (text: string) => text.trim() || null

/** The three notes as the API wants them: trimmed, empty as null. */
export function notesPayload(notes: NotesText): Required<Pick<AttemptNotes, 'approachNotes' | 'mistakes' | 'solutionNotes'>> {
  return {
    approachNotes: orNull(notes.approachNotes),
    mistakes: orNull(notes.mistakes),
    solutionNotes: orNull(notes.solutionNotes),
  }
}

export function attemptToNotesText(attempt: DsaAttempt): NotesText {
  return {
    approachNotes: attempt.approachNotes ?? '',
    mistakes: attempt.mistakes ?? '',
    solutionNotes: attempt.solutionNotes ?? '',
  }
}

/**
 * What an edit changes: time spent and the notes only (the result and the time are fixed).
 * Compared with the attempt as the form was opened with; unchanged fields are not sent. The time is
 * compared as the text the user sees, so a stored 90 s that was never touched is not rewritten as 120 s.
 */
export function attemptChanges(
  initial: { minutes: string; notes: NotesText },
  current: { minutes: string; notes: NotesText },
  seconds: number | null,
): AttemptNotes {
  const changes: AttemptNotes = {}
  if (current.minutes.trim() !== initial.minutes) changes.timeSpentSeconds = seconds
  const payload = notesPayload(current.notes)
  const before = notesPayload(initial.notes)
  for (const { key } of NOTE_FIELDS) {
    if (payload[key] !== before[key]) changes[key] = payload[key]
  }
  return changes
}
