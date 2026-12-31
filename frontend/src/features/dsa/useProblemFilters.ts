import { useSearchParams } from 'react-router'
import { DSA_DIFFICULTIES, DSA_STATUSES, type DsaDifficulty, type DsaProblemStatus } from './dsaApi.ts'

export interface ProblemFilters {
  /** '' means any. */
  patternId: string
  status: '' | DsaProblemStatus
  difficulty: '' | DsaDifficulty
  search: string
}

/** Longest search the server accepts. */
export const SEARCH_MAX = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The Problems tab's filters and page live in the URL (`/dsa?patternId=...&status=REVIEW&page=2`),
 * so a reload or a shared link shows the same list. Anything unreadable falls back to "no filter"
 * instead of breaking the page (the server would answer a bad value with a 400).
 */
export function useProblemFilters() {
  const [params, setParams] = useSearchParams()

  const patternParam = params.get('patternId') ?? ''
  const statusParam = params.get('status')
  const difficultyParam = params.get('difficulty')
  const pageParam = Number(params.get('page'))

  const filters: ProblemFilters = {
    patternId: UUID.test(patternParam) ? patternParam : '',
    status: DSA_STATUSES.find((status) => status === statusParam) ?? '',
    difficulty: DSA_DIFFICULTIES.find((difficulty) => difficulty === difficultyParam) ?? '',
    search: (params.get('search') ?? '').trim().slice(0, SEARCH_MAX),
  }
  const page = Number.isInteger(pageParam) && pageParam >= 1 ? pageParam : 1

  function update(change: (next: URLSearchParams) => void) {
    // replace: a filter change is not a step the Back button should walk through.
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        change(next)
        return next
      },
      { replace: true },
    )
  }

  function setFilters(patch: Partial<ProblemFilters>) {
    update((next) => {
      for (const [key, value] of Object.entries(patch)) {
        if (value === '') next.delete(key)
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
