import { useState } from 'react'
import { defaultOrder, PAGE_SIZE } from './list-params.ts'
import type { ListParams, SortField, SortOrder } from './types.ts'
import { useDebouncedValue } from './useDebouncedValue.ts'

export const SEARCH_DEBOUNCE_MS = 300

export interface ListFilters {
  /** noteType or resourceType; '' means any. */
  type: string
  tagId: string
  topicId: string
  directionId: string
  sort: SortField
  order: SortOrder
}

const INITIAL_FILTERS: ListFilters = {
  type: '',
  tagId: '',
  topicId: '',
  directionId: '',
  sort: 'updatedAt',
  order: 'desc',
}

/** Search, filter, sort and page state shared by the notes and resources lists. */
export function useListFilters() {
  const [searchInput, setSearchInput] = useState('')
  const search = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS)
  const [filters, setFilters] = useState(INITIAL_FILTERS)

  // The page belongs to the search/filter combination it was chosen for. When the
  // combination changes the list falls back to page 1 in the same render, so there is
  // no wasted request for "old page, new filter".
  const signature = JSON.stringify([search, filters])
  const [pageState, setPageState] = useState({ page: 1, signature })
  // Leaving a combination forgets its page, so coming back to it later starts at page 1 again.
  // (Setting state while rendering is React's way to adjust state when an input changes.)
  if (pageState.signature !== signature) setPageState({ page: 1, signature })
  const page = pageState.signature === signature ? pageState.page : 1

  function changeFilter(patch: Partial<ListFilters>) {
    setFilters((current) => {
      const next = { ...current, ...patch }
      // A topic belongs to one direction, so it cannot survive a direction change.
      if (patch.directionId !== undefined && patch.directionId !== current.directionId) next.topicId = ''
      // Picking another sort field also picks that field's natural order.
      if (patch.sort !== undefined && patch.order === undefined) next.order = defaultOrder(patch.sort)
      return next
    })
  }

  return {
    searchInput,
    setSearchInput,
    search,
    filters,
    changeFilter,
    page,
    setPage: (next: number) => setPageState({ page: next, signature }),
  }
}

export type ListControls = ReturnType<typeof useListFilters>

/** The params shared by both lists; the caller adds noteType / resourceType. */
export function toListParams(controls: ListControls, fixedDirectionId?: string): ListParams {
  const { filters } = controls
  return {
    search: controls.search,
    directionId: fixedDirectionId ?? filters.directionId,
    topicId: filters.topicId,
    tagId: filters.tagId,
    sort: filters.sort,
    order: filters.order,
    page: controls.page,
    pageSize: PAGE_SIZE,
  }
}
