import type { Topic } from '../directions/directionsApi.ts'

export interface TopicRow {
  topic: Topic
  depth: number
}

/**
 * The API returns topics flat; this puts children right after their parent
 * (keeping the server's order among siblings) and records the nesting depth
 * so a picker can indent them.
 */
export function flattenTopics(topics: readonly Topic[]): TopicRow[] {
  const known = new Set(topics.map((topic) => topic.id))
  const childrenOf = new Map<string | null, Topic[]>()
  for (const topic of topics) {
    // A topic whose parent is missing from the list is shown as a root rather than lost.
    const parent = topic.parentTopicId !== null && known.has(topic.parentTopicId) ? topic.parentTopicId : null
    childrenOf.set(parent, [...(childrenOf.get(parent) ?? []), topic])
  }

  const rows: TopicRow[] = []
  const visited = new Set<string>()
  const walk = (parent: string | null, depth: number) => {
    for (const topic of childrenOf.get(parent) ?? []) {
      // The server forbids cycles; the guard just keeps a bad response from looping forever.
      if (visited.has(topic.id)) continue
      visited.add(topic.id)
      rows.push({ topic, depth })
      walk(topic.id, depth + 1)
    }
  }
  walk(null, 0)
  return rows
}
