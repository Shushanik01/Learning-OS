import { useEffect, useRef, useState } from 'react'
import { StartSessionButton } from '../sessions/StartSessionButton.tsx'
import { DirectionEditForm } from './DirectionEditForm.tsx'
import { type Direction, TOPIC_STATUSES } from './directionsApi.ts'
import { DIRECTION_STATUS_LABELS, TOPIC_STATUS_LABELS } from './labels.ts'
import './directions.css'

export function DirectionHeader({ direction }: { direction: Direction }) {
  const [editing, setEditing] = useState(false)
  const editButton = useRef<HTMLButtonElement>(null)
  const justClosed = useRef(false)
  const { progress } = direction

  // The Edit button is unmounted while the form is open, so focus can only go back to
  // it after it has been rendered again.
  useEffect(() => {
    if (!editing && justClosed.current) {
      justClosed.current = false
      editButton.current?.focus()
    }
  }, [editing])

  function closeForm() {
    justClosed.current = true
    setEditing(false)
  }

  return (
    <div className="dir-header">
      <div className="dir-meta">
        {direction.color && (
          <span
            className="dir-swatch"
            role="img"
            aria-label={`Colour ${direction.color}`}
            style={{ backgroundColor: direction.color }}
          />
        )}
        <span className="topic-badge">{DIRECTION_STATUS_LABELS[direction.status]}</span>
        {!editing && (
          <button type="button" ref={editButton} onClick={() => setEditing(true)}>Edit</button>
        )}
        <StartSessionButton directionId={direction.id} label="Start session" showReason />
      </div>

      {editing ? (
        <DirectionEditForm direction={direction} onDone={closeForm} />
      ) : (
        direction.description && <p className="dir-description">{direction.description}</p>
      )}

      <div className="dir-progress">
        <progress
          value={progress.percent}
          max={100}
          aria-label={`${direction.name} progress`}
        />
        <strong>{progress.percent}%</strong>
        <span>
          {progress.completedLeafTopics} of {progress.leafTopics} topics completed
        </span>
      </div>
      <ul className="dir-counts" aria-label="Topics by status">
        {TOPIC_STATUSES.map((status) => (
          <li key={status}>
            {TOPIC_STATUS_LABELS[status]}: {progress.byStatus[status]}
          </li>
        ))}
      </ul>
    </div>
  )
}
