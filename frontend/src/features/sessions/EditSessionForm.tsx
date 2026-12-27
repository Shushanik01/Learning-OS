import { type FormEvent, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { DirectionTopicFields } from './DirectionTopicFields.tsx'
import { blankToNull, buildManualTimes, manualTimesOf } from './session-form.ts'
import { ManualTimeFields, SessionTextFields } from './SessionFormFields.tsx'
import { type LearningSession, useUpdateSessionMutation } from './sessionsApi.ts'
import { toDateInput } from './time.ts'
import { useServerNowGetter } from './useServerClock.ts'
import '../library/lib.css'
import './sessions.css'

export const TIMER_LOCKED_HINT = 'The times of a timer session cannot be changed. Delete it and log it by hand instead.'

interface EditSessionFormProps {
  session: LearningSession
  onDone: () => void
  onCancel: () => void
}

/**
 * Edits a finished session. Direction, topic, title and notes can always change. The times can
 * only change on a manual session: a timer session's times are a record of what really happened.
 */
export function EditSessionForm({ session, onDone, onCancel }: EditSessionFormProps) {
  const [updateSession, { isLoading, error, reset }] = useUpdateSessionMutation()
  const manual = session.type === 'MANUAL'
  const [target, setTarget] = useState({ directionId: session.direction.id, topicId: session.topic?.id ?? '' })
  const [text, setText] = useState({ title: session.title ?? '', notes: session.notes ?? '' })
  const initialTimes = manual ? manualTimesOf(session.startedAt, session.durationSeconds ?? 0) : null
  const [times, setTimes] = useState(initialTimes)
  const [problem, setProblem] = useState<string | null>(null)
  // "Ends in the past" is judged on the server's clock, the same one the bar uses.
  const getNowMs = useServerNowGetter()
  // Read once: the date picker's upper limit does not need to follow the clock.
  const [today] = useState(() => toDateInput(new Date()))

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    let timeChanges: { startedAt: string; durationMinutes: number } | null = null
    // Times are only sent when they were changed: an untouched session is never re-checked for overlaps.
    if (times && JSON.stringify(times) !== JSON.stringify(initialTimes)) {
      const built = buildManualTimes(times, getNowMs())
      if (!built.ok) {
        setProblem(built.error)
        return
      }
      timeChanges = built
    }
    setProblem(null)
    const result = await updateSession({
      id: session.id,
      // The UI always sends both: a changed direction would otherwise clear the topic.
      directionId: target.directionId,
      topicId: target.topicId || null,
      title: blankToNull(text.title),
      notes: blankToNull(text.notes),
      ...(timeChanges && { startedAt: timeChanges.startedAt, durationMinutes: timeChanges.durationMinutes }),
    })
    if (!result.error) onDone()
  }

  const edited = () => {
    setProblem(null)
    reset()
  }

  return (
    <form className="lib-form sess-form" aria-label="Edit session" onSubmit={(event) => void onSubmit(event)}>
      <DirectionTopicFields
        directionId={target.directionId}
        topicId={target.topicId}
        autoFocus
        onChange={(next) => {
          edited()
          setTarget(next)
        }}
      />
      {times ? (
        <ManualTimeFields
          values={times}
          maxDate={today}
          onChange={(next) => {
            edited()
            setTimes(next)
          }}
        />
      ) : (
        <p className="lib-note">{TIMER_LOCKED_HINT}</p>
      )}
      <SessionTextFields title={text.title} notes={text.notes} onChange={setText} />

      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      {error && <ApiErrorMessage error={error} />}

      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : 'Save'}
        </button>
        <button type="button" disabled={isLoading} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
