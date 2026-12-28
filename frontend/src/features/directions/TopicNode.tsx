import { type MouseEvent, useId, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import {
  TOPIC_STATUSES,
  type Topic,
  type TopicFields,
  type TopicStatus,
  useCreateTopicMutation,
  useDeleteTopicMutation,
  useMoveTopicMutation,
  useUpdateTopicMutation,
} from './directionsApi.ts'
import { StartSessionButton } from '../sessions/StartSessionButton.tsx'
import { DIFFICULTY_LABELS, TOPIC_STATUS_LABELS } from './labels.ts'
import { MoveTopicForm } from './MoveTopicForm.tsx'
import { TopicForm } from './TopicForm.tsx'
import type { TopicFormValues } from './topicFormValues.ts'
import { endPosition, type TopicTreeNode, validNewParents } from './topicTree.ts'
import type { TopicExpansion } from './useTopicExpansion.ts'
import './directions.css'

type Mode = 'view' | 'add' | 'edit' | 'move' | 'delete'

interface TopicNodeProps {
  node: TopicTreeNode
  /** The whole tree: "Move to…" needs every possible new parent. */
  roots: TopicTreeNode[]
  /** Which nodes are open is owned by the panel, so it survives refetches and "Expand all". */
  expansion: TopicExpansion
  /** Parent as the tree sees it (null for top level, also for orphans). */
  parentId: string | null
  index: number
  siblingCount: number
  /** Asks the panel to focus the element with this data-focus-key after the next refresh. */
  requestFocus: (key: string | null) => void
  /** Focus key for after this topic is deleted: next sibling, else previous, else parent, else "add". */
  afterDeleteFocus: string
}

export function TopicNode({
  node,
  roots,
  expansion,
  parentId,
  index,
  siblingCount,
  requestFocus,
  afterDeleteFocus,
}: TopicNodeProps) {
  const { topic, children } = node
  const [createTopic, creating] = useCreateTopicMutation()
  const [updateTopic, updating] = useUpdateTopicMutation()
  const [moveTopic, moving] = useMoveTopicMutation()
  const [deleteTopic, deleting] = useDeleteTopicMutation()

  const [mode, setMode] = useState<Mode>('view')
  // Errors of the status select, move up/down and delete. The add/edit forms keep their own.
  const [actionError, setActionError] = useState<unknown>(null)
  // Status picked by the user, kept with the topic object it was picked on.
  const [chosen, setChosen] = useState<{ status: TopicStatus; basedOn: Topic } | null>(null)
  // Keyboard users must not lose their place when a form closes.
  const opener = useRef<HTMLElement | null>(null)
  const childrenId = useId()

  // The pick hides the old value while the PATCH and the refetch are under way. As soon as
  // the list delivers a new topic object it is dropped, so it can never mask a later server value.
  const shownStatus = chosen && (updating.isLoading || chosen.basedOn === topic) ? chosen.status : topic.status

  const busy = creating.isLoading || updating.isLoading || moving.isLoading || deleting.isLoading
  const hasChildren = children.length > 0
  const { progress } = node
  const expanded = expansion.isExpanded(topic.id)

  function open(next: Mode, event: MouseEvent<HTMLButtonElement>) {
    opener.current = event.currentTarget
    setActionError(null)
    setMode(next)
  }

  function close(restoreFocus = true) {
    setMode('view')
    setActionError(null)
    if (restoreFocus) opener.current?.focus()
  }

  async function changeStatus(status: TopicStatus) {
    setActionError(null)
    setChosen({ status, basedOn: topic })
    const result = await updateTopic({ id: topic.id, directionId: topic.directionId, status })
    if (result.error) {
      setActionError(result.error)
      setChosen(null)
    }
  }

  /** `focusKey`: what to focus once the moved topic is shown in its new place. */
  async function moveTo(newParentId: string | null, position: number, focusKey: string) {
    setActionError(null)
    requestFocus(focusKey)
    const result = await moveTopic({
      id: topic.id,
      directionId: topic.directionId,
      parentTopicId: newParentId,
      position,
    })
    if (result.error) {
      requestFocus(null)
      setActionError(result.error)
      return false
    }
    return true
  }

  async function addSubtopic(values: TopicFormValues) {
    const result = await createTopic({
      directionId: topic.directionId,
      parentTopicId: topic.id,
      name: values.name,
      description: values.description || null,
      difficulty: values.difficulty || null,
      status: values.status,
    })
    if (result.error) return result.error
    expansion.expand(topic.id) // otherwise the new subtopic would be hidden
    close()
  }

  async function saveEdit(_values: TopicFormValues, changes: TopicFields) {
    if (Object.keys(changes).length > 0) {
      const result = await updateTopic({ id: topic.id, directionId: topic.directionId, ...changes })
      if (result.error) return result.error
    }
    close()
  }

  async function confirmDelete() {
    setActionError(null)
    requestFocus(afterDeleteFocus)
    const result = await deleteTopic({ id: topic.id, directionId: topic.directionId })
    if (result.error) {
      requestFocus(null)
      setActionError(result.error)
    }
  }

  return (
    <li className="topic-node">
      <div className="topic-row">
        {hasChildren ? (
          <button
            type="button"
            className="topic-toggle"
            aria-label={`Subtopics of ${topic.name}`}
            aria-expanded={expanded}
            data-focus-key={topic.id}
            aria-controls={expanded ? childrenId : undefined}
            onClick={() => expansion.toggle(topic.id)}
          >
            <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
          </button>
        ) : (
          <span className="topic-toggle-spacer" aria-hidden="true" />
        )}
        <span className="topic-name">{topic.name}</span>
        {hasChildren && (
          <span className="topic-progress">
            {/* The slash form is compact; screen readers get the words instead. */}
            <span aria-hidden="true">{progress.completed}/{progress.total}</span>
            <span className="dir-visually-hidden">
              {progress.completed} of {progress.total} {progress.total === 1 ? 'subtopic' : 'subtopics'} completed
            </span>
          </span>
        )}
        {topic.difficulty && <span className="topic-badge">{DIFFICULTY_LABELS[topic.difficulty]}</span>}
        <select
          className="topic-status"
          aria-label={`Status of ${topic.name}`}
          data-focus-key={hasChildren ? undefined : topic.id}
          value={shownStatus}
          disabled={busy}
          onChange={(e) => void changeStatus(e.target.value as TopicStatus)}
        >
          {TOPIC_STATUSES.map((status) => (
            <option key={status} value={status}>{TOPIC_STATUS_LABELS[status]}</option>
          ))}
        </select>
      </div>

      {topic.description && <p className="topic-description">{topic.description}</p>}

      <div className="topic-actions">
        <StartSessionButton
          directionId={topic.directionId}
          topicId={topic.id}
          label="Start"
          ariaLabel={`Start session on ${topic.name}`}
        />
        <button type="button" onClick={(e) => open('add', e)} aria-label={`Add subtopic to ${topic.name}`}>
          Add subtopic
        </button>
        <button type="button" onClick={(e) => open('edit', e)} aria-label={`Edit ${topic.name}`}>
          Edit
        </button>
        <button
          type="button"
          data-focus-key={`${topic.id}:up`}
          disabled={busy || index === 0}
          onClick={() => void moveTo(parentId, index - 1, `${topic.id}:up`)}
          aria-label={`Move ${topic.name} up`}
        >
          Up
        </button>
        <button
          type="button"
          data-focus-key={`${topic.id}:down`}
          disabled={busy || index === siblingCount - 1}
          onClick={() => void moveTo(parentId, index + 1, `${topic.id}:down`)}
          aria-label={`Move ${topic.name} down`}
        >
          Down
        </button>
        <button type="button" onClick={(e) => open('move', e)} aria-label={`Move to… ${topic.name}`}>
          Move to…
        </button>
        <button
          type="button"
          disabled={hasChildren}
          onClick={(e) => open('delete', e)}
          aria-label={`Delete ${topic.name}`}
        >
          Delete
        </button>
        {hasChildren && <span className="topic-hint">Delete or move its subtopics first.</span>}
      </div>

      {mode === 'add' && (
        <TopicForm
          label={`Add subtopic to ${topic.name}`}
          submitLabel="Add subtopic"
          onSubmit={addSubtopic}
          onCancel={() => close()}
        />
      )}
      {mode === 'edit' && (
        <TopicForm
          label={`Edit ${topic.name}`}
          submitLabel="Save"
          topic={topic}
          onSubmit={saveEdit}
          onCancel={() => close()}
        />
      )}
      {mode === 'move' && (
        <MoveTopicForm
          topic={topic}
          // The subtree is excluded: moving a topic under its own descendant would make a cycle.
          options={validNewParents(roots, topic.id)}
          busy={busy}
          onCancel={() => close()}
          onSubmit={(newParentId) => {
            // Open the new parent first: the focus step after the move needs the topic on screen.
            if (newParentId) expansion.expand(newParentId)
            void moveTo(newParentId, endPosition(roots, newParentId, topic.id), topic.id).then((ok) => {
              // The node may be re-created under its new parent, so the panel moves the focus.
              if (ok) close(false)
            })
          }}
        />
      )}
      {mode === 'delete' && (
        <div className="dir-confirm" role="group" aria-label={`Confirm deleting ${topic.name}`}>
          <p>Delete “{topic.name}”? This cannot be undone.</p>
          <div className="dir-form-actions">
            <button type="button" className="dir-danger" disabled={busy} onClick={() => void confirmDelete()}>
              Yes, delete
            </button>
            {/* Focus lands on the safe choice, not on the destructive one. */}
            <button type="button" autoFocus onClick={() => close()}>Cancel</button>
          </div>
        </div>
      )}
      {actionError !== null && <ApiErrorMessage error={actionError} />}

      {hasChildren && expanded && (
        <ul className="topic-children" id={childrenId}>
          {children.map((child, childIndex) => (
            <TopicNode
              key={child.topic.id}
              node={child}
              roots={roots}
              expansion={expansion}
              parentId={topic.id}
              index={childIndex}
              siblingCount={children.length}
              requestFocus={requestFocus}
              afterDeleteFocus={children[childIndex + 1]?.topic.id ?? children[childIndex - 1]?.topic.id ?? topic.id}
            />
          ))}
        </ul>
      )}
    </li>
  )
}
