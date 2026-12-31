import { type FormEvent, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { formatDuration } from '../sessions/time.ts'
import {
  attemptChanges,
  attemptToNotesText,
  minutesToSeconds,
  NOTE_FIELDS,
  notesProblem,
  secondsToMinutesText,
} from './attempt-form.ts'
import { AttemptNotesFields } from './AttemptNotesFields.tsx'
import { ResultBadge } from './badges.tsx'
import { type DsaAttempt, useDeleteDsaAttemptMutation, useUpdateDsaAttemptMutation } from './dsaApi.ts'
import { formatAttemptTime } from './format.ts'
import '../library/lib.css'
import './dsa.css'

function AttemptEditForm({ attempt, onDone }: { attempt: DsaAttempt; onDone: () => void }) {
  const [updateAttempt, { isLoading }] = useUpdateDsaAttemptMutation()
  // Frozen at mount: the diff is against what the form was opened with.
  const [initial] = useState(() => ({
    minutes: secondsToMinutesText(attempt.timeSpentSeconds),
    notes: attemptToNotesText(attempt),
  }))
  const [minutes, setMinutes] = useState(initial.minutes)
  const [notes, setNotes] = useState(initial.notes)
  const [problem, setProblem] = useState<string | null>(null)
  const [serverError, setServerError] = useState<unknown>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const spent = minutesToSeconds(minutes)
    const found = !spent.ok ? spent.error : notesProblem(notes)
    setProblem(found)
    if (found || !spent.ok) return

    const changes = attemptChanges(initial, { minutes, notes }, spent.seconds)
    // Nothing changed: nothing to send. (The API also refuses an empty PATCH.)
    if (Object.keys(changes).length === 0) {
      onDone()
      return
    }
    setServerError(null)
    const result = await updateAttempt({ id: attempt.id, problemId: attempt.problemId, ...changes })
    if (result.error) setServerError(result.error)
    else onDone()
  }

  return (
    <form className="lib-form dsa-form" aria-label="Edit attempt" noValidate onSubmit={(event) => void submit(event)}>
      <p className="lib-note">The result and time are fixed. Delete the attempt and log it again to change them.</p>
      <label>
        Time spent in minutes (optional)
        <input
          type="number"
          min={1}
          max={1440}
          step={1}
          inputMode="numeric"
          autoFocus
          value={minutes}
          onChange={(event) => setMinutes(event.target.value)}
        />
      </label>
      <AttemptNotesFields values={notes} onChange={setNotes} />
      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      {serverError !== null && <ApiErrorMessage error={serverError} />}
      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={isLoading} onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  )
}

interface AttemptItemProps {
  attempt: DsaAttempt
  /** Called with this item's element after a successful delete, so the list can move focus. */
  onRemoved: (element: HTMLElement | null) => void
}

export function AttemptItem({ attempt, onRemoved }: AttemptItemProps) {
  const [editing, setEditing] = useState(false)
  const [deleteAttempt] = useDeleteDsaAttemptMutation()
  const item = useRef<HTMLLIElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  useRestoreFocus(editing, editButton)

  const when = formatAttemptTime(attempt.attemptedAt)
  const notes = NOTE_FIELDS.filter(({ key }) => attempt[key])

  return (
    <li ref={item} className="lib-card dsa-attempt">
      <p className="dsa-attempt-main">
        <time dateTime={attempt.attemptedAt}>{when}</time>
        <ResultBadge result={attempt.result} />
        {attempt.timeSpentSeconds !== null && <span>{formatDuration(attempt.timeSpentSeconds)}</span>}
      </p>

      {notes.length > 0 && (
        <details className="dsa-attempt-notes">
          <summary>Notes</summary>
          {notes.map(({ key, label }) => (
            <div key={key}>
              <h4>{label}</h4>
              <p className="lib-pre">{attempt[key]}</p>
            </div>
          ))}
        </details>
      )}

      {editing ? (
        <AttemptEditForm attempt={attempt} onDone={() => setEditing(false)} />
      ) : (
        <div className="lib-card-actions">
          <button ref={editButton} type="button" aria-label={`Edit attempt of ${when}`} onClick={() => setEditing(true)}>
            Edit
          </button>
          <DeleteControl
            name={`attempt of ${when}`}
            warning="Delete this attempt? The problem status will not change."
            conflictMessage="This attempt could not be deleted right now. Try again in a moment."
            notFoundMessage="This attempt was already deleted."
            onDelete={async () => {
              await deleteAttempt({ id: attempt.id, problemId: attempt.problemId }).unwrap()
              onRemoved(item.current)
            }}
          />
        </div>
      )}
    </li>
  )
}
