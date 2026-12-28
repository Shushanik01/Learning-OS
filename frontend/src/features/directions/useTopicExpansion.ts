import { useCallback, useEffect, useState } from 'react'
import type { Topic } from './directionsApi.ts'

/** Above this many topics every node starts collapsed, so a seeded roadmap shows only its groups. */
export const COLLAPSE_ABOVE = 30

/**
 * Nodes the user never touched follow `defaultExpanded`; the ones they did touch
 * are listed in `overrides`. Storing "default + exceptions" (instead of a set of
 * expanded ids) means a topic that appears later, or becomes a parent after a
 * move, needs no special handling.
 */
interface ExpansionState {
  defaultExpanded: boolean
  overrides: Record<string, boolean>
}

export interface TopicExpansion {
  isExpanded: (id: string) => boolean
  toggle: (id: string) => void
  /** Makes sure a topic's children are visible, e.g. after adding or moving one into it. */
  expand: (id: string) => void
  expandAll: () => void
  collapseAll: () => void
}

const storageKey = (directionId: string) => `learning-os:topic-expansion:${directionId}`

/** sessionStorage may be unavailable (privacy mode) or hold garbage: both just mean "no saved state". */
function readSaved(directionId: string, topics: readonly Topic[]): ExpansionState | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(directionId))
    if (raw === null) return null
    const data: unknown = JSON.parse(raw)
    if (typeof data !== 'object' || data === null) return null
    const { defaultExpanded, overrides } = data as Record<string, unknown>
    if (typeof defaultExpanded !== 'boolean') return null
    if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) return null

    // Topics deleted since the state was saved are dropped.
    const known = new Set(topics.map((topic) => topic.id))
    const kept: Record<string, boolean> = {}
    for (const [id, value] of Object.entries(overrides)) {
      if (known.has(id) && typeof value === 'boolean') kept[id] = value
    }
    return { defaultExpanded, overrides: kept }
  } catch {
    return null
  }
}

function writeSaved(directionId: string, state: ExpansionState) {
  try {
    window.sessionStorage.setItem(storageKey(directionId), JSON.stringify(state))
  } catch {
    // Storage full or blocked: the tree still works, it just forgets on reload.
  }
}

function initialState(directionId: string, topics: readonly Topic[]): ExpansionState {
  return readSaved(directionId, topics) ?? { defaultExpanded: topics.length <= COLLAPSE_ABOVE, overrides: {} }
}

/**
 * Owns which topics are expanded. It lives in the panel (not in each node) so it
 * survives refetches, can be changed for the whole tree, and can be remembered per
 * direction for the browser session. The state is created once, when the topics
 * first arrive: deciding again after each refetch would make the tree jump open
 * or shut when a topic is added around the threshold.
 */
export function useTopicExpansion(directionId: string, topics: readonly Topic[] | undefined): TopicExpansion {
  const [saved, setSaved] = useState<{ directionId: string; state: ExpansionState } | null>(null)

  let current = saved && saved.directionId === directionId ? saved.state : null
  if (!current && topics) {
    // Set during render on purpose: React re-renders at once, so no frame ever shows the wrong state.
    current = initialState(directionId, topics)
    setSaved({ directionId, state: current })
  }
  const state = current ?? { defaultExpanded: true, overrides: {} }

  useEffect(() => {
    if (saved) writeSaved(saved.directionId, saved.state)
  }, [saved])

  const update = useCallback(
    (change: (previous: ExpansionState) => ExpansionState) =>
      setSaved((previous) =>
        previous && previous.directionId === directionId
          ? { directionId, state: change(previous.state) }
          : previous,
      ),
    [directionId],
  )

  const isExpanded = (id: string) => state.overrides[id] ?? state.defaultExpanded
  const setOne = (id: string, value: boolean) =>
    update((previous) => ({ ...previous, overrides: { ...previous.overrides, [id]: value } }))

  return {
    isExpanded,
    toggle: (id) =>
      update((previous) => ({
        ...previous,
        overrides: { ...previous.overrides, [id]: !(previous.overrides[id] ?? previous.defaultExpanded) },
      })),
    expand: (id) => setOne(id, true),
    // Clearing the exceptions makes "all" mean all, including nodes the user toggled before.
    expandAll: () => update(() => ({ defaultExpanded: true, overrides: {} })),
    collapseAll: () => update(() => ({ defaultExpanded: false, overrides: {} })),
  }
}
