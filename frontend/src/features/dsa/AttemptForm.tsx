import { type FormEvent, useId, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { toDateTimeInput } from '../sessions/time.ts'
import { useServerNowGetter } from '../sessions/useServerClock.ts'
import { attemptInstant, minutesToSeconds, notesPayload, notesProblem, type NotesText } from './attempt-form.ts'
import { AttemptNotesFields } from './AttemptNotesFields.tsx'
import { type DsaAttemptResult, type DsaProblemStatus, useCreateDsaAttemptMutation } from './dsaApi.ts'
import { RESULT_LABELS, STATUS_LABELS } from './labels.ts'
import '../library/lib.css'
import './dsa.css'

const RESULTS: readonly DsaAttemptResult[] = ['SOLVED', 'FAILED']
const NO_NOTES: NotesText = { approachNotes: '', mistakes: '', solutionNotes: '' }

/** The form of "Log attempt". The server moves the problem's status, and the answer tells which one it is now. */
export function AttemptForm({ problemId }: { problemId: string }) {
  const [createAttempt, { isLoading }] = useCreateDsaAttemptMutation()
  const getNowMs = useServerNowGetter()
  const [result, setResult] = useState<DsaAttemptResult | ''>('')
  // The box starts at "now". Until the user touches it no time is sent at all, so a form that was
  // left open for an hour still logs the attempt at the moment of saving (the server's "now").
  const [when, setWhen] = useState(() => toDateTimeInput(new Date(getNowMs())))
  const [whenEdited, setWhenEdited] = useState(false)
  const [minutes, setMinutes] = useState('')
  const [notes, setNotes] = useState(NO_NOTES)
  const [problem, setProblem] = useState<string | null>(null)
  const [serverError, setServerError] = useState<unknown>(null)
  const [newStatus, setNewStatus] = useState<DsaProblemStatus | null>(null)
  const errorId = useId()

  async function submit(event: FormEvent) {
    event.preventDefault()
    setNewStatus(null)
    setServerError(null)

    const time = whenEdited ? attemptInstant(when, getNowMs()) : null
    const spent = minutesToSeconds(minutes)
    const found =
      result === '' ? 'Choose a result.'
      : time && !time.ok ? time.error
      : !spent.ok ? spent.error
      : notesProblem(notes)
    setProblem(found)
    if (found || result === '' || !spent.ok) return

    const response = await createAttempt({
      problemId,
      result,
      ...(time?.ok ? { attemptedAt: time.attemptedAt } : {}),
      timeSpentSeconds: spent.seconds,
      ...notesPayload(notes),
    })
    if (response.error) {
      setServerError(response.error)
      return
    }
    // "Clear the form": the next attempt starts from scratch, with the time at "now" again.
    setNewStatus(response.data.problem.status)
    setResult('')
    setWhen(toDateTimeInput(new Date(getNowMs())))
    setWhenEdited(false)
    setMinutes('')
    setNotes(NO_NOTES)
  }

  return (
    <form className="lib-form dsa-form" aria-label="Log attempt" noValidate onSubmit={(event) => void submit(event)}>
      <fieldset className="lib-fieldset">
        <legend>Result</legend>
        <div className="dsa-radio-row">
          {RESULTS.map((value) => (
            <label key={value} className="lib-option">
              <input
                type="radio"
                name={`${errorId}-result`}
                checked={result === value}
                onChange={() => setResult(value)}
              />
              {RESULT_LABELS[value]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="dsa-field-row">
        <label>
          Date and time
          <input
            type="datetime-local"
            value={when}
            onChange={(event) => {
              setWhen(event.target.value)
              setWhenEdited(true)
            }}
          />
        </label>
        <label>
          Time spent in minutes (optional)
          <input
            type="number"
            min={1}
            max={1440}
            step={1}
            inputMode="numeric"
            value={minutes}
            onChange={(event) => setMinutes(event.target.value)}
          />
        </label>
      </div>
      <AttemptNotesFields values={notes} onChange={setNotes} />

      {problem && (
        <p id={errorId} role="alert" className="form-error">
          {problem}
        </p>
      )}
      {serverError !== null && <ApiErrorMessage error={serverError} />}
      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : 'Log attempt'}
        </button>
      </div>
      {/* Always in the page (a live region must exist before its text changes), so the new status is announced. */}
      <p role="status" className="dsa-status-note">
        {newStatus ? `Status is now ${STATUS_LABELS[newStatus]}` : ''}
      </p>
    </form>
  )
}
