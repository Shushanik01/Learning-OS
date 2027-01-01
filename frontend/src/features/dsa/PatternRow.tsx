import { useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { StartSessionButton } from '../sessions/StartSessionButton.tsx'
import {
  type DsaPattern,
  useDeleteDsaPatternMutation,
  useMoveDsaPatternMutation,
  useRenameDsaPatternMutation,
} from './dsaApi.ts'
import { PatternForm, type PatternFormValues } from './PatternForm.tsx'
import '../library/lib.css'
import './dsa.css'

export const PATTERN_HAS_PROBLEMS_HINT = 'Move or delete its problems first'

interface PatternRowProps {
  pattern: DsaPattern
  /** Id of the `dsa` direction: the Start button starts a session on it. */
  directionId: string
  index: number
  count: number
  /** Asks the tab to focus the element with this data-focus-key once the reordered list is shown. */
  requestFocus: (key: string | null) => void
  /** Called with this row's element after a successful delete, so the tab can move focus. */
  onRemoved: (element: HTMLElement | null) => void
}

export function PatternRow({ pattern, directionId, index, count, requestFocus, onRemoved }: PatternRowProps) {
  const [editing, setEditing] = useState(false)
  const [moveError, setMoveError] = useState<unknown>(null)
  const [renamePattern] = useRenameDsaPatternMutation()
  const [movePattern, moving] = useMoveDsaPatternMutation()
  const [deletePattern] = useDeleteDsaPatternMutation()
  const row = useRef<HTMLLIElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  useRestoreFocus(editing, editButton)

  const { problemCount, solvedCount, reviewCount } = pattern

  async function saveEdit(values: PatternFormValues) {
    // Only what changed is sent; a form closed without changes needs no request.
    const changes: { name?: string; description?: string | null } = {}
    if (values.name !== pattern.name) changes.name = values.name
    if (values.description !== (pattern.description ?? '')) changes.description = values.description || null
    if (Object.keys(changes).length > 0) {
      const result = await renamePattern({ topicId: pattern.topicId, ...changes })
      if (result.error) return result.error
    }
    setEditing(false)
  }

  async function move(direction: 'up' | 'down') {
    setMoveError(null)
    // Ask first: the row jumps to its new place when the list refreshes, and focus has to follow it.
    requestFocus(`${pattern.id}:${direction}`)
    const result = await movePattern({ topicId: pattern.topicId, position: direction === 'up' ? index - 1 : index + 1 })
    if (result.error) {
      requestFocus(null)
      setMoveError(result.error)
    }
  }

  return (
    <li ref={row} className="lib-card dsa-pattern">
      <h3>{pattern.name}</h3>
      {pattern.description && <p className="lib-card-text lib-pre">{pattern.description}</p>}

      <div className="dsa-pattern-progress">
        <progress
          value={solvedCount}
          max={Math.max(problemCount, 1)}
          aria-label={`Solved problems in ${pattern.name}`}
        />
        <span>
          {solvedCount} / {problemCount} solved
        </span>
        {reviewCount > 0 && <span>{reviewCount} to review</span>}
      </div>

      {editing ? (
        <PatternForm
          label={`Edit ${pattern.name}`}
          submitLabel="Save"
          pattern={pattern}
          onSubmit={saveEdit}
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="lib-card-actions">
          {/* The Patterns tab (and this link) unmounts when the Problems tab opens, so the
              link asks DsaTabs to put keyboard focus on the Problems tab instead of losing it. */}
          <Link
            className="dsa-link-button"
            to={`/dsa?patternId=${encodeURIComponent(pattern.id)}`}
            state={{ focusTab: 'problems' }}
            aria-label={`Problems of ${pattern.name}`}
          >
            Problems
          </Link>
          <StartSessionButton
            directionId={directionId}
            topicId={pattern.topicId}
            label="Start"
            ariaLabel={`Start session on ${pattern.name}`}
          />
          <button ref={editButton} type="button" aria-label={`Edit ${pattern.name}`} onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            data-focus-key={`${pattern.id}:up`}
            disabled={moving.isLoading || index === 0}
            aria-label={`Move ${pattern.name} up`}
            onClick={() => void move('up')}
          >
            Up
          </button>
          <button
            type="button"
            data-focus-key={`${pattern.id}:down`}
            disabled={moving.isLoading || index === count - 1}
            aria-label={`Move ${pattern.name} down`}
            onClick={() => void move('down')}
          >
            Down
          </button>
          <DeleteControl
            name={pattern.name}
            warning={`Delete the pattern "${pattern.name}"?`}
            blockedHint={problemCount > 0 ? PATTERN_HAS_PROBLEMS_HINT : undefined}
            conflictMessage="This pattern still has problems. Move them to another pattern or delete them first."
            notFoundMessage="This pattern was already deleted."
            onDelete={async () => {
              await deletePattern(pattern.topicId).unwrap()
              onRemoved(row.current)
            }}
          />
        </div>
      )}
      {moveError !== null && <ApiErrorMessage error={moveError} />}
    </li>
  )
}
