import { type FormEvent, useState } from 'react'
import type { Topic } from './directionsApi.ts'
import type { TopicOption } from './topicTree.ts'
import './directions.css'

interface MoveTopicFormProps {
  topic: Topic
  /** Already without the topic itself and its descendants (see validNewParents). */
  options: TopicOption[]
  busy: boolean
  /** parentId null = top level. */
  onSubmit: (parentId: string | null) => void
  onCancel: () => void
}

export function MoveTopicForm({ topic, options, busy, onSubmit, onCancel }: MoveTopicFormProps) {
  // An orphan's stored parent is not in the list, so it starts at "Top level".
  const [parentId, setParentId] = useState(
    options.some((option) => option.topic.id === topic.parentTopicId) ? (topic.parentTopicId ?? '') : '',
  )

  // Choosing the current parent would only push the topic to the end of its siblings;
  // reordering within a parent is what Up and Down are for.
  const unchanged = (parentId || null) === topic.parentTopicId

  function submit(event: FormEvent) {
    event.preventDefault()
    onSubmit(parentId || null)
  }

  return (
    <form className="dir-form" aria-label={`Move ${topic.name}`} onSubmit={submit}>
      <label>
        New parent
        <select value={parentId} autoFocus onChange={(e) => setParentId(e.target.value)}>
          <option value="">Top level</option>
          {options.map(({ topic: option, depth }) => (
            // Non-breaking spaces: plain spaces would collapse inside <option>.
            <option key={option.id} value={option.id}>
              {'  '.repeat(depth)}
              {option.name}
            </option>
          ))}
        </select>
      </label>
      <p className="topic-hint">
        {unchanged
          ? 'Pick a different parent to move this topic. Use Up and Down to reorder it.'
          : 'The topic is placed last among its new siblings.'}
      </p>
      <div className="dir-form-actions">
        <button type="submit" disabled={busy || unchanged}>Move</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}
