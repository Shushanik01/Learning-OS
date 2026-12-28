import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeStore } from '../../app/store.ts'
import { setSession } from '../auth/authSlice.ts'
import { DirectionPage } from './DirectionPage.tsx'
import { type Direction, directionsApi, type Topic } from './directionsApi.ts'

// The panels belong to other features; here only the tab wiring is under test.
vi.mock('../notes/NotesPanel.tsx', () => ({
  NotesPanel: ({ directionId }: { directionId: string }) => <p>Notes panel for {directionId}</p>,
}))
vi.mock('../resources/ResourcesPanel.tsx', () => ({
  ResourcesPanel: ({ directionId }: { directionId: string }) => <p>Resources panel for {directionId}</p>,
}))

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const conflict = (message: string) => json(409, { statusCode: 409, code: 'CONFLICT', message, requestId: 'r1' })

const direction: Direction = {
  id: 'd1',
  slug: 'software-engineering',
  isFixed: true,
  name: 'Software Engineering',
  description: 'Build things that last.',
  color: '#3366cc',
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  progress: {
    totalTopics: 4,
    leafTopics: 3,
    completedLeafTopics: 1,
    percent: 33,
    byStatus: { NOT_STARTED: 2, IN_PROGRESS: 1, COMPLETED: 1, PAUSED: 0 },
  },
}

function topic(id: string, name: string, parentTopicId: string | null, sortOrder: number, extra: Partial<Topic> = {}): Topic {
  return {
    id,
    directionId: 'd1',
    parentTopicId,
    name,
    description: null,
    difficulty: null,
    status: 'NOT_STARTED',
    sortOrder,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...extra,
  }
}

// Algorithms (Graphs, Sorting) and Networking.
const topics: Topic[] = [
  topic('t1', 'Algorithms', null, 0, { status: 'IN_PROGRESS' }),
  topic('t2', 'Graphs', 't1', 0, { status: 'COMPLETED', difficulty: 'ADVANCED' }),
  topic('t3', 'Sorting', 't1', 1),
  topic('t4', 'Networking', null, 1),
]

interface Call {
  key: string
  request: Request
}

type Handler = (request: Request) => Response | Promise<Response>

const byOrder = (a: Topic, b: Topic) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name) || a.id.localeCompare(b.id)

/** Progress as the server computes it, so the header changes when topics change. */
function progressOf(list: Topic[]): Direction['progress'] {
  const parentIds = new Set(list.map((item) => item.parentTopicId))
  const leaves = list.filter((item) => !parentIds.has(item.id))
  const completed = leaves.filter((item) => item.status === 'COMPLETED').length
  const byStatus = { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 }
  for (const item of list) byStatus[item.status] += 1
  return {
    totalTopics: list.length,
    leafTopics: leaves.length,
    completedLeafTopics: completed,
    percent: leaves.length === 0 ? 0 : Math.round((100 * completed) / leaves.length),
    byStatus,
  }
}

/**
 * An in-memory copy of the backend: writes change its state, so a refetch after a write
 * returns new data. That is what proves the cache tags refresh the right queries.
 */
function createBackend() {
  let list = topics.map((item) => ({ ...item }))
  let current = { ...direction }
  let created = 0
  const siblingsOf = (parentId: string | null, exceptId?: string) =>
    list.filter((item) => item.parentTopicId === parentId && item.id !== exceptId).sort(byOrder)
  const bodyOf = (request: Request) => request.clone().json() as Promise<Record<string, unknown>>

  const routes: Record<string, Handler> = {
    'GET /api/learning-directions/by-slug/software-engineering': () =>
      json(200, { ...current, progress: progressOf(list) }),
    'GET /api/learning-directions/d1/topics': () => json(200, list),
    // The Start buttons ask whether a session is already open.
    'GET /api/learning-sessions/active': () => json(200, { session: null, serverTime: new Date().toISOString() }),
    'PATCH /api/learning-directions/d1': async (request) => {
      current = { ...current, ...(await bodyOf(request)) }
      return json(200, current)
    },
    'POST /api/learning-directions/d1/topics': async (request) => {
      const body = await bodyOf(request)
      created += 1
      const parentTopicId = (body.parentTopicId as string | null) ?? null
      const next = {
        ...topic(`new-${created}`, String(body.name), parentTopicId, siblingsOf(parentTopicId).length),
        description: (body.description as string | null) ?? null,
        difficulty: (body.difficulty as Topic['difficulty']) ?? null,
        status: (body.status as Topic['status']) ?? 'NOT_STARTED',
      }
      list = [...list, next]
      return json(201, next)
    },
  }

  async function handle(request: Request, path: string): Promise<Response | undefined> {
    const fixed = routes[`${request.method} ${path}`]
    if (fixed) return fixed(request)
    const match = /^\/api\/topics\/([^/]+)(\/move)?$/.exec(path)
    const target = match && list.find((item) => item.id === match[1])
    if (!match || !target) return undefined

    if (request.method === 'PATCH') {
      Object.assign(target, await bodyOf(request))
      return json(200, target)
    }
    if (request.method === 'DELETE') {
      list = list.filter((item) => item.id !== target.id)
      return new Response(null, { status: 204 })
    }
    if (request.method === 'POST' && match[2]) {
      const { parentTopicId, position } = (await bodyOf(request)) as { parentTopicId: string | null; position: number }
      const oldParent = target.parentTopicId
      const newSiblings = siblingsOf(parentTopicId, target.id)
      newSiblings.splice(Math.min(position, newSiblings.length), 0, target)
      target.parentTopicId = parentTopicId
      newSiblings.forEach((item, index) => (item.sortOrder = index))
      if (oldParent !== parentTopicId) siblingsOf(oldParent).forEach((item, index) => (item.sortOrder = index))
      return json(200, target)
    }
    return undefined
  }
  return { handle }
}

/** Routes a fake server by "METHOD /path"; routes not listed in `overrides` go to the stateful backend. */
function fakeServer(overrides: Record<string, Handler> = {}) {
  const calls: Call[] = []
  const backend = createBackend()
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: Request) => {
      const path = new URL(input.url).pathname
      const key = `${input.method} ${path}`
      calls.push({ key, request: input })
      const response = overrides[key] ? await overrides[key](input) : await backend.handle(input, path)
      if (!response) throw new Error(`Unexpected request: ${key}`)
      return response
    }),
  )
  return {
    /** Requests of one kind, e.g. callsTo('POST /api/topics/t1/move'). */
    callsTo: (key: string) => calls.filter((call) => call.key === key),
    bodyOf: (key: string) => calls.find((call) => call.key === key)?.request.clone().json(),
  }
}

function renderPage() {
  const store = makeStore()
  store.dispatch(setSession({ user: { id: 'u1', email: 'owner@example.com' }, csrfToken: 'csrf-1' }))
  render(
    <Provider store={store}>
      <DirectionPage slug="software-engineering" title="Software Engineering" />
    </Provider>,
  )
  return store
}

/** The <li> of one topic, found by its visible name. */
const nodeOf = (name: string) => within(screen.getByText(name).closest('li')!)

// The expanded/collapsed state is remembered in sessionStorage, which jsdom shares between tests.
beforeEach(() => window.sessionStorage.clear())
afterEach(() => vi.unstubAllGlobals())

describe('direction header', () => {
  it('shows the heading at once, then the direction details and progress', async () => {
    fakeServer()
    renderPage()
    expect(screen.getByRole('heading', { level: 2, name: 'Software Engineering' })).toBeInTheDocument()

    expect(await screen.findByText('Build things that last.')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'Colour #3366cc' })).toBeInTheDocument()
    expect(screen.getByText('Active')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Software Engineering progress' })).toHaveValue(33)
    expect(screen.getByText('33%')).toBeInTheDocument()
    expect(screen.getByText('1 of 3 topics completed')).toBeInTheDocument()
    const counts = within(screen.getByRole('list', { name: 'Topics by status' }))
    expect(counts.getByText('Not started: 2')).toBeInTheDocument()
    expect(counts.getByText('In progress: 1')).toBeInTheDocument()
  })

  it('explains a missing direction and points to the migrations', async () => {
    fakeServer({
      'GET /api/learning-directions/by-slug/software-engineering': () =>
        json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Direction not found' }),
    })
    renderPage()

    expect(await screen.findByRole('alert')).toHaveTextContent(/migrations/)
    expect(screen.getByRole('heading', { level: 2, name: 'Software Engineering' })).toBeInTheDocument()
  })

  it('shows other load errors with the server reference', async () => {
    fakeServer({
      'GET /api/learning-directions/by-slug/software-engineering': () =>
        json(400, { statusCode: 400, code: 'BAD_REQUEST', message: 'Bad slug', requestId: 'req-9' }),
    })
    renderPage()

    expect(await screen.findByText('Bad slug')).toBeInTheDocument()
    expect(screen.getByText('Reference: req-9')).toBeInTheDocument()
  })

  it('edits only the changed fields; a fixed direction cannot be renamed', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const form = within(screen.getByRole('form', { name: 'Edit direction' }))
    expect(form.getByLabelText('Name')).toBeDisabled()

    await user.clear(form.getByLabelText('Description'))
    await user.type(form.getByLabelText('Description'), 'New text')
    await user.click(form.getByRole('button', { name: 'Clear colour' }))
    await user.selectOptions(form.getByLabelText('Status'), 'PAUSED')
    await user.click(form.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(server.callsTo('PATCH /api/learning-directions/d1')).toHaveLength(1))
    expect(await server.bodyOf('PATCH /api/learning-directions/d1')).toEqual({
      description: 'New text',
      color: null,
      status: 'PAUSED',
    })
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit direction' })).not.toBeInTheDocument())
  })

  it('rejects a colour that is not a HEX value before sending anything', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const colour = screen.getByLabelText('Colour (HEX)')
    await user.clear(colour)
    await user.type(colour, '#12')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('alert')).toHaveTextContent('HEX')
    expect(server.callsTo('PATCH /api/learning-directions/d1')).toHaveLength(0)
  })

  it('shows the server error next to the edit form', async () => {
    fakeServer({
      'PATCH /api/learning-directions/d1': () => conflict('Fixed directions cannot be renamed'),
    })
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'COMPLETED')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    const form = screen.getByRole('form', { name: 'Edit direction' })
    expect(await within(form).findByText('Fixed directions cannot be renamed')).toBeInTheDocument()
  })
})

describe('tabs', () => {
  it('switches panels and mounts only the active one', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Algorithms')

    const topicsTab = screen.getByRole('tab', { name: 'Topics' })
    expect(topicsTab).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveAccessibleName('Topics')
    expect(screen.getByRole('tabpanel')).toHaveAttribute('id', topicsTab.getAttribute('aria-controls'))

    await user.click(screen.getByRole('tab', { name: 'Notes' }))
    expect(screen.getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Notes panel for d1')
    expect(screen.queryByText('Algorithms')).not.toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    expect(screen.getByRole('tabpanel')).toHaveTextContent('Resources panel for d1')
  })

  it('moves between tabs with the arrow keys', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Algorithms')

    screen.getByRole('tab', { name: 'Topics' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Notes' })).toHaveFocus()
    expect(screen.getByRole('tab', { name: 'Notes' })).toHaveAttribute('aria-selected', 'true')

    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Resources' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Topics' })).toHaveFocus()
    await user.keyboard('{ArrowLeft}')
    expect(screen.getByRole('tab', { name: 'Resources' })).toHaveAttribute('aria-selected', 'true')
  })
})

describe('topic tree', () => {
  it('renders nested topics with difficulty, status and subtree progress', async () => {
    fakeServer()
    renderPage()
    await screen.findByText('Algorithms')

    const algorithms = nodeOf('Algorithms')
    expect(algorithms.getByText('Graphs')).toBeInTheDocument()
    expect(algorithms.getByText('Sorting')).toBeInTheDocument()
    expect(nodeOf('Algorithms').queryByText('Networking')).not.toBeInTheDocument()
    expect(algorithms.getByText('1/2')).toBeInTheDocument()
    expect(algorithms.getByText('1 of 2 subtopics completed')).toBeInTheDocument()
    expect(nodeOf('Graphs').getByText('Advanced')).toBeInTheDocument()
    expect(screen.getByLabelText('Status of Graphs')).toHaveValue('COMPLETED')
    expect(screen.getByLabelText('Status of Algorithms')).toHaveValue('IN_PROGRESS')
  })

  it('collapses and expands a parent', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Algorithms')

    const toggle = screen.getByRole('button', { name: 'Subtopics of Algorithms' })
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Graphs')).not.toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByText('Graphs')).toBeInTheDocument()
  })

  it('shows an empty state', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, []) })
    renderPage()

    expect(await screen.findByText(/No topics yet/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add topic' })).toBeInTheDocument()
  })

  it('creates a top-level topic with the CSRF header', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add topic' }))

    const form = within(screen.getByRole('form', { name: 'Add topic' }))
    await user.type(form.getByLabelText('Name'), '  Databases ')
    await user.type(form.getByLabelText('Description'), 'SQL and more')
    await user.selectOptions(form.getByLabelText('Difficulty'), 'INTERMEDIATE')
    await user.click(form.getByRole('button', { name: 'Create topic' }))

    await waitFor(() => expect(server.callsTo('POST /api/learning-directions/d1/topics')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/learning-directions/d1/topics')).toEqual({
      name: 'Databases',
      description: 'SQL and more',
      difficulty: 'INTERMEDIATE',
      status: 'NOT_STARTED',
      parentTopicId: null,
    })
    expect(server.callsTo('POST /api/learning-directions/d1/topics')[0].request.headers.get('X-CSRF-Token')).toBe(
      'csrf-1',
    )
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Add topic' })).not.toBeInTheDocument())
  })

  it('creates a subtopic under its parent', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add subtopic to Networking' }))

    const form = within(screen.getByRole('form', { name: 'Add subtopic to Networking' }))
    await user.type(form.getByLabelText('Name'), 'TCP')
    await user.click(form.getByRole('button', { name: 'Add subtopic' }))

    await waitFor(() => expect(server.callsTo('POST /api/learning-directions/d1/topics')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/learning-directions/d1/topics')).toMatchObject({
      name: 'TCP',
      parentTopicId: 't4',
    })
  })

  it('asks for a name instead of sending an empty one', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add topic' }))
    await user.click(screen.getByRole('button', { name: 'Create topic' }))

    expect(screen.getByRole('alert')).toHaveTextContent('Name is required.')
    expect(server.callsTo('POST /api/learning-directions/d1/topics')).toHaveLength(0)
  })

  it('shows a 409 from creating next to the form', async () => {
    fakeServer({
      'POST /api/learning-directions/d1/topics': () => conflict('A topic with this name already exists here'),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add topic' }))
    const form = screen.getByRole('form', { name: 'Add topic' })
    await user.type(within(form).getByLabelText('Name'), 'Networking')
    await user.click(within(form).getByRole('button', { name: 'Create topic' }))

    expect(await within(form).findByText('A topic with this name already exists here')).toBeInTheDocument()
    // The form stays open so the name can be corrected.
    expect(within(form).getByLabelText('Name')).toHaveValue('Networking')
  })

  it('changes the status at once with a PATCH', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Networking')

    await user.selectOptions(screen.getByLabelText('Status of Networking'), 'COMPLETED')

    await waitFor(() => expect(server.callsTo('PATCH /api/topics/t4')).toHaveLength(1))
    expect(await server.bodyOf('PATCH /api/topics/t4')).toEqual({ status: 'COMPLETED' })
    expect(server.callsTo('PATCH /api/topics/t4')[0].request.headers.get('X-CSRF-Token')).toBe('csrf-1')
  })

  it('edits a topic and sends only what changed, including "no difficulty"', async () => {
    const server = fakeServer({
      'GET /api/learning-directions/d1/topics': () => json(200, topics),
      'PATCH /api/topics/t2': () => json(200, topics[1]),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit Graphs' }))

    const form = within(screen.getByRole('form', { name: 'Edit Graphs' }))
    expect(form.getByLabelText('Name')).toHaveValue('Graphs')
    expect(form.getByLabelText('Difficulty')).toHaveValue('ADVANCED')
    await user.selectOptions(form.getByLabelText('Difficulty'), '')
    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), 'Graph theory')
    await user.click(form.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(server.callsTo('PATCH /api/topics/t2')).toHaveLength(1))
    expect(await server.bodyOf('PATCH /api/topics/t2')).toEqual({ name: 'Graph theory', difficulty: null })
  })

  it('shows a sibling-name 409 inside the edit form', async () => {
    fakeServer({
      'PATCH /api/topics/t2': () => conflict('A topic with this name already exists here'),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit Graphs' }))
    const form = screen.getByRole('form', { name: 'Edit Graphs' })
    await user.clear(within(form).getByLabelText('Name'))
    await user.type(within(form).getByLabelText('Name'), 'Sorting')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    expect(await within(form).findByText('A topic with this name already exists here')).toBeInTheDocument()
  })

  it('shows a failed status change next to the topic and restores the old status', async () => {
    fakeServer({ 'PATCH /api/topics/t4': () => conflict('Something is not right') })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Networking')

    await user.selectOptions(screen.getByLabelText('Status of Networking'), 'PAUSED')

    expect(await nodeOf('Networking').findByText('Something is not right')).toBeInTheDocument()
    expect(screen.getByLabelText('Status of Networking')).toHaveValue('NOT_STARTED')
  })
})

describe('moving topics', () => {
  it('moves a topic down among its siblings', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move Algorithms down' }))

    await waitFor(() => expect(server.callsTo('POST /api/topics/t1/move')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/topics/t1/move')).toEqual({ parentTopicId: null, position: 1 })
  })

  it('moves a nested topic up inside its parent', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move Sorting up' }))

    await waitFor(() => expect(server.callsTo('POST /api/topics/t3/move')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/topics/t3/move')).toEqual({ parentTopicId: 't1', position: 0 })
  })

  it('disables Up for the first and Down for the last sibling', async () => {
    fakeServer()
    renderPage()
    await screen.findByText('Algorithms')

    expect(screen.getByRole('button', { name: 'Move Algorithms up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Networking down' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Graphs up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Sorting down' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Graphs down' })).toBeEnabled()
  })

  it('offers every topic except the topic itself and its descendants', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Algorithms' }))

    const select = within(screen.getByRole('form', { name: 'Move Algorithms' })).getByLabelText('New parent')
    const labels = within(select)
      .getAllByRole('option')
      .map((option) => option.textContent?.trim())
    expect(labels).toEqual(['Top level', 'Networking'])
  })

  it('moves a topic under another parent, last among its siblings', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Sorting' }))

    const form = within(screen.getByRole('form', { name: 'Move Sorting' }))
    await user.selectOptions(form.getByLabelText('New parent'), 't4')
    await user.click(form.getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(server.callsTo('POST /api/topics/t3/move')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/topics/t3/move')).toEqual({ parentTopicId: 't4', position: 0 })
  })

  it('moves a nested topic to the top level, after the existing top-level topics', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Sorting' }))

    const form = within(screen.getByRole('form', { name: 'Move Sorting' }))
    await user.selectOptions(form.getByLabelText('New parent'), '')
    await user.click(form.getByRole('button', { name: 'Move' }))

    await waitFor(() => expect(server.callsTo('POST /api/topics/t3/move')).toHaveLength(1))
    expect(await server.bodyOf('POST /api/topics/t3/move')).toEqual({ parentTopicId: null, position: 2 })
  })

  it('shows a move error (for example a name clash) and keeps the form open', async () => {
    fakeServer({ 'POST /api/topics/t3/move': () => conflict('A topic with this name already exists there') })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Sorting' }))
    const form = screen.getByRole('form', { name: 'Move Sorting' })
    await user.selectOptions(within(form).getByLabelText('New parent'), '')
    await user.click(within(form).getByRole('button', { name: 'Move' }))

    expect(await screen.findByText('A topic with this name already exists there')).toBeInTheDocument()
    expect(form).toBeInTheDocument()
  })
})

describe('deleting topics', () => {
  it('disables Delete for a topic with subtopics and says why', async () => {
    const server = fakeServer()
    renderPage()
    await screen.findByText('Algorithms')

    expect(screen.getByRole('button', { name: 'Delete Algorithms' })).toBeDisabled()
    expect(nodeOf('Algorithms').getAllByText('Delete or move its subtopics first.').length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: 'Delete Networking' })).toBeEnabled()
    expect(server.callsTo('DELETE /api/topics/t1')).toHaveLength(0)
  })

  it('deletes a leaf only after confirmation', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))

    expect(server.callsTo('DELETE /api/topics/t4')).toHaveLength(0)
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(server.callsTo('DELETE /api/topics/t4')).toHaveLength(1))
    expect(server.callsTo('DELETE /api/topics/t4')[0].request.headers.get('X-CSRF-Token')).toBe('csrf-1')
  })

  it('can be cancelled without a request', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByRole('button', { name: 'Yes, delete' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete Networking' })).toHaveFocus()
    expect(server.callsTo('DELETE /api/topics/t4')).toHaveLength(0)
  })

  it('still shows the server 409 if the topic gained subtopics elsewhere', async () => {
    fakeServer({
      'DELETE /api/topics/t4': () => conflict('Delete or move its subtopics first'),
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText('Delete or move its subtopics first')).toBeInTheDocument()
  })
})

describe('cache refresh after writes', () => {
  const topicsGet = 'GET /api/learning-directions/d1/topics'

  it('updates the header progress after a status change', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText('33%')).toBeInTheDocument()
    await screen.findByText('Networking')

    await user.selectOptions(screen.getByLabelText('Status of Networking'), 'COMPLETED')

    expect(await screen.findByText('67%')).toBeInTheDocument()
    expect(screen.getByText('2 of 3 topics completed')).toBeInTheDocument()
    expect(server.callsTo(topicsGet)).toHaveLength(2)
    expect(screen.getByLabelText('Status of Networking')).toHaveValue('COMPLETED')
  })

  it('shows a new topic and the new totals after creating one', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add topic' }))
    const form = screen.getByRole('form', { name: 'Add topic' })
    await user.type(within(form).getByLabelText('Name'), 'Databases')
    await user.click(within(form).getByRole('button', { name: 'Create topic' }))

    expect(await screen.findByText('Databases')).toBeInTheDocument()
    expect(await screen.findByText('1 of 4 topics completed')).toBeInTheDocument()
    expect(server.callsTo(topicsGet)).toHaveLength(2)
  })

  it('reorders the tree after a move', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move Algorithms down' }))

    await waitFor(() => {
      const networking = screen.getByText('Networking')
      expect(networking.compareDocumentPosition(screen.getByText('Algorithms'))).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      )
    })
    expect(server.callsTo(topicsGet)).toHaveLength(2)
  })

  it('removes a deleted topic and updates the totals', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByText('Networking')).not.toBeInTheDocument())
    // (Algorithms shows the same sentence for its own subtree, so look in the header only.)
    await waitFor(() =>
      expect(document.querySelector('.dir-progress')).toHaveTextContent('1 of 2 topics completed'),
    )
    expect(server.callsTo(topicsGet)).toHaveLength(2)
  })

  it('shows the status the server stored, even if it differs from the one picked', async () => {
    let patched = false
    fakeServer({
      'PATCH /api/topics/t4': () => {
        patched = true
        return json(200, topics[3])
      },
      [topicsGet]: () =>
        json(200, patched ? topics.map((item) => (item.id === 't4' ? { ...item, status: 'PAUSED' } : item)) : topics),
    })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Networking')

    await user.selectOptions(screen.getByLabelText('Status of Networking'), 'COMPLETED')

    await waitFor(() => expect(screen.getByLabelText('Status of Networking')).toHaveValue('PAUSED'))
  })
})

describe('forms send only what the user changed', () => {
  it('does not revert a status changed in the row while the edit form is open', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit Networking' }))
    const form = within(screen.getByRole('form', { name: 'Edit Networking' }))

    await user.selectOptions(screen.getByLabelText('Status of Networking'), 'COMPLETED')
    await screen.findByText('67%') // the refetch has confirmed the new status
    await user.clear(form.getByLabelText('Name'))
    await user.type(form.getByLabelText('Name'), 'Networks')
    await user.click(form.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(server.callsTo('PATCH /api/topics/t4')).toHaveLength(2))
    const [first, second] = server.callsTo('PATCH /api/topics/t4')
    expect(await first.request.clone().json()).toEqual({ status: 'COMPLETED' })
    expect(await second.request.clone().json()).toEqual({ name: 'Networks' })
  })

  it('does the same for the direction form', async () => {
    const server = fakeServer()
    const user = userEvent.setup()
    const store = renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const form = within(screen.getByRole('form', { name: 'Edit direction' }))

    // Changed elsewhere while the form is open.
    await store.dispatch(directionsApi.endpoints.updateDirection.initiate({ id: 'd1', status: 'PAUSED' }))
    await user.clear(form.getByLabelText('Description'))
    await user.type(form.getByLabelText('Description'), 'Edited')
    await user.click(form.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(server.callsTo('PATCH /api/learning-directions/d1')).toHaveLength(2))
    const [, second] = server.callsTo('PATCH /api/learning-directions/d1')
    expect(await second.request.clone().json()).toEqual({ description: 'Edited' })
  })
})

describe('keyboard focus', () => {
  it('moves into the direction form and back to Edit', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit' }))

    // The name of a fixed direction is disabled, so the first enabled field gets the focus.
    expect(screen.getByLabelText('Description')).toHaveFocus()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
  })

  it('returns to Edit after saving the direction form', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    await user.selectOptions(screen.getByLabelText('Status'), 'PAUSED')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus())
  })

  it('moves into the Add topic form and back to its button after Cancel or a create', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add topic' }))
    const form = within(screen.getByRole('form', { name: 'Add topic' }))
    expect(form.getByLabelText('Name')).toHaveFocus()

    await user.click(form.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Add topic' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Add topic' }))
    await user.type(screen.getByLabelText('Name'), 'Databases')
    await user.click(screen.getByRole('button', { name: 'Create topic' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Add topic' })).toHaveFocus())
  })

  it('returns to the opener when a topic form is cancelled', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Edit Graphs' }))
    expect(within(screen.getByRole('form', { name: 'Edit Graphs' })).getByLabelText('Name')).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Edit Graphs' })).toHaveFocus()
  })

  it('focuses a neighbouring topic after a delete, then the parent', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Graphs' }))
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus() // the safe choice
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    // The next sibling.
    await waitFor(() => expect(screen.getByLabelText('Status of Sorting')).toHaveFocus())

    // Sorting is now the only child: the parent row is next in line.
    await user.click(screen.getByRole('button', { name: 'Delete Sorting' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(screen.getByLabelText('Status of Algorithms')).toHaveFocus())
  })

  it('focuses the previous sibling after deleting the last topic of a list', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Subtopics of Algorithms' })).toHaveFocus())
  })

  it('falls back to the Add topic button when the only topic is deleted', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, [topics[3]]) })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Delete Networking' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Add topic' })).toHaveFocus())
  })

  it('focuses the moved topic in its new place', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Sorting' }))
    const form = within(screen.getByRole('form', { name: 'Move Sorting' }))
    await user.selectOptions(form.getByLabelText('New parent'), 't4')
    await user.click(form.getByRole('button', { name: 'Move' }))

    await waitFor(() => {
      const row = nodeOf('Networking').getByLabelText('Status of Sorting')
      expect(row).toHaveFocus()
    })
  })

  it('keeps the focus on a topic that was reordered', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move Algorithms down' }))

    // Algorithms is last now, so Down is disabled and the focus goes to the topic's row.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Subtopics of Algorithms' })).toHaveFocus())
  })
})

describe('move form and labels', () => {
  it('only enables Move once another parent is chosen', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Move to… Sorting' }))
    const form = within(screen.getByRole('form', { name: 'Move Sorting' }))

    expect(form.getByRole('button', { name: 'Move' })).toBeDisabled()
    await user.selectOptions(form.getByLabelText('New parent'), '')
    expect(form.getByRole('button', { name: 'Move' })).toBeEnabled()
    await user.selectOptions(form.getByLabelText('New parent'), 't1')
    expect(form.getByRole('button', { name: 'Move' })).toBeDisabled()
  })

  it('keeps the visible text of every action button inside its accessible name', async () => {
    fakeServer()
    renderPage()
    await screen.findByText('Networking')

    const actions = document.querySelector<HTMLElement>('.topic-actions')!
    for (const button of within(actions).getAllByRole('button')) {
      const label = button.getAttribute('aria-label')
      const visible = button.textContent?.trim().toLowerCase() ?? ''
      // The expand toggle shows only an aria-hidden arrow.
      if (!label || button.hasAttribute('aria-expanded')) continue
      expect(label.toLowerCase(), `"${label}" must contain "${visible}"`).toContain(visible)
      expect(label).toContain('Algorithms')
    }
  })
})

/**
 * A seeded-roadmap-sized tree: 4 groups, each with 2 levels of 3 leaves (36 topics).
 * Names are unique ("Group 1", "Level 1.2", "Leaf 1.2.3").
 */
function bigTopics(): Topic[] {
  const list: Topic[] = []
  for (let g = 1; g <= 4; g += 1) {
    list.push(topic(`g${g}`, `Group ${g}`, null, g))
    for (let l = 1; l <= 2; l += 1) {
      list.push(topic(`l${g}${l}`, `Level ${g}.${l}`, `g${g}`, l))
      for (let f = 1; f <= 3; f += 1) {
        // One completed leaf in Level 1.1 gives the parents a non-zero count to show.
        const status = g === 1 && l === 1 && f === 1 ? 'COMPLETED' : 'NOT_STARTED'
        list.push(topic(`f${g}${l}${f}`, `Leaf ${g}.${l}.${f}`, `l${g}${l}`, f, { status }))
      }
    }
  }
  return list
}

const STORAGE_KEY = 'learning-os:topic-expansion:d1'

describe('expanding and collapsing the tree', () => {
  it('starts with every node expanded when the direction has at most 30 topics', async () => {
    fakeServer()
    renderPage()
    await screen.findByText('Algorithms')

    expect(screen.getByRole('button', { name: 'Subtopics of Algorithms' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByText('Graphs')).toBeInTheDocument()
  })

  it('starts with every node collapsed when the direction has more than 30 topics', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, bigTopics()) })
    renderPage()
    await screen.findByText('Group 1')

    expect(screen.getByText('Group 4')).toBeInTheDocument()
    expect(screen.queryByText('Level 1.1')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subtopics of Group 1' })).toHaveAttribute('aria-expanded', 'false')
  })

  it('treats exactly 30 topics as small and 31 as big', async () => {
    const thirty = Array.from({ length: 30 }, (_, i) =>
      i === 0 ? topic('p', 'Parent', null, 0) : topic(`c${i}`, `Child ${i}`, 'p', i),
    )
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, thirty) })
    renderPage()
    await screen.findByText('Parent')
    expect(screen.getByText('Child 1')).toBeInTheDocument()
    cleanup()
    window.sessionStorage.clear() // the first run saved its default

    const thirtyOne = [...thirty, topic('c30', 'Child 30', 'p', 30)]
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, thirtyOne) })
    renderPage()
    await screen.findByText('Parent')
    expect(screen.queryByText('Child 1')).not.toBeInTheDocument()
  })

  it('expands and collapses everything with the toolbar buttons', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, bigTopics()) })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Group 1')

    await user.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('Leaf 1.1.1')).toBeInTheDocument()
    expect(screen.getByText('Leaf 4.2.3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subtopics of Level 2.1' })).toHaveAttribute('aria-expanded', 'true')

    await user.click(screen.getByRole('button', { name: 'Collapse all' }))
    expect(screen.queryByText('Level 1.1')).not.toBeInTheDocument()
    expect(screen.getByText('Group 4')).toBeInTheDocument()
  })

  it('also overrides nodes the user toggled by hand', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Algorithms')

    await user.click(screen.getByRole('button', { name: 'Subtopics of Algorithms' })) // closed by hand
    await user.click(screen.getByRole('button', { name: 'Expand all' }))
    expect(screen.getByText('Graphs')).toBeInTheDocument()
  })

  it('hides the toolbar buttons when no topic has subtopics', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, [topic('a', 'Alone', null, 0)]) })
    renderPage()
    await screen.findByText('Alone')

    expect(screen.queryByRole('button', { name: 'Expand all' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Collapse all' })).not.toBeInTheDocument()
  })

  it('keeps what the user opened while the topics are refetched', async () => {
    const list = bigTopics()
    const server = fakeServer({
      'GET /api/learning-directions/d1/topics': () => json(200, list),
      'PATCH /api/topics/l11': async (request) => {
        Object.assign(list.find((item) => item.id === 'l11')!, await request.clone().json())
        return json(200, list.find((item) => item.id === 'l11'))
      },
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Subtopics of Group 1' }))
    expect(screen.getByText('Level 1.1')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Status of Level 1.1'), 'IN_PROGRESS')
    await waitFor(() => expect(server.callsTo('GET /api/learning-directions/d1/topics')).toHaveLength(2))

    await waitFor(() => expect(screen.getByLabelText('Status of Level 1.1')).toHaveValue('IN_PROGRESS'))
    expect(screen.getByRole('button', { name: 'Subtopics of Group 1' })).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Subtopics of Group 2' })).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('Leaf 1.1.1')).not.toBeInTheDocument()
  })

  it('expands the parent when a subtopic is added to it', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Subtopics of Algorithms' }))
    expect(screen.queryByText('Graphs')).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Add subtopic to Algorithms' }))
    const form = within(screen.getByRole('form', { name: 'Add subtopic to Algorithms' }))
    await user.type(form.getByLabelText('Name'), 'Hashing')
    await user.click(form.getByRole('button', { name: 'Add subtopic' }))

    expect(await screen.findByText('Hashing')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subtopics of Algorithms' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('expands a collapsed big-tree parent when a subtopic is added to it', async () => {
    const list = bigTopics()
    fakeServer({
      'GET /api/learning-directions/d1/topics': () => json(200, list),
      'POST /api/learning-directions/d1/topics': async (request) => {
        const body = (await request.clone().json()) as { name: string; parentTopicId: string }
        const created = topic('new-1', body.name, body.parentTopicId, 9)
        list.push(created)
        return json(201, created)
      },
    })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Add subtopic to Group 3' }))
    const form = within(screen.getByRole('form', { name: 'Add subtopic to Group 3' }))
    await user.type(form.getByLabelText('Name'), 'Extra level')
    await user.click(form.getByRole('button', { name: 'Add subtopic' }))

    expect(await screen.findByText('Extra level')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Subtopics of Group 3' })).toHaveAttribute('aria-expanded', 'true')
  })
})

describe('remembering the expanded state for the browser session', () => {
  it('restores what was opened after the panel is mounted again', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, bigTopics()) })
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Subtopics of Group 2' }))
    expect(screen.getByText('Level 2.1')).toBeInTheDocument()
    cleanup() // leaving the tab or the page unmounts the panel

    renderPage()
    await screen.findByText('Group 2')
    expect(screen.getByText('Level 2.1')).toBeInTheDocument()
    expect(screen.queryByText('Level 1.1')).not.toBeInTheDocument()
  })

  it('keeps a state saved by "Collapse all" on a small tree', async () => {
    fakeServer()
    const user = userEvent.setup()
    renderPage()
    await user.click(await screen.findByRole('button', { name: 'Collapse all' }))
    cleanup()

    renderPage()
    await screen.findByText('Algorithms')
    expect(screen.queryByText('Graphs')).not.toBeInTheDocument()
  })

  it('ignores ids of topics that no longer exist', async () => {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ defaultExpanded: false, overrides: { ghost: true, t1: true } }))
    fakeServer()
    renderPage()
    await screen.findByText('Algorithms')

    expect(screen.getByText('Graphs')).toBeInTheDocument()
  })

  it.each(['{not json', '"text"', 'null', '{"defaultExpanded":"yes","overrides":{}}', '{"defaultExpanded":true,"overrides":[1]}'])(
    'falls back to the default for unusable saved data (%s)',
    async (saved) => {
      window.sessionStorage.setItem(STORAGE_KEY, saved)
      fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, bigTopics()) })
      renderPage()
      await screen.findByText('Group 1')

      expect(screen.queryByText('Level 1.1')).not.toBeInTheDocument()
    },
  )
})

describe('subtree progress on parent nodes', () => {
  it('shows completed/total leaves with a spoken label, only on parents', async () => {
    fakeServer({ 'GET /api/learning-directions/d1/topics': () => json(200, bigTopics()) })
    const user = userEvent.setup()
    renderPage()
    await screen.findByText('Group 1')

    const group1 = screen.getByText('Group 1').closest('li')!
    expect(within(group1).getByText('1/6')).toBeInTheDocument()
    expect(within(group1).getByText('1 of 6 subtopics completed')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Expand all' }))
    const level = screen.getByText('Level 1.1').closest('li')!
    expect(within(level).getByText('1 of 3 subtopics completed')).toBeInTheDocument()
    const leaf = screen.getByText('Leaf 1.1.1').closest('li')!
    expect(within(leaf).queryByText(/subtopics completed/)).not.toBeInTheDocument()
  })
})
