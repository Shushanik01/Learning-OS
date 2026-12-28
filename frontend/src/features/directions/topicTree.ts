import type { Topic } from './directionsApi.ts'

export interface TopicProgress {
  completed: number
  total: number
}

export interface TopicTreeNode {
  topic: Topic
  children: TopicTreeNode[]
  /** Completed / total leaves of this node's subtree (a leaf counts itself). Filled by buildTopicTree. */
  progress: TopicProgress
}

export interface TopicOption {
  topic: Topic
  /** 0 for a top-level topic; used to indent the option label. */
  depth: number
}

/** The order the server uses too, so siblings never jump around after a refresh. */
function compareTopics(a: Topic, b: Topic) {
  return a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)
}

/**
 * The API returns a flat list; the tree is rebuilt from parentTopicId.
 * A topic whose parent is not in the list is shown at the top level instead of
 * disappearing, so a data problem never hides someone's topics.
 */
export function buildTopicTree(topics: readonly Topic[]): TopicTreeNode[] {
  const nodes = new Map<string, TopicTreeNode>()
  for (const topic of topics) nodes.set(topic.id, { topic, children: [], progress: { completed: 0, total: 0 } })

  const roots: TopicTreeNode[] = []
  for (const node of nodes.values()) {
    const parent = node.topic.parentTopicId ? nodes.get(node.topic.parentTopicId) : undefined
    if (parent) parent.children.push(node)
    else roots.push(node)
  }

  // Sort once at the end: every sibling list is complete by now.
  const sortRecursively = (list: TopicTreeNode[]) => {
    list.sort((a, b) => compareTopics(a.topic, b.topic))
    for (const node of list) sortRecursively(node.children)
  }
  sortRecursively(roots)
  for (const root of roots) fillProgress(root)
  return roots
}

/**
 * Progress counts leaves only, like the direction progress: a parent's own
 * status is set by hand and is not derived from its children. It is computed
 * once here, bottom-up, so rendering a node never walks its subtree again.
 */
function fillProgress(node: TopicTreeNode): TopicProgress {
  if (node.children.length === 0) {
    node.progress = { completed: node.topic.status === 'COMPLETED' ? 1 : 0, total: 1 }
  } else {
    const sum = { completed: 0, total: 0 }
    for (const child of node.children) {
      const progress = fillProgress(child)
      sum.completed += progress.completed
      sum.total += progress.total
    }
    node.progress = sum
  }
  return node.progress
}

/**
 * Topics the given topic may be moved under, in tree order. The topic itself and
 * everything below it are left out: moving a topic into its own subtree would
 * create a cycle (the server answers 409 for it).
 */
export function validNewParents(roots: readonly TopicTreeNode[], topicId: string): TopicOption[] {
  const options: TopicOption[] = []
  const visit = (nodes: readonly TopicTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.topic.id === topicId) continue // skips the whole subtree
      options.push({ topic: node.topic, depth })
      visit(node.children, depth + 1)
    }
  }
  visit(roots, 0)
  return options
}

/**
 * Position that puts a topic last among the children of `parentId` (null = top
 * level). The moved topic is not counted: the server inserts it into the list
 * of siblings that excludes it.
 */
export function endPosition(
  roots: readonly TopicTreeNode[],
  parentId: string | null,
  movedTopicId: string,
): number {
  const find = (nodes: readonly TopicTreeNode[]): TopicTreeNode | undefined => {
    for (const node of nodes) {
      if (node.topic.id === parentId) return node
      const found = find(node.children)
      if (found) return found
    }
    return undefined
  }
  const siblings = parentId === null ? roots : (find(roots)?.children ?? [])
  return siblings.filter((node) => node.topic.id !== movedTopicId).length
}
