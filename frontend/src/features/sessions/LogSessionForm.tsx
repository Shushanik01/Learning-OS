import { type FormEvent, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { DirectionTopicFields } from './DirectionTopicFields.tsx'
import { blankToNull, buildManualTimes, defaultManualTimes } from './session-form.ts'
import { ManualTimeFields, SessionTextFields } from './SessionFormFields.tsx'
import { type LearningSession, useLogSessionMutation } from './sessionsApi.ts'
import { toDateInput } from './time.ts'
import { useServerNowGetter } from './useServerClock.ts'
import '../library/lib.css'
import './sessions.css'

interface LogSessionFormProps {
  /** Gets the session the server created. */
  onDone: (session: LearningSession) => void
  onCancel: () => void
}

/** Logs a finished session by hand (for study that was not timed). */
export function LogSessionForm({ onDone, onCancel }: LogSessionFormProps) {
  const [logSession, { isLoading, error, reset }] = useLogSessionMutation()
  const [target, setTarget] = useState({ directionId: '', topicId: '' })
  const [text, setText] = useState({ title: '', notes: '' })
  const [times, setTimes] = useState(() => defaultManualTimes(new Date()))
  const [problem, setProblem] = useState<string | null>(null)
  // "Ends in the past" is judged on the server's clock, the same one the bar uses.
  const getNowMs = useServerNowGetter()
  // Read once: the date picker's upper limit does not need to follow the clock.
  const [today] = useState(() => toDateInput(new Date()))

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const built = buildManualTimes(times, getNowMs())
    if (!built.ok) {
      setProblem(built.error)
      return
    }
    setProblem(null)
    const result = await logSession({
      directionId: target.directionId,
      topicId: target.topicId || null,
      title: blankToNull(text.title),
      notes: blankToNull(text.notes),
      startedAt: built.startedAt,
      durationMinutes: built.durationMinutes,
    })
    if (result.data) onDone(result.data)
  }

  // Any edit makes the earlier answer (a client check or a server refusal) out of date.
  const edited = () => {
    setProblem(null)
    reset()
  }

  return (
    <form className="lib-form sess-form" aria-label="Log a session" onSubmit={(event) => void onSubmit(event)}>
      <DirectionTopicFields
        directionId={target.directionId}
        topicId={target.topicId}
        autoFocus
        onChange={(next) => {
          edited()
          setTarget(next)
        }}
      />
      <ManualTimeFields
        values={times}
        maxDate={today}
        onChange={(next) => {
          edited()
          setTimes(next)
        }}
      />
      <SessionTextFields title={text.title} notes={text.notes} onChange={setText} />

      {problem && (
        <p role="alert" className="form-error">
          {problem}
        </p>
      )}
      {error && <ApiErrorMessage error={error} />}

      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : 'Log session'}
        </button>
        <button type="button" disabled={isLoading} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
