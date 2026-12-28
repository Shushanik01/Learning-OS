import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { useCreateTopicMutation, useGetDirectionTopicsQuery } from './directionsApi.ts'
import { TopicForm } from './TopicForm.tsx'
import { TopicNode } from './TopicNode.tsx'
import type { TopicFormValues } from './topicFormValues.ts'
import { buildTopicTree } from './topicTree.ts'
import { useTopicExpansion } from './useTopicExpansion.ts'
import './directions.css'

interface TopicsPanelProps {
  directionId: string
}

export function TopicsPanel({ directionId }: TopicsPanelProps) {
  const { data: topics, error, isLoading, isFetching, fulfilledTimeStamp, refetch } = useGetDirectionTopicsQuery(directionId)
  const [createTopic] = useCreateTopicMutation()
  const [adding, setAdding] = useState(false)
  const container = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  // Where keyboard focus should land once the refreshed list is on screen (see requestFocus).
  const pendingFocus = useRef<string | null>(null)

  // A deleted node, or one that moved to another parent, is unmounted and its focus is lost.
  // A node asks for a focus key (a data-focus-key value) BEFORE it sends the write, and the
  // panel applies it when the refetch triggered by that write has finished, because only then
  // is the tree up to date. Asking first also avoids missing a refetch that ends very quickly.
  // null cancels the request (the write failed, nothing moved).
  const requestFocus = (key: string | null) => {
    pendingFocus.current = key
  }
  useEffect(() => {
    const key = pendingFocus.current
    if (key === null || isFetching) return
    pendingFocus.current = null
    const find = (wanted: string) =>
      container.current?.querySelector<HTMLElement>(`[data-focus-key="${wanted}"]`) ?? null
    let target = find(key)
    // "<id>:up" is disabled when the topic reached the top; fall back to the topic's row.
    if (!target || (target as HTMLButtonElement).disabled) target = find(key.split(':')[0])
    target?.focus()
  // fulfilledTimeStamp changes on every finished fetch, also when the data came back unchanged.
  }, [topics, isFetching, fulfilledTimeStamp])

  // Rebuilt only when the server data changes.
  const roots = useMemo(() => buildTopicTree(topics ?? []), [topics])
  const expansion = useTopicExpansion(directionId, topics)
  // Expand/collapse only makes sense when some topic has subtopics (a parent implies a parent root).
  const hasParents = roots.some((node) => node.children.length > 0)

  async function addTopLevel(values: TopicFormValues) {
    const result = await createTopic({
      directionId,
      parentTopicId: null,
      name: values.name,
      description: values.description || null,
      difficulty: values.difficulty || null,
      status: values.status,
    })
    if (result.error) return result.error
    closeForm()
  }

  function closeForm() {
    setAdding(false)
    addButton.current?.focus()
  }

  if (isLoading) return <p role="status">Loading topics…</p>
  // A failed refresh keeps showing the topics we already have.
  if (error && !topics) return <ApiErrorMessage error={error} onRetry={() => void refetch()} />

  return (
    <div className="topic-panel" ref={container}>
      <div className="topic-panel-header">
        <button type="button" ref={addButton} data-focus-key="add" onClick={() => setAdding(true)}>
          Add topic
        </button>
        {hasParents && (
          <>
            <button type="button" onClick={expansion.expandAll}>Expand all</button>
            <button type="button" onClick={expansion.collapseAll}>Collapse all</button>
          </>
        )}
      </div>
      {adding && (
        <TopicForm
          label="Add topic"
          submitLabel="Create topic"
          onSubmit={addTopLevel}
          onCancel={closeForm}
        />
      )}
      {roots.length === 0 ? (
        <p className="topic-empty">No topics yet. Add the first topic to start tracking your progress.</p>
      ) : (
        <ul className="topic-tree">
          {roots.map((node, index) => (
            <TopicNode
              key={node.topic.id}
              node={node}
              roots={roots}
              expansion={expansion}
              parentId={null}
              index={index}
              siblingCount={roots.length}
              requestFocus={requestFocus}
              afterDeleteFocus={roots[index + 1]?.topic.id ?? roots[index - 1]?.topic.id ?? 'add'}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
