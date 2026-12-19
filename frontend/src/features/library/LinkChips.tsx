import type { DirectionRef, TopicRef } from './types.ts'
import './lib.css'

interface LinkChipsProps {
  directions: DirectionRef[]
  topics: TopicRef[]
}

/** The directions and topics a note or resource is linked to. */
export function LinkChips({ directions, topics }: LinkChipsProps) {
  if (directions.length === 0 && topics.length === 0) return null

  return (
    <ul className="lib-chips" aria-label="Linked directions and topics">
      {directions.map((direction) => (
        <li key={direction.id} className="lib-chip">
          Direction: {direction.name}
        </li>
      ))}
      {topics.map((topic) => (
        <li key={topic.id} className="lib-chip">
          Topic: {topic.name}
        </li>
      ))}
    </ul>
  )
}
