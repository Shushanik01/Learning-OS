import { useGetDirectionsQuery, useGetDirectionTopicsQuery } from '../directions/directionsApi.ts'
import { useGetTagsQuery } from '../tags/tagsApi.ts'
import { SORT_OPTIONS } from './list-params.ts'
import { flattenTopics } from './topic-tree.ts'
import type { SortField, SortOrder } from './types.ts'
import type { ListControls } from './useListFilters.ts'
import './lib.css'

interface ListToolbarProps {
  controls: ListControls
  /** "Search notes" */
  searchLabel: string
  /** "Note type" */
  typeLabel: string
  typeOptions: readonly { value: string; label: string }[]
  /** Set when the list is locked to one direction (a direction page). */
  fixedDirectionId?: string
  /** Shows a direction filter (the all-notes / all-resources pages). */
  showDirectionFilter?: boolean
}

/** Search box, filters and sorting shared by the notes and resources lists. */
export function ListToolbar({
  controls,
  searchLabel,
  typeLabel,
  typeOptions,
  fixedDirectionId,
  showDirectionFilter = false,
}: ListToolbarProps) {
  const { filters, changeFilter } = controls
  const topicDirectionId = fixedDirectionId ?? filters.directionId
  const { data: tags = [] } = useGetTagsQuery()
  const { data: directions = [] } = useGetDirectionsQuery(undefined, { skip: !showDirectionFilter })
  // Topics only make sense inside one direction, so the filter waits for it.
  const { data: topics = [] } = useGetDirectionTopicsQuery(topicDirectionId, { skip: !topicDirectionId })

  return (
    <div className="lib-toolbar" role="search">
      <label className="lib-field lib-field-wide">
        {searchLabel}
        <input type="search" maxLength={200} value={controls.searchInput} onChange={(e) => controls.setSearchInput(e.target.value)} />
      </label>

      {showDirectionFilter && (
        <label className="lib-field">
          Direction
          <select value={filters.directionId} onChange={(e) => changeFilter({ directionId: e.target.value })}>
            <option value="">All directions</option>
            {directions.map((direction) => (
              <option key={direction.id} value={direction.id}>
                {direction.name}
              </option>
            ))}
          </select>
        </label>
      )}

      <label className="lib-field">
        {typeLabel}
        <select value={filters.type} onChange={(e) => changeFilter({ type: e.target.value })}>
          <option value="">All types</option>
          {typeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="lib-field">
        Tag
        <select value={filters.tagId} onChange={(e) => changeFilter({ tagId: e.target.value })}>
          <option value="">All tags</option>
          {tags.map((tag) => (
            <option key={tag.id} value={tag.id}>
              {tag.name}
            </option>
          ))}
        </select>
      </label>

      <label className="lib-field">
        Topic
        <select
          value={filters.topicId}
          disabled={!topicDirectionId}
          onChange={(e) => changeFilter({ topicId: e.target.value })}
        >
          <option value="">{topicDirectionId ? 'All topics' : 'Choose a direction first'}</option>
          {flattenTopics(topics).map(({ topic, depth }) => (
            <option key={topic.id} value={topic.id}>
              {'\u00a0\u00a0'.repeat(depth)}
              {topic.name}
            </option>
          ))}
        </select>
      </label>

      <label className="lib-field">
        Sort by
        <select value={filters.sort} onChange={(e) => changeFilter({ sort: e.target.value as SortField })}>
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="lib-field">
        Order
        <select value={filters.order} onChange={(e) => changeFilter({ order: e.target.value as SortOrder })}>
          <option value="asc">Ascending</option>
          <option value="desc">Descending</option>
        </select>
      </label>
    </div>
  )
}
