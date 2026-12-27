import { useEffect, useMemo, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { useGetDirectionsQuery } from '../directions/directionsApi.ts'
import { focusAfterRemoval, useRestoreFocus } from '../library/focus.ts'
import { totalPagesOf } from '../library/list-params.ts'
import { Pagination } from '../library/Pagination.tsx'
import { LogSessionForm } from './LogSessionForm.tsx'
import { SessionRow } from './SessionRow.tsx'
import { type LearningSession, SESSION_TYPES, useGetSessionsQuery } from './sessionsApi.ts'
import {
  formatDayHeading,
  formatDuration,
  type InstantRange,
  localDayKey,
  PERIOD_LABELS,
  PERIODS,
  periodRange,
} from './time.ts'
import { type SessionFilters, useSessionFilters } from './useSessionFilters.ts'
import '../library/lib.css'
import './sessions.css'

const PAGE_SIZE = 20

const TYPE_LABELS = { TIMER: 'Timer', MANUAL: 'Manual' } as const

interface DayGroup {
  key: string
  sessions: LearningSession[]
}

/** The list is already newest first, so the sessions of one local day sit next to each other. */
function groupByDay(sessions: LearningSession[]): DayGroup[] {
  const groups: DayGroup[] = []
  for (const session of sessions) {
    const key = localDayKey(session.startedAt)
    const last = groups[groups.length - 1]
    if (last?.key === key) last.sessions.push(session)
    else groups.push({ key, sessions: [session] })
  }
  return groups
}

/** What to tell the user after logging: a session outside the current filters is not in the list below. */
function loggedNotice(session: LearningSession, range: InstantRange, filters: SessionFilters): string {
  const start = Date.parse(session.startedAt)
  if ((range.from && start < Date.parse(range.from)) || (range.to && start >= Date.parse(range.to))) {
    return 'Session logged. It is outside the selected period.'
  }
  if (
    (filters.directionId && session.direction.id !== filters.directionId) ||
    (filters.type && session.type !== filters.type)
  ) {
    return 'Session logged. It does not match the selected filters.'
  }
  return 'Session logged.'
}

/** History of finished sessions, with filters, totals and manual logging. Reached from the timer bar. */
export function SessionsPage() {
  const { filters, page, setFilters, setPage } = useSessionFilters()
  const [logging, setLogging] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const logButton = useRef<HTMLButtonElement>(null)
  useRestoreFocus(logging, logButton)

  const { data: directions = [] } = useGetDirectionsQuery()

  // "Now" is read once when the page opens, so the instants (and the request key) stay the same
  // while it is open. A page left open past midnight keeps its day until it is reloaded.
  const [openedAt] = useState(() => new Date())
  const { period, from, to } = filters
  const range = useMemo(() => periodRange(period, openedAt, from, to), [period, openedAt, from, to])
  const rangeProblem =
    period === 'custom' && range.from && range.to && range.from >= range.to
      ? 'The start date must not be after the end date.'
      : null

  // currentData (not data): a list answered for other filters is never shown under the new ones.
  const { currentData: data, isFetching, error, refetch } = useGetSessionsQuery(
    {
      ...range,
      directionId: filters.directionId,
      type: filters.type || undefined,
      page,
      pageSize: PAGE_SIZE,
    },
    // A reversed range would only come back as a 400.
    { skip: rangeProblem !== null },
  )

  // After deleting the last session of the last page, move back to the page that still exists.
  const lastPage = data ? totalPagesOf(data.total, data.pageSize) : 1
  useEffect(() => {
    if (data && data.page > lastPage && page !== lastPage) setPage(lastPage)
  }, [data, lastPage, page, setPage])

  const groups = useMemo(() => groupByDay(data?.items ?? []), [data])

  return (
    <section className="sess-page">
      <div className="lib-panel-header">
        <h2>Sessions</h2>
        {!logging && (
          <button ref={logButton} type="button" onClick={() => {
              setNotice(null)
              setLogging(true)
            }}>
            Log session
          </button>
        )}
      </div>

      {logging && (
        <LogSessionForm
          onDone={(session) => {
            setLogging(false)
            setNotice(loggedNotice(session, range, filters))
          }}
          onCancel={() => setLogging(false)}
        />
      )}

      <div className="lib-toolbar" role="search" aria-label="Filter sessions">
        <label className="lib-field">
          Period
          <select value={filters.period} onChange={(event) => setFilters({ period: event.target.value as typeof filters.period })}>
            {PERIODS.map((value) => (
              <option key={value} value={value}>
                {PERIOD_LABELS[value]}
              </option>
            ))}
          </select>
        </label>

        {filters.period === 'custom' && (
          <>
            <label className="lib-field">
              From
              <input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilters({ from: event.target.value })} />
            </label>
            <label className="lib-field">
              To
              <input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilters({ to: event.target.value })} />
            </label>
          </>
        )}

        <label className="lib-field">
          Direction
          <select value={filters.directionId} onChange={(event) => setFilters({ directionId: event.target.value })}>
            <option value="">All directions</option>
            {directions.map((direction) => (
              <option key={direction.id} value={direction.id}>
                {direction.name}
              </option>
            ))}
          </select>
        </label>

        <label className="lib-field">
          Type
          <select value={filters.type} onChange={(event) => setFilters({ type: event.target.value as typeof filters.type })}>
            <option value="">All types</option>
            {SESSION_TYPES.map((type) => (
              <option key={type} value={type}>
                {TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </label>
      </div>

      {filters.period === 'custom' && !filters.from && !filters.to && (
        <p className="lib-note">No dates chosen yet, so all sessions are listed.</p>
      )}
      {rangeProblem && (
        <p role="alert" className="form-error">
          {rangeProblem}
        </p>
      )}
      {error && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}

      {/* A polite live region, so a screen reader hears the new total when a filter changes. */}
      <p role="status" className="sess-summary">
        {data
          ? data.total === 0
            ? 'No sessions found.'
            : `Total: ${formatDuration(data.totalSeconds)} · ${data.total} ${data.total === 1 ? 'session' : 'sessions'}`
          : isFetching
            ? 'Loading sessions…'
            : ''}
      </p>
      {notice && (
        <p role="status" className="lib-note">
          {notice}
        </p>
      )}

      {data && (
        <div aria-busy={isFetching}>
          {data.items.length === 0 && data.total > 0 && <p className="lib-empty">No sessions on this page.</p>}
          {groups.map((group) => (
            <section key={group.key} aria-labelledby={`day-${group.key}`} className="sess-day">
              <h3 id={`day-${group.key}`}>{formatDayHeading(group.key)}</h3>
              <ul className="sess-list">
                {group.sessions.map((session) => (
                  <SessionRow
                    key={session.id}
                    session={session}
                    onRemoved={(element) => focusAfterRemoval(element, logButton.current)}
                    onMissing={() => setNotice('That session no longer exists, so it was removed from the list.')}
                  />
                ))}
              </ul>
            </section>
          ))}
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} />
        </div>
      )}
    </section>
  )
}
