import { useId } from 'react'
import { useStore } from 'react-redux'
import type { RootState } from '../../app/store.ts'
import { directionsApi, useGetDirectionsQuery, useGetDirectionTopicsQuery } from '../directions/directionsApi.ts'
import type { Direction } from '../directions/directionsApi.ts'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { flattenTopics } from './topic-tree.ts'
import './lib.css'

export interface LinkValue {
  directionIds: string[]
  topicIds: string[]
}

interface LinkPickerProps {
  value: LinkValue
  onChange: (value: LinkValue) => void
}

function toggled(ids: string[], id: string): string[] {
  return ids.includes(id) ? ids.filter((current) => current !== id) : [...ids, id]
}

interface TopicGroupProps {
  direction: Direction
  selected: string[]
  onToggle: (topicId: string) => void
}

/** The topics of one chosen direction, indented by their place in the hierarchy. */
function TopicGroup({ direction, selected, onToggle }: TopicGroupProps) {
  const { data: topics, isLoading, error } = useGetDirectionTopicsQuery(direction.id)
  const rows = flattenTopics(topics ?? [])

  return (
    <fieldset className="lib-fieldset lib-topics">
      <legend>Topics in {direction.name}</legend>
      {isLoading && <p className="lib-note">Loading topics…</p>}
      {error && <ApiErrorMessage error={error} />}
      {topics && rows.length === 0 && <p className="lib-note">This direction has no topics yet.</p>}
      <ul className="lib-options">
        {rows.map(({ topic, depth }) => (
          <li key={topic.id} style={{ paddingInlineStart: `${depth * 1.25}rem` }}>
            <label className="lib-option">
              <input type="checkbox" checked={selected.includes(topic.id)} onChange={() => onToggle(topic.id)} />
              {topic.name}
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}

/** Chooses directions, and then topics of the chosen directions. */
export function LinkPicker({ value, onChange }: LinkPickerProps) {
  const hintId = useId()
  const store = useStore<RootState>()
  const { data: directions = [], isLoading, error } = useGetDirectionsQuery()

  function toggleDirection(direction: Direction) {
    if (!value.directionIds.includes(direction.id)) {
      onChange({ ...value, directionIds: [...value.directionIds, direction.id] })
      return
    }
    // Topics of an unlinked direction must go too: the server would otherwise link the direction again.
    const cached = directionsApi.endpoints.getDirectionTopics.select(direction.id)(store.getState()).data ?? []
    const dropped = new Set(cached.map((topic) => topic.id))
    onChange({
      directionIds: value.directionIds.filter((id) => id !== direction.id),
      topicIds: value.topicIds.filter((id) => !dropped.has(id)),
    })
  }

  const chosen = directions.filter((direction) => value.directionIds.includes(direction.id))

  return (
    <div className="lib-picker">
      <fieldset className="lib-fieldset" aria-describedby={hintId}>
        <legend>Directions</legend>
        {isLoading && <p className="lib-note">Loading directions…</p>}
        {error && <ApiErrorMessage error={error} />}
        <ul className="lib-options">
          {directions.map((direction) => (
            <li key={direction.id}>
              <label className="lib-option">
                <input
                  type="checkbox"
                  checked={value.directionIds.includes(direction.id)}
                  onChange={() => toggleDirection(direction)}
                />
                {direction.name}
              </label>
            </li>
          ))}
        </ul>
      </fieldset>
      <p id={hintId} className="lib-note">
        Topics are listed for the directions you choose. Choosing a topic also links its direction, so a
        topic always belongs to a linked direction.
      </p>
      {chosen.map((direction) => (
        <TopicGroup
          key={direction.id}
          direction={direction}
          selected={value.topicIds}
          onToggle={(topicId) => onChange({ ...value, topicIds: toggled(value.topicIds, topicId) })}
        />
      ))}
    </div>
  )
}
