import {
  type BaseQueryFn,
  type FetchArgs,
  fetchBaseQuery,
  type FetchBaseQueryArgs,
} from '@reduxjs/toolkit/query'
import { type ApiError, normalizeApiError } from './api-error.ts'

// A repeated write could create the record twice, so only reads are retried.
const SAFE_METHODS = new Set(['GET', 'HEAD'])

const MAX_RETRIES = 2
const DEFAULT_TIMEOUT_MS = 15_000

function methodOf(args: string | FetchArgs): string {
  return (typeof args === 'string' ? 'GET' : (args.method ?? 'GET')).toUpperCase()
}

/** 300 ms, then 900 ms, so a brief outage or a cold start can pass. */
const defaultDelay = (attempt: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, 300 * 3 ** (attempt - 1)))

interface CreateBaseQueryOptions extends FetchBaseQueryArgs {
  delay?: (attempt: number) => Promise<void>
}

export function createBaseQuery({
  delay = defaultDelay,
  ...fetchOptions
}: CreateBaseQueryOptions): BaseQueryFn<string | FetchArgs, unknown, ApiError> {
  const rawBaseQuery = fetchBaseQuery({ timeout: DEFAULT_TIMEOUT_MS, ...fetchOptions })

  return async (args, api, extraOptions) => {
    for (let attempt = 0; ; attempt += 1) {
      const result = await rawBaseQuery(args, api, extraOptions)
      if (!result.error) return { data: result.data, meta: result.meta }

      const error = normalizeApiError(
        result.error,
        result.meta?.response?.headers.get('X-Request-Id') ?? undefined,
      )
      const canRetry =
        error.retryable &&
        SAFE_METHODS.has(methodOf(args)) &&
        attempt < MAX_RETRIES &&
        !api.signal.aborted
      if (!canRetry) return { error, meta: result.meta }

      await delay(attempt + 1)
    }
  }
}
