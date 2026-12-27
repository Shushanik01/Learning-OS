import { useId, useRef, useState } from 'react'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { EditSessionForm } from './EditSessionForm.tsx'
import { type LearningSession, useDeleteSessionMutation } from './sessionsApi.ts'
import { formatDuration, formatShortDay, formatTimeRange } from './time.ts'
import '../library/lib.css'
import './sessions.css'

interface SessionRowProps {
  session: LearningSession
  /** Called with this row's element after a successful delete, so the list can move focus. */
  onRemoved?: (element: HTMLElement | null) => void
  /** Called when a delete finds the session already gone. */
  onMissing?: () => void
}

/** One finished session in the history. */
export function SessionRow({ session, onRemoved, onMissing }: SessionRowProps) {
  const [editing, setEditing] = useState(false)
  const [showNotes, setShowNotes] = useState(false)
  const [deleteSession] = useDeleteSessionMutation()
  const rowRef = useRef<HTMLLIElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const notesId = useId()
  useRestoreFocus(editing, editButton)

  const timeRange = formatTimeRange(session.startedAt, session.endedAt)
  // The day is part of the name: "Edit 10:00–11:25" would be the same button on every day.
  const label = `${formatShortDay(session.startedAt)} ${timeRange}`
  const { direction, topic } = session

  return (
    <li ref={rowRef} className="lib-card sess-row">
      <div className="sess-main">
        <span className="sess-time">{timeRange}</span>
        <strong className="sess-duration">{formatDuration(session.durationSeconds ?? 0)}</strong>
        <span className="sess-chip">
          <span className="timer-dot" style={{ backgroundColor: direction.color ?? undefined }} aria-hidden="true" />
          {direction.name}
        </span>
        {topic && <span className="sess-topic">{topic.name}</span>}
        <span className="timer-badge">{session.type === 'TIMER' ? 'Timer' : 'Manual'}</span>
      </div>

      {session.title && <p className="sess-title">{session.title}</p>}

      {session.notes && (
        <div className="sess-notes">
          <button
            type="button"
            className="link-button"
            aria-expanded={showNotes}
            aria-controls={notesId}
            onClick={() => setShowNotes(!showNotes)}
          >
            {showNotes ? 'Hide notes' : 'Show notes'}
          </button>
          {/* One line when closed, so a long note does not stretch the list; the text is never HTML. */}
          <p id={notesId} className={showNotes ? 'sess-notes-text lib-pre' : 'sess-notes-text sess-notes-preview'}>
            {session.notes}
          </p>
        </div>
      )}

      {editing ? (
        <EditSessionForm session={session} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      ) : (
        <div className="lib-card-actions">
          <button ref={editButton} type="button" aria-label={`Edit session ${label}`} onClick={() => setEditing(true)}>
            Edit
          </button>
          <DeleteControl
            name={`session ${label}`}
            warning="Delete this session? Its time is no longer counted. This cannot be undone."
            conflictMessage="This session cannot be deleted right now. Please try again."
            notFoundMessage="This session no longer exists. The list is being refreshed."
            onNotFound={onMissing}
            onDelete={async () => {
              await deleteSession(session.id).unwrap()
              onRemoved?.(rowRef.current)
            }}
          />
        </div>
      )}
    </li>
  )
}
