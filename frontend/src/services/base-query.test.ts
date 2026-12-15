import { configureStore } from '@reduxjs/toolkit'
import { createApi } from '@reduxjs/toolkit/query'
import { describe, expect, it, vi } from 'vitest'
import { isApiError } from './api-error.ts'
import { createBaseQuery } from './base-query.ts'

type Reply = Response | Error

function scriptedFetch(...replies: Reply[]) {
  let calls = 0
  const fetchFn = vi.fn(async () => {
    const reply = replies[Math.min(calls, replies.length - 1)]
    calls += 1
    if (reply instanceof Error) throw reply
    return reply.clone()
  })
  return { fetchFn: fetchFn as unknown as typeof fetch, calls: () => calls }
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  })

function setup(fetchFn: typeof fetch) {
  const api = createApi({
    reducerPath: 'testApi',
    baseQuery: createBaseQuery({
      baseUrl: 'http://api.test/api',
      fetchFn,
      delay: async () => {},
    }),
    endpoints: (build) => ({
      list: build.query<{ items: string[] }, void>({ query: () => '/things' }),
      create: build.mutation<{ id: string }, { name: string }>({
        query: (body) => ({ url: '/things', method: 'POST', body }),
      }),
    }),
  })
  const store = configureStore({
    reducer: { [api.reducerPath]: api.reducer },
    middleware: (getDefault) => getDefault().concat(api.middleware),
  })
  return { api, store }
}

describe('createBaseQuery', () => {
  it('returns data on success', async () => {
    const { fetchFn } = scriptedFetch(json(200, { items: ['a'] }))
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(result.data).toEqual({ items: ['a'] })
    expect(result.error).toBeUndefined()
  })

  it('returns the backend error as an ApiError with the request id', async () => {
    const body = { statusCode: 404, code: 'NOT_FOUND', message: 'Record not found', requestId: 'r-1' }
    const { fetchFn, calls } = scriptedFetch(json(404, body, { 'x-request-id': 'r-1' }))
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(isApiError(result.error)).toBe(true)
    expect(result.error).toMatchObject({ kind: 'http', status: 404, code: 'NOT_FOUND', requestId: 'r-1' })
    expect(calls()).toBe(1)
  })

  it('retries a read after a network failure and then succeeds', async () => {
    const { fetchFn, calls } = scriptedFetch(
      new TypeError('Failed to fetch'),
      new TypeError('Failed to fetch'),
      json(200, { items: [] }),
    )
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(result.data).toEqual({ items: [] })
    expect(calls()).toBe(3)
  })

  it('gives up after two retries and reports a network error', async () => {
    const { fetchFn, calls } = scriptedFetch(new TypeError('Failed to fetch'))
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(result.error).toMatchObject({ kind: 'network', code: 'NETWORK_ERROR' })
    expect(calls()).toBe(3) // first try + 2 retries
  })

  it('retries a 503 page that is not JSON and keeps it generic', async () => {
    const html = new Response('<html>Service Unavailable</html>', {
      status: 503,
      headers: { 'content-type': 'text/html' },
    })
    const { fetchFn, calls } = scriptedFetch(html)
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(result.error).toMatchObject({ kind: 'http', status: 503, retryable: true })
    expect(JSON.stringify(result.error)).not.toContain('Unavailable')
    expect(calls()).toBe(3)
  })

  it('never repeats a write, even on a network failure', async () => {
    const { fetchFn, calls } = scriptedFetch(new TypeError('Failed to fetch'))
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.create.initiate({ name: 'x' }))

    expect(result.error).toMatchObject({ kind: 'network' })
    expect(calls()).toBe(1)
  })

  it('does not retry a 500', async () => {
    const body = { statusCode: 500, code: 'INTERNAL_ERROR', message: 'Internal server error', requestId: 'r-2' }
    const { fetchFn, calls } = scriptedFetch(json(500, body))
    const { api, store } = setup(fetchFn)

    const result = await store.dispatch(api.endpoints.list.initiate())

    expect(result.error).toMatchObject({ status: 500, retryable: false, requestId: 'r-2' })
    expect(calls()).toBe(1)
  })
})
