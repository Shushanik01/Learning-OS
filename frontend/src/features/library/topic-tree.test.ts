import { describe, expect, it } from 'vitest'
import type { Topic } from '../directions/directionsApi.ts'
import { flattenTopics } from './topic-tree.ts'

const topic = (id: string, parentTopicId: string | null): Topic => ({
  id,
  directionId: 'd1',
  parentTopicId,
  name: id,
  description: null,
  difficulty: null,
  status: 'NOT_STARTED',
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

describe('flattenTopics', () => {
  it('puts children after their parent with their depth', () => {
    const rows = flattenTopics([topic('a', null), topic('b', null), topic('a1', 'a'), topic('a1x', 'a1')])

    expect(rows.map((row) => [row.topic.id, row.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
      ['a1x', 2],
      ['b', 0],
    ])
  })

  it('shows a topic with an unknown parent as a root', () => {
    expect(flattenTopics([topic('x', 'missing')]).map((row) => row.depth)).toEqual([0])
  })

  it('does not loop on a cycle', () => {
    expect(flattenTopics([topic('a', 'b'), topic('b', 'a')])).toEqual([])
  })
})
