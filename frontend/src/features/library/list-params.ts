import type { SortField, SortOrder } from './types.ts'

export const PAGE_SIZE = 10

export const SORT_OPTIONS: readonly { value: SortField; label: string }[] = [
  { value: 'updatedAt', label: 'Last updated' },
  { value: 'createdAt', label: 'Created' },
  { value: 'title', label: 'Title' },
]

/** The server's own default: newest first for dates, A to Z for titles. */
export function defaultOrder(sort: SortField): SortOrder {
  return sort === 'title' ? 'asc' : 'desc'
}

/**
 * Drops empty values so they never reach the URL: the server validates every
 * query key strictly, and `?tagId=` (empty) would be a 400, not "no filter".
 */
export function cleanParams(params: object) {
  const clean: Record<string, string | number> = {}
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === '') continue
    clean[key] = value as string | number
  }
  return clean
}

export function totalPagesOf(total: number, pageSize: number): number {
  return Math.max(1, Math.ceil(total / pageSize))
}

/**
 * Tags to invalidate after an update or delete. A 404 means the item vanished (deleted
 * elsewhere), so the lists refresh too and the ghost item disappears; other failures
 * (400, 409, network) changed nothing on the server, so nothing is refetched.
 */
export function tagsAfterWrite<T>(error: { status?: number } | undefined, tags: T[]): T[] {
  return !error || error.status === 404 ? tags : []
}
