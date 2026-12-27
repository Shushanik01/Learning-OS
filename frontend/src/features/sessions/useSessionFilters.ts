import { useSearchParams } from 'react-router'
import { type LearningSessionType, SESSION_TYPES } from './sessionsApi.ts'
import { type Period, PERIODS, parseLocal } from './time.ts'

export interface SessionFilters {
  period: Period
  /** `YYYY-MM-DD`, used when the period is "custom"; '' means not set. */
  from: string
  to: string
  directionId: string
  /** '' means any. */
  type: '' | LearningSessionType
}

export const DEFAULT_PERIOD: Period = 'week'

const validDate = (value: string | null) => (value !== null && parseLocal(value) ? value : '')

/**
 * The history filters live in the URL (`/sessions?period=month&directionId=...`), so a reload or
 * a shared link shows the same list. Values that are the default are left out of the URL, and
 * anything unreadable falls back to the default instead of breaking the page.
 */
export function useSessionFilters() {
  const [params, setParams] = useSearchParams()

  const periodParam = params.get('period')
  const typeParam = params.get('type')
  const pageParam = Number(params.get('page'))

  const filters: SessionFilters = {
    period: PERIODS.find((period) => period === periodParam) ?? DEFAULT_PERIOD,
    from: validDate(params.get('from')),
    to: validDate(params.get('to')),
    directionId: params.get('directionId') ?? '',
    type: SESSION_TYPES.find((type) => type === typeParam) ?? '',
  }
  const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1

  function update(change: (next: URLSearchParams) => void) {
    // replace: filter changes are not steps the Back button should walk through.
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        change(next)
        return next
      },
      { replace: true },
    )
  }

  function setFilters(patch: Partial<SessionFilters>) {
    update((next) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === '' || (key === 'period' && value === DEFAULT_PERIOD)) next.delete(key)
        else next.set(key, value)
      }
      // Another filter means another list, so it starts at its first page.
      next.delete('page')
    })
  }

  function setPage(target: number) {
    update((next) => {
      if (target <= 1) next.delete('page')
      else next.set('page', String(target))
    })
  }

  return { filters, page, setFilters, setPage }
}
