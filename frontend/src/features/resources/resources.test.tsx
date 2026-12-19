import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CSRF_TOKEN,
  DIRECTIONS,
  TAGS,
  TOPICS_D1,
  emptyResponse,
  fakeServer,
  json,
  renderSignedIn,
} from '../library/test-utils.tsx'
import { ResourcesPage } from './ResourcesPage.tsx'
import { ResourcesPanel } from './ResourcesPanel.tsx'

const resource = {
  id: 'r1',
  title: 'MDN guide',
  url: 'https://developer.mozilla.org/docs',
  resourceType: 'DOCUMENT',
  description: 'Reference\nfor the web',
  createdAt: '2026-03-01T10:00:00.000Z',
  updatedAt: '2026-03-02T10:00:00.000Z',
  directions: [{ id: 'd1', name: 'Software Engineering', slug: 'software-engineering', color: null }],
  topics: [],
  tags: [{ id: 'tag1', name: 'Algorithms', color: null }],
  fileCount: 0,
}

const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 10 })

const baseRoutes = (overrides: Record<string, (request: Request) => Response> = {}) => ({
  'GET /api/resources': () => json(200, page([resource])),
  'GET /api/tags': () => json(200, TAGS),
  'GET /api/learning-directions': () => json(200, DIRECTIONS),
  'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
  ...overrides,
})

afterEach(() => vi.unstubAllGlobals())

describe('ResourcesPanel', () => {
  it('lists the resources of the direction with the directionId filter', async () => {
    const calls = fakeServer(baseRoutes())
    renderSignedIn(<ResourcesPanel directionId="d1" />)

    const item = within(await screen.findByRole('article'))
    expect(item.getByRole('heading', { name: 'MDN guide' })).toBeInTheDocument()
    expect(item.getByText('Document')).toBeInTheDocument()
    expect(item.getByText(/Reference/)).toBeInTheDocument()
    expect(item.getByText('Algorithms')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All resources' })).toHaveAttribute('href', '/resources')
    const list = calls.find((call) => call.key === 'GET /api/resources')
    expect(list?.url.searchParams.get('directionId')).toBe('d1')
  })

  it('renders a safe URL as a link that opens in a new tab without opener access', async () => {
    fakeServer(baseRoutes())
    renderSignedIn(<ResourcesPanel directionId="d1" />)

    const link = await screen.findByRole('link', { name: 'https://developer.mozilla.org/docs' })
    expect(link).toHaveAttribute('href', 'https://developer.mozilla.org/docs')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('does not render an unsafe stored URL as a link', async () => {
    fakeServer(
      baseRoutes({
        'GET /api/resources': () => json(200, page([{ ...resource, url: 'javascript:alert(1)' }])),
      }),
    )
    renderSignedIn(<ResourcesPanel directionId="d1" />)

    const item = within(await screen.findByRole('article'))
    expect(item.getByText('javascript:alert(1)')).toBeInTheDocument()
    expect(item.queryByRole('link')).not.toBeInTheDocument()
  })

  it('sends the search text after the debounce and the type filter', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)
    await screen.findByRole('article')

    await user.selectOptions(screen.getByLabelText('Resource type'), 'VIDEO')
    await user.type(screen.getByRole('searchbox', { name: 'Search resources' }), 'css')

    await waitFor(() => {
      const last = calls.filter((call) => call.key === 'GET /api/resources').at(-1)!
      expect(last.url.searchParams.get('search')).toBe('css')
      expect(last.url.searchParams.get('resourceType')).toBe('VIDEO')
    })
  })

  it('creates a resource with the URL, the direction and the CSRF header', async () => {
    const calls = fakeServer(baseRoutes({ 'POST /api/resources': () => json(201, resource) }))
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)
    await screen.findByRole('article')

    await user.click(screen.getByRole('button', { name: 'New resource' }))
    const form = screen.getByRole('form', { name: 'New resource' })
    await user.type(within(form).getByLabelText('Title'), 'Vite docs')
    await user.type(within(form).getByLabelText('URL'), ' https://vite.dev ')
    await user.selectOptions(within(form).getByLabelText('Resource type'), 'WEBSITE')
    await user.click(await within(form).findByRole('checkbox', { name: 'Algorithms' }))
    await user.click(within(form).getByRole('button', { name: 'Create resource' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/resources')).toBe(true))
    const post = calls.find((call) => call.key === 'POST /api/resources')!
    expect(post.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    expect(await post.request.clone().json()).toEqual({
      title: 'Vite docs',
      url: 'https://vite.dev',
      resourceType: 'WEBSITE',
      description: '',
      directionIds: ['d1'],
      topicIds: [],
      tagIds: ['tag1'],
    })
  })

  it('refuses an unsafe URL before sending anything', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'New resource' }))
    const form = screen.getByRole('form', { name: 'New resource' })

    await user.type(within(form).getByLabelText('Title'), 'Bad link')
    await user.type(within(form).getByLabelText('URL'), 'javascript:alert(1)')
    await user.click(within(form).getByRole('button', { name: 'Create resource' }))

    expect(await within(form).findByText(/starts with http:\/\/ or https:\/\//)).toBeInTheDocument()
    expect(calls.some((call) => call.request.method === 'POST')).toBe(false)
  })

  it('requires a title', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'New resource' }))
    const form = screen.getByRole('form', { name: 'New resource' })

    await user.click(within(form).getByRole('button', { name: 'Create resource' }))

    expect(await within(form).findByText('Title is required.')).toBeInTheDocument()
    expect(calls.some((call) => call.request.method === 'POST')).toBe(false)
  })

  it('asks for confirmation before deleting, then sends DELETE', async () => {
    const calls = fakeServer(baseRoutes({ 'DELETE /api/resources/r1': () => emptyResponse() }))
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)

    await user.click(await screen.findByRole('button', { name: 'Delete MDN guide' }))
    expect(calls.some((call) => call.request.method === 'DELETE')).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'DELETE /api/resources/r1')).toBe(true))
  })

  it('explains a 409 when the resource still has files', async () => {
    fakeServer(
      baseRoutes({
        'DELETE /api/resources/r1': () => json(409, { statusCode: 409, code: 'CONFLICT', message: 'has files' }),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Delete MDN guide' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/still has files attached/)
  })
})

describe('ResourcesPage', () => {
  it('lists all resources without a direction filter', async () => {
    const calls = fakeServer(baseRoutes())
    renderSignedIn(<ResourcesPage />)

    expect(screen.getByRole('heading', { level: 2, name: 'Resources' })).toBeInTheDocument()
    await screen.findByRole('article')
    expect(calls.find((call) => call.key === 'GET /api/resources')?.url.searchParams.has('directionId')).toBe(false)
    expect(await screen.findByLabelText('Direction')).toBeInTheDocument()
  })
})
