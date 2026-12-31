import { useEffect, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { totalPagesOf } from '../library/list-params.ts'
import { Pagination } from '../library/Pagination.tsx'
import { useDebouncedValue } from '../library/useDebouncedValue.ts'
import {
  type CreateDsaProblemRequest,
  DSA_DIFFICULTIES,
  DSA_STATUSES,
  type DsaDifficulty,
  type DsaProblemStatus,
  useCreateDsaProblemMutation,
  useGetDsaPatternsQuery,
  useGetDsaProblemsQuery,
} from './dsaApi.ts'
import { DIFFICULTY_LABELS, plural, STATUS_LABELS } from './labels.ts'
import { ProblemForm } from './ProblemForm.tsx'
import { ProblemRow } from './ProblemRow.tsx'
import { SEARCH_MAX, useProblemFilters } from './useProblemFilters.ts'
import '../library/lib.css'
import './dsa.css'

export const PROBLEMS_PAGE_SIZE = 20
const SEARCH_DEBOUNCE_MS = 300

/** The Problems tab: filters (kept in the URL), the list, and the "Add problem" form. */
export function ProblemsTab() {
  const { filters, page, setFilters, setPage } = useProblemFilters()
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  useRestoreFocus(adding, addButton)

  const { data: patterns, error: patternsError, refetch: refetchPatterns } = useGetDsaPatternsQuery()
  const [createProblem] = useCreateDsaProblemMutation()

  // The box follows the typing at once; the URL (and so the request) follows 300 ms after the last key.
  const [searchInput, setSearchInput] = useState(filters.search)
  const debouncedSearch = useDebouncedValue(searchInput.trim(), SEARCH_DEBOUNCE_MS)
  useEffect(() => {
    if (debouncedSearch !== filters.search) setFilters({ search: debouncedSearch })
    // Only a new debounced text writes to the URL; reacting to filters.search would fight the typing.
  }, [debouncedSearch]) // eslint-disable-line react-hooks/exhaustive-deps

  // currentData (not data): a list answered for other filters is never shown under the new ones.
  const { currentData: data, isFetching, error, refetch } = useGetDsaProblemsQuery({
    patternId: filters.patternId || undefined,
    status: filters.status || undefined,
    difficulty: filters.difficulty || undefined,
    search: filters.search || undefined,
    page,
    pageSize: PROBLEMS_PAGE_SIZE,
  })

  // A link to a page that no longer exists (problems were deleted) moves back to the last one.
  const lastPage = data ? totalPagesOf(data.total, data.pageSize) : 1
  useEffect(() => {
    if (data && page > lastPage) setPage(lastPage)
  }, [data, page, lastPage, setPage])

  const filtered = Boolean(filters.patternId || filters.status || filters.difficulty || filters.search)

  async function create(request: CreateDsaProblemRequest) {
    const result = await createProblem(request)
    if (result.error) return result.error
    setAdding(false)
    setNotice(`Added "${result.data.title}".`)
  }

  return (
    <div className="dsa-problems">
      <div className="lib-panel-header">
        <h3>Problems</h3>
        {!adding && (
          <button
            ref={addButton}
            type="button"
            onClick={() => {
              setNotice(null)
              setAdding(true)
            }}
          >
            Add problem
          </button>
        )}
      </div>

      {adding &&
        (patterns ? (
          <ProblemForm
            label="Add problem"
            patterns={patterns}
            initialPatternId={filters.patternId || undefined}
            onCreate={create}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <p role="status">Loading patterns…</p>
        ))}
      {patternsError && !patterns && <ApiErrorMessage error={patternsError} onRetry={() => void refetchPatterns()} />}
      {notice && (
        <p role="status" className="lib-note">
          {notice}
        </p>
      )}

      <div className="lib-toolbar" role="search" aria-label="Filter problems">
        <label className="lib-field">
          Pattern
          <select value={filters.patternId} onChange={(event) => setFilters({ patternId: event.target.value })}>
            <option value="">All patterns</option>
            {(patterns ?? []).map((pattern) => (
              <option key={pattern.id} value={pattern.id}>
                {pattern.name}
              </option>
            ))}
            {/* A pattern id from the URL that is not in the list (yet) must not make the select lie. */}
            {filters.patternId && !patterns?.some((pattern) => pattern.id === filters.patternId) && (
              <option value={filters.patternId}>Selected pattern</option>
            )}
          </select>
        </label>
        <label className="lib-field">
          Status
          <select
            value={filters.status}
            onChange={(event) => setFilters({ status: event.target.value as '' | DsaProblemStatus })}
          >
            <option value="">All statuses</option>
            {DSA_STATUSES.map((value) => (
              <option key={value} value={value}>
                {STATUS_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="lib-field">
          Difficulty
          <select
            value={filters.difficulty}
            onChange={(event) => setFilters({ difficulty: event.target.value as '' | DsaDifficulty })}
          >
            <option value="">All difficulties</option>
            {DSA_DIFFICULTIES.map((value) => (
              <option key={value} value={value}>
                {DIFFICULTY_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        <label className="lib-field lib-field-wide">
          Search
          <input
            type="search"
            value={searchInput}
            maxLength={SEARCH_MAX}
            placeholder="Title or platform"
            onChange={(event) => setSearchInput(event.target.value)}
          />
        </label>
      </div>

      {error && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}

      {/* A polite live region, so a screen reader hears the new total when a filter changes. */}
      <p role="status" className="dsa-total">
        {data
          ? data.total === 0
            ? ''
            : plural(data.total, 'problem')
          : isFetching
            ? 'Loading problems…'
            : ''}
      </p>

      {data && (
        <div aria-busy={isFetching}>
          {data.total === 0 && (
            <p className="lib-empty">{filtered ? 'No problems match these filters.' : 'No problems yet. Add the first one.'}</p>
          )}
          {data.items.length > 0 && (
            <ul className="dsa-problem-list">
              {data.items.map((problem) => (
                <ProblemRow key={problem.id} problem={problem} />
              ))}
            </ul>
          )}
          {data.total > 0 && (
            <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} />
          )}
        </div>
      )}
    </div>
  )
}
