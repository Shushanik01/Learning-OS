import { useGetDirectionsQuery, useGetDirectionTopicsQuery } from '../directions/directionsApi.ts'
import { flattenTopics } from '../library/topic-tree.ts'
import '../library/lib.css'

interface DirectionTopicFieldsProps {
  directionId: string
  /** '' means no topic. */
  topicId: string
  onChange: (next: { directionId: string; topicId: string }) => void
  autoFocus?: boolean
}

/** The direction select and the optional topic select of one session (nested topics are indented). */
export function DirectionTopicFields({ directionId, topicId, onChange, autoFocus }: DirectionTopicFieldsProps) {
  const { data: directions = [] } = useGetDirectionsQuery()
  // Topics only exist inside one direction, so the list waits for a direction.
  // currentData (not data): while another direction's topics load, the previous direction's topics
  // must not be offered, or one could be picked for a direction it does not belong to.
  const { currentData: topics = [] } = useGetDirectionTopicsQuery(directionId, { skip: !directionId })

  return (
    <>
      <label className="lib-field">
        Direction
        <select
          required
          autoFocus={autoFocus}
          value={directionId}
          // A topic belongs to one direction, so it cannot survive a direction change.
          onChange={(event) => onChange({ directionId: event.target.value, topicId: '' })}
        >
          <option value="">Choose a direction</option>
          {directions.map((direction) => (
            <option key={direction.id} value={direction.id}>
              {direction.name}
            </option>
          ))}
        </select>
      </label>

      <label className="lib-field">
        Topic (optional)
        <select
          value={topicId}
          disabled={!directionId}
          onChange={(event) => onChange({ directionId, topicId: event.target.value })}
        >
          <option value="">{directionId ? 'No topic' : 'Choose a direction first'}</option>
          {flattenTopics(topics).map(({ topic, depth }) => (
            <option key={topic.id} value={topic.id}>
              {'\u00a0\u00a0'.repeat(depth)}
              {topic.name}
            </option>
          ))}
        </select>
      </label>
    </>
  )
}
