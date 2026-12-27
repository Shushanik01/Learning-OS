import { type FormEvent, useState } from 'react'
import {
  ceilToMinute,
  floorToMinute,
  parseDateTimeInput,
  toDateTimeInput,
} from './time.ts'
import '../library/lib.css'
import './sessions.css'

export const END_TIME_MESSAGE = 'The end time must be between the session start and now.'

interface StopEarlierFormProps {
  startedAt: string
  /** The current time on the server's clock; read when the form is submitted, so it is never stale. */
  getNowMs: () => number
  /** Resolves when the stop was refused or failed, so the form stays open. */
  onSubmit: (endedAt: string) => Promise<void>
  onCancel: () => void
}

/** "I actually stopped at 19:30": stops the session at an earlier time. */
export function StopEarlierForm({ startedAt, getNowMs, onSubmit, onCancel }: StopEarlierFormProps) {
  // A datetime-local input has no seconds: the first valid minute is the one after the start,
  // and the last is the minute before the current one.
  const min = toDateTimeInput(ceilToMinute(new Date(startedAt)))
  const [value, setValue] = useState(() => toDateTimeInput(floorToMinute(new Date(getNowMs()))))
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const end = parseDateTimeInput(value)
    // The same rule the server applies (INVALID_END_TIME), checked first so the answer is instant.
    if (!end || end.getTime() < Date.parse(startedAt) || end.getTime() > getNowMs()) {
      setProblem(END_TIME_MESSAGE)
      return
    }
    setProblem(null)
    setBusy(true)
    await onSubmit(end.toISOString())
    setBusy(false)
  }

  return (
    <form
      className="timer-form"
      aria-label="Stop at an earlier time"
      onSubmit={(event) => void submit(event)}
      // Escape is a shortcut for Cancel.
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !busy) onCancel()
      }}
    >
      <label className="lib-field">
        Stopped at
        <input
          type="datetime-local"
          required
          autoFocus
          min={min}
          max={toDateTimeInput(floorToMinute(new Date(getNowMs())))}
          value={value}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      <p className="lib-note">Time after this moment is not counted.</p>
      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      <div className="lib-actions">
        <button type="submit" disabled={busy}>
          {busy ? 'Stopping…' : 'Stop at this time'}
        </button>
        <button type="button" disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
