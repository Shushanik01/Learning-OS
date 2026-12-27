import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { RouterProvider } from 'react-router/dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { authApi } from '../features/auth/authApi.ts'
import { navItems } from './navigation.ts'
import { createTestRouter } from './router.tsx'
import { makeStore } from './store.ts'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const slugs = navItems.flatMap((item) => (item.directionSlug ? [item.directionSlug] : []))

/** A different id per section, so a test can tell whose data is on screen. */
const idOf = (slug: string) => `00000000-0000-4000-8000-${String(slugs.indexOf(slug) + 1).padStart(12, '0')}`

const direction = (slug: string) => ({
  id: idOf(slug),
  slug,
  isFixed: true,
  name: slug,
  description: `About ${slug}`,
  color: null,
  status: 'ACTIVE',
  createdAt: '2026-12-18T00:00:00.000Z',
  updatedAt: '2026-12-18T00:00:00.000Z',
  progress: {
    totalTopics: 0,
    leafTopics: 0,
    completedLeafTopics: 0,
    percent: 0,
    byStatus: { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
  },
})

const emptyPage = { items: [], total: 0, page: 1, pageSize: 20 }

/**
 * Pages load their data as soon as they render. This fake server answers with
 * empty data, so no test reaches the real network, and records every path.
 */
let requestedPaths: string[] = []
beforeEach(() => {
  requestedPaths = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const path = new URL(input.url).pathname
      requestedPaths.push(path)
      const bySlug = /^\/api\/learning-directions\/by-slug\/([^/]+)$/.exec(path)
      if (bySlug) return json(200, direction(bySlug[1]))
      const topicsOf = /^\/api\/learning-directions\/([^/]+)\/topics$/.exec(path)
      if (topicsOf) {
        const slug = slugs.find((candidate) => idOf(candidate) === topicsOf[1]) ?? 'unknown'
        return json(200, [
          {
            id: `10000000-0000-4000-8000-${topicsOf[1].slice(-12)}`,
            directionId: topicsOf[1],
            parentTopicId: null,
            name: `${slug} topic`,
            description: null,
            difficulty: null,
            status: 'NOT_STARTED',
            sortOrder: 0,
            createdAt: '2026-12-18T00:00:00.000Z',
            updatedAt: '2026-12-18T00:00:00.000Z',
          },
        ])
      }
      if (path === '/api/learning-sessions/active') return json(200, { session: null, serverTime: new Date().toISOString() })
      if (path === '/api/learning-sessions') return json(200, { ...emptyPage, totalSeconds: 0 })
      if (path === '/api/learning-directions' || path === '/api/tags') return json(200, [])
      if (path === '/api/notes' || path === '/api/resources') return json(200, emptyPage)
      return json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Not found', requestId: 'r1' })
    }),
  )
})
afterEach(() => vi.unstubAllGlobals())

/** Renders the app as a signed-in user: the session is pre-loaded into the cache. */
async function renderAt(path: string) {
  const store = makeStore()
  await store.dispatch(
    authApi.util.upsertQueryData('getSession', undefined, {
      user: { id: 'u1', email: 'owner@example.com' },
      csrfToken: 'csrf',
    }),
  )
  return render(
    <Provider store={store}>
      <RouterProvider router={createTestRouter([path])} />
    </Provider>,
  )
}

describe('app routing', () => {
  it('shows the study timer above every page', async () => {
    await renderAt('/notes')

    expect(await screen.findByText('No session running')).toBeInTheDocument()
    expect(screen.getByRole('region', { name: 'Study timer' })).toBeInTheDocument()
  })

  it('lists the approved sidebar items in order', async () => {
    await renderAt('/')

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const labels = within(nav)
      .getAllByRole('link')
      .map((link) => link.textContent)

    expect(labels).toEqual(navItems.map((item) => item.label))
    expect(labels).toHaveLength(16)
    expect(labels[7]).toBe('Cyber Security')
  })

  it('renders the Dashboard on the index route', async () => {
    await renderAt('/')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Dashboard' }),
    ).toBeInTheDocument()
  })

  it('renders the matching section for a nested path', async () => {
    await renderAt('/cyber-security')

    expect(
      screen.getByRole('heading', { level: 2, name: 'Cyber Security' }),
    ).toBeInTheDocument()
  })

  it.each(navItems.filter((item) => item.directionSlug !== undefined))(
    'loads the fixed direction "$directionSlug" on $path',
    async (item) => {
      await renderAt(item.path)

      expect(screen.getByRole('heading', { level: 2, name: item.label })).toBeInTheDocument()
      await waitFor(() =>
        expect(requestedPaths).toContain(`/api/learning-directions/by-slug/${item.directionSlug}`),
      )
    },
  )

  it('shows only the new section direction after switching sections', async () => {
    const user = userEvent.setup()
    await renderAt('/software-engineering')
    expect(await screen.findByText('software-engineering topic')).toBeInTheDocument()
    expect(screen.getByText('About software-engineering')).toBeInTheDocument()

    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    await user.click(within(nav).getByRole('link', { name: 'Cyber Security' }))

    expect(await screen.findByText('cyber-security topic')).toBeInTheDocument()
    expect(screen.getByText('About cyber-security')).toBeInTheDocument()
    expect(screen.queryByText('software-engineering topic')).not.toBeInTheDocument()
    expect(screen.queryByText('About software-engineering')).not.toBeInTheDocument()
    expect(requestedPaths).toContain(`/api/learning-directions/${idOf('cyber-security')}/topics`)
  })

  it('maps exactly the eight learning sections to directions', () => {
    expect(navItems.filter((item) => item.directionSlug !== undefined).map((item) => item.path)).toEqual([
      '/software-engineering',
      '/ai-engineering',
      '/cloud-devops',
      '/system-design',
      '/cs-fundamentals',
      '/cyber-security',
      '/mathematics',
      '/computational-thinking',
    ])
  })

  it.each([
    ['/notes', 'Notes'],
    ['/resources', 'Resources'],
    ['/sessions', 'Sessions'],
    ['/settings', 'Settings'],
  ])('renders %s outside the sidebar list', async (path, heading) => {
    await renderAt(path)

    expect(await screen.findByRole('heading', { level: 2, name: heading })).toBeInTheDocument()
  })
})
