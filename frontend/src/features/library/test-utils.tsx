import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { Provider } from 'react-redux'
import { MemoryRouter } from 'react-router'
import { vi } from 'vitest'
import { makeStore } from '../../app/store.ts'
import { setSession } from '../auth/authSlice.ts'

// Helpers for component tests of notes, resources, tags and settings.

export const CSRF_TOKEN = 'csrf-test-token'

export const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export const emptyResponse = (status = 204) => new Response(null, { status })

export interface RecordedCall {
  key: string
  request: Request
  url: URL
}

type Handler = (request: Request, params: Record<string, string>) => Response | Promise<Response>

/** Finds the handler for "METHOD /path"; a route may contain `:name` segments (e.g. "GET /api/notes/:id"). */
function findHandler(routes: Record<string, Handler>, key: string) {
  if (routes[key]) return { handler: routes[key], params: {} }
  for (const [pattern, handler] of Object.entries(routes)) {
    const names: string[] = []
    const source = pattern.replace(/:(\w+)/g, (_match, name: string) => {
      names.push(name)
      return '([^/]+)'
    })
    const found = new RegExp(`^${source}$`).exec(key)
    if (found) return { handler, params: Object.fromEntries(names.map((name, index) => [name, found[index + 1]])) }
  }
  return null
}

/**
 * Routes a fake server by "METHOD /path" (query string ignored) and records every request.
 * Exact routes win over `:param` routes.
 */
export function fakeServer(routes: Record<string, Handler>) {
  const calls: RecordedCall[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const url = new URL(input.url)
      const key = `${input.method} ${url.pathname}`
      calls.push({ key, request: input, url })
      const found = findHandler(routes, key)
      if (!found) throw new Error(`Unexpected request: ${key}`)
      return found.handler(input, found.params)
    }),
  )
  return calls
}

/** Renders as a signed-in user (the CSRF token is in the store) inside a router. */
export function renderSignedIn(ui: ReactElement) {
  const store = makeStore()
  store.dispatch(setSession({ user: { id: 'u1', email: 'owner@example.com' }, csrfToken: CSRF_TOKEN }))
  return render(
    <Provider store={store}>
      <MemoryRouter>{ui}</MemoryRouter>
    </Provider>,
  )
}

export const DIRECTIONS = [
  { id: 'd1', slug: 'software-engineering', isFixed: true, name: 'Software Engineering', description: null, color: null, status: 'ACTIVE' },
  { id: 'd2', slug: 'ai-engineering', isFixed: true, name: 'AI Engineering', description: null, color: null, status: 'ACTIVE' },
]

const topic = (id: string, directionId: string, name: string, parentTopicId: string | null) => ({
  id,
  directionId,
  parentTopicId,
  name,
  description: null,
  difficulty: null,
  status: 'NOT_STARTED',
  sortOrder: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
})

export const TOPICS_D1 = [topic('t1', 'd1', 'Data structures', null), topic('t2', 'd1', 'Arrays', 't1')]

export const TAGS = [
  { id: 'tag1', name: 'Algorithms', color: '#336699', createdAt: '2026-01-01T00:00:00.000Z', noteCount: 2, resourceCount: 1 },
  { id: 'tag2', name: 'Career', color: null, createdAt: '2026-01-01T00:00:00.000Z', noteCount: 0, resourceCount: 0 },
]
