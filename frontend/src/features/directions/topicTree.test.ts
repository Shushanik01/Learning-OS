import { describe, expect, it } from 'vitest'
import type { Topic, TopicStatus } from './directionsApi.ts'
import { buildTopicTree, endPosition, validNewParents } from './topicTree.ts'

function topic(
  id: string,
  parentTopicId: string | null,
  overrides: Partial<Topic> = {},
): Topic {
  return {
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
    ...overrides,
  }
}

const withStatus = (id: string, parent: string | null, status: TopicStatus) =>
  topic(id, parent, { status })

describe('buildTopicTree', () => {
  it('nests children under their parent', () => {
    const tree = buildTopicTree([topic('a', null), topic('b', 'a'), topic('c', 'b')])

    expect(tree).toHaveLength(1)
    expect(tree[0].children[0].topic.id).toBe('b')
    expect(tree[0].children[0].children[0].topic.id).toBe('c')
  })

  it('orders siblings by sortOrder, then name, then id', () => {
    const tree = buildTopicTree([
      topic('4', null, { sortOrder: 1, name: 'Zeta' }),
      topic('3', null, { sortOrder: 1, name: 'Alpha' }),
      topic('2', null, { sortOrder: 0, name: 'Same' }),
      topic('1', null, { sortOrder: 0, name: 'Same' }),
      topic('0', null, { sortOrder: 2, name: 'Last' }),
    ])

    expect(tree.map((node) => node.topic.id)).toEqual(['1', '2', '3', '4', '0'])
  })

  it('orders children inside every level', () => {
    const tree = buildTopicTree([
      topic('p', null),
      topic('c2', 'p', { sortOrder: 1 }),
      topic('c1', 'p', { sortOrder: 0 }),
    ])

    expect(tree[0].children.map((node) => node.topic.id)).toEqual(['c1', 'c2'])
  })

  it('puts a topic with a missing parent at the top level', () => {
    const tree = buildTopicTree([topic('a', null), topic('lost', 'gone')])

    expect(tree.map((node) => node.topic.id)).toEqual(['a', 'lost'])
  })

  it('returns an empty tree for an empty list', () => {
    expect(buildTopicTree([])).toEqual([])
  })
})

describe('node progress', () => {
  it('counts a leaf as one topic', () => {
    const [leaf, open] = buildTopicTree([withStatus('a', null, 'COMPLETED'), withStatus('b', null, 'IN_PROGRESS')])

    expect(leaf.progress).toEqual({ completed: 1, total: 1 })
    expect(open.progress).toEqual({ completed: 0, total: 1 })
  })

  it('counts completed leaves only, ignoring the status of parents', () => {
    const [root] = buildTopicTree([
      withStatus('root', null, 'COMPLETED'),
      withStatus('mid', 'root', 'COMPLETED'),
      withStatus('leaf1', 'mid', 'COMPLETED'),
      withStatus('leaf2', 'mid', 'NOT_STARTED'),
      withStatus('leaf3', 'root', 'COMPLETED'),
    ])

    expect(root.progress).toEqual({ completed: 2, total: 3 })
    const mid = root.children.find((child) => child.topic.id === 'mid')!
    expect(mid.progress).toEqual({ completed: 1, total: 2 })
  })

  it('is computed for every node of a deep tree in one pass', () => {
    const tree = buildTopicTree([
      withStatus('a', null, 'NOT_STARTED'),
      withStatus('b', 'a', 'NOT_STARTED'),
      withStatus('c', 'b', 'NOT_STARTED'),
      withStatus('d', 'c', 'COMPLETED'),
      withStatus('e', 'c', 'COMPLETED'),
      withStatus('f', 'a', 'PAUSED'),
    ])
    const progressOf = (id: string) => {
      const find = (nodes: typeof tree): (typeof tree)[number] | undefined => {
        for (const node of nodes) {
          if (node.topic.id === id) return node
          const found = find(node.children)
          if (found) return found
        }
        return undefined
      }
      return find(tree)!.progress
    }

    expect(progressOf('a')).toEqual({ completed: 2, total: 3 })
    expect(progressOf('b')).toEqual({ completed: 2, total: 2 })
    expect(progressOf('c')).toEqual({ completed: 2, total: 2 })
    expect(progressOf('f')).toEqual({ completed: 0, total: 1 })
  })

  it('counts a topic with a missing parent as its own top-level leaf', () => {
    const tree = buildTopicTree([withStatus('lost', 'gone', 'COMPLETED')])

    expect(tree[0].progress).toEqual({ completed: 1, total: 1 })
  })
})

describe('validNewParents', () => {
  const roots = buildTopicTree([
    topic('a', null, { sortOrder: 0 }),
    topic('a1', 'a', { sortOrder: 0 }),
    topic('a1x', 'a1', { sortOrder: 0 }),
    topic('a2', 'a', { sortOrder: 1 }),
    topic('b', null, { sortOrder: 1 }),
  ])

  it('excludes the topic itself and all of its descendants', () => {
    const ids = validNewParents(roots, 'a1').map((option) => option.topic.id)

    expect(ids).toEqual(['a', 'a2', 'b'])
  })

  it('allows every other topic, in tree order with depths', () => {
    const options = validNewParents(roots, 'b')

    expect(options.map((option) => [option.topic.id, option.depth])).toEqual([
      ['a', 0],
      ['a1', 1],
      ['a1x', 2],
      ['a2', 1],
    ])
  })

  it('leaves nothing for a lone top-level topic', () => {
    expect(validNewParents(buildTopicTree([topic('only', null)]), 'only')).toEqual([])
  })
})

describe('endPosition', () => {
  const roots = buildTopicTree([
    topic('a', null, { sortOrder: 0 }),
    topic('a1', 'a', { sortOrder: 0 }),
    topic('a2', 'a', { sortOrder: 1 }),
    topic('b', null, { sortOrder: 1 }),
  ])

  it('is the number of siblings under the new parent', () => {
    expect(endPosition(roots, 'a', 'b')).toBe(2)
    expect(endPosition(roots, null, 'a1')).toBe(2)
  })

  it('does not count the moved topic when the parent stays the same', () => {
    expect(endPosition(roots, 'a', 'a1')).toBe(1)
  })

  it('is 0 under a parent without children', () => {
    expect(endPosition(roots, 'b', 'a1')).toBe(0)
  })
})
