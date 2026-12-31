import { describe, expect, it } from 'vitest'
import {
  attemptChanges,
  attemptInstant,
  minutesToSeconds,
  notesPayload,
  notesProblem,
  secondsToMinutesText,
} from './attempt-form.ts'

const NO_NOTES = { approachNotes: '', mistakes: '', solutionNotes: '' }

describe('minutesToSeconds', () => {
  it('turns whole minutes into seconds and an empty box into null', () => {
    expect(minutesToSeconds('25')).toEqual({ ok: true, seconds: 1500 })
    expect(minutesToSeconds('  ')).toEqual({ ok: true, seconds: null })
    expect(minutesToSeconds('1440')).toEqual({ ok: true, seconds: 86400 })
  })

  it.each(['0', '1441', '-5', '2.5', 'abc', '1e2'])('refuses %s', (text) => {
    expect(minutesToSeconds(text)).toEqual({ ok: false, error: 'Enter whole minutes from 1 to 1440.' })
  })
})

describe('secondsToMinutesText', () => {
  it('rounds to whole minutes, never to zero', () => {
    expect(secondsToMinutesText(1500)).toBe('25')
    expect(secondsToMinutesText(90)).toBe('2')
    expect(secondsToMinutesText(10)).toBe('1')
    expect(secondsToMinutesText(null)).toBe('')
  })
})

describe('attemptInstant', () => {
  const now = new Date(2026, 11, 31, 12, 0).getTime()

  it('turns a local date and time into an instant', () => {
    expect(attemptInstant('2026-12-31T10:30', now)).toEqual({
      ok: true,
      attemptedAt: new Date(2026, 11, 31, 10, 30).toISOString(),
    })
  })

  it('allows the same five minutes of clock drift as the server, not more', () => {
    expect(attemptInstant('2026-12-31T12:05', now).ok).toBe(true)
    expect(attemptInstant('2026-12-31T12:06', now)).toEqual({ ok: false, error: 'The attempt time cannot be in the future.' })
  })

  it('refuses text that is not a real moment, and years outside 2000..2099', () => {
    expect(attemptInstant('', now).ok).toBe(false)
    expect(attemptInstant('2026-02-30T10:00', now).ok).toBe(false)
    expect(attemptInstant('1999-12-31T10:00', now).ok).toBe(false)
  })
})

describe('notes', () => {
  it('trims and sends empty notes as null', () => {
    expect(notesPayload({ approachNotes: ' hash map ', mistakes: '  ', solutionNotes: '' })).toEqual({
      approachNotes: 'hash map',
      mistakes: null,
      solutionNotes: null,
    })
  })

  it('names the field that is too long', () => {
    expect(notesProblem({ ...NO_NOTES, mistakes: 'm'.repeat(10001) })).toBe('Mistakes is too long (at most 10000 characters).')
    expect(notesProblem(NO_NOTES)).toBeNull()
  })
})

describe('attemptChanges', () => {
  const initial = { minutes: '25', notes: { ...NO_NOTES, approachNotes: 'old' } }

  it('is empty when nothing changed (a stored 90 s is not rewritten)', () => {
    expect(attemptChanges(initial, { ...initial }, 1500)).toEqual({})
  })

  it('sends the changed time and notes only', () => {
    const current = { minutes: '30', notes: { ...NO_NOTES, approachNotes: 'old', mistakes: 'off by one' } }
    expect(attemptChanges(initial, current, 1800)).toEqual({ timeSpentSeconds: 1800, mistakes: 'off by one' })
  })

  it('clears with null', () => {
    expect(attemptChanges(initial, { minutes: '', notes: NO_NOTES }, null)).toEqual({
      timeSpentSeconds: null,
      approachNotes: null,
    })
  })
})
