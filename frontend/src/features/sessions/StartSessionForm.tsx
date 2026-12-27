import { type FormEvent, useState } from 'react'
import { DirectionTopicFields } from './DirectionTopicFields.tsx'
import { blankToNull, TITLE_MAX } from './session-form.ts'
import { START_KEY, useStartSessionMutation } from './sessionsApi.ts'
import '../library/lib.css'
import './sessions.css'

interface StartSessionFormProps {
  /** Called just before the request goes out, so the bar can prepare where the focus goes next. */
  onBeforeStart: () => void
  onDone: () => void
  onCancel: () => void
  /**
   * Reports a refused start (null clears it). The bar shows it, not the form: after a 409 the bar
   * switches to the session that is really open, and this form is gone by then.
   */
  onError: (error: unknown) => void
}

/** The small form of the timer bar: what are you about to study? */
export function StartSessionForm({ onBeforeStart, onDone, onCancel, onError }: StartSessionFormProps) {
  const [startSession, { isLoading }] = useStartSessionMutation({ fixedCacheKey: START_KEY })
  const [target, setTarget] = useState({ directionId: '', topicId: '' })
  const [title, setTitle] = useState('')

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    onError(null)
    onBeforeStart()
    const result = await startSession({
      directionId: target.directionId,
      topicId: target.topicId || null,
      title: blankToNull(title),
    })
    if (result.error) onError(result.error)
    else onDone()
  }

  return (
    <form
      className="timer-form"
      aria-label="Start a session"
      onSubmit={(event) => void onSubmit(event)}
      // Escape is a shortcut for Cancel.
      onKeyDown={(event) => {
        if (event.key === 'Escape') onCancel()
      }}
    >
      <DirectionTopicFields
        directionId={target.directionId}
        topicId={target.topicId}
        onChange={(next) => {
          onError(null)
          setTarget(next)
        }}
        autoFocus
      />
      <label className="lib-field">
        Title (optional)
        <input type="text" maxLength={TITLE_MAX} value={title} onChange={(event) => setTitle(event.target.value)} />
      </label>
      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Starting…' : 'Start'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
