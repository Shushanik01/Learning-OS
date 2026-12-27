import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Provider } from 'react-redux'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeStore } from '../../app/store.ts'
import { setSession } from '../auth/authSlice.ts'
import { DirectionPage } from '../directions/DirectionPage.tsx'
import { TOPICS_D1, fakeServer, json } from '../library/test-utils.tsx'
import { makeSession } from './sessions-test-utils.tsx'
import type { LearningSession } from './sessionsApi.ts'

// The Start buttons of the direction page: the header and one per topic row.

const direction = {
  id: 'd1',
  slug: 'software-engineering',
  isFixed: true,
  name: 'Software Engineering',
  description: null,
  color: null,
  status: 'ACTIVE',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  progress: {
    totalTopics: 2,
    leafTopics: 1,
    completedLeafTopics: 0,
    percent: 0,
    byStatus: { NOT_STARTED: 2, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
  },
}

function server(initial: LearningSession | null = null, startResponse?: () => Response | Promise<Response>) {
  const state = { active: initial }
  const calls = fakeServer({
    'GET /api/learning-directions/by-slug/software-engineering': () => json(200, direction),
    'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
    'GET /api/learning-sessions/active': () => json(200, { session: state.active, serverTime: new Date().toISOString() }),
    'POST /api/learning-sessions/start': async (request) => {
      if (startResponse) return await startResponse()
      const body = (await request.clone().json()) as { topicId?: string }
      state.active = makeSession({ id: 'new', state: 'RUNNING', endedAt: null, durationSeconds: null })
      return json(201, { ...state.active, topic: body.topicId ? { id: body.topicId, name: 'x', directionId: 'd1' } : null })
    },
  })
  return calls
}

function renderPage() {
  const store = makeStore()
  store.dispatch(setSession({ user: { id: 'u1', email: 'owner@example.com' }, csrfToken: 'csrf' }))
  render(
    <Provider store={store}>
      <DirectionPage slug="software-engineering" title="Software Engineering" />
    </Provider>,
  )
}

const startCalls = (calls: ReturnType<typeof server>) => calls.filter((call) => call.key === 'POST /api/learning-sessions/start')

afterEach(() => vi.unstubAllGlobals())

describe('direction page Start buttons', () => {
  it('starts a session on the direction from the header', async () => {
    const calls = server()
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Start session' }))

    // The request leaves a moment after the click, so wait for it instead of reading the list at once.
    await waitFor(() => expect(startCalls(calls)).toHaveLength(1))
    expect(await startCalls(calls)[0].request.clone().json()).toEqual({ directionId: 'd1' })
    // The open session was re-read, so the buttons now say why they are unavailable.
    // Shown once in the header; every topic row has the same reason for screen readers only.
    // The topic rows load separately, so wait for them too before counting the reasons.
    await screen.findByRole('button', { name: 'Start session on Arrays' })
    await waitFor(() => expect(screen.getAllByText('A session is already running').length).toBeGreaterThan(1))
  })

  it('starts a session on one topic from its row', async () => {
    const calls = server()
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Start session on Arrays' }))

    await waitFor(() => expect(startCalls(calls)).toHaveLength(1))
    expect(await startCalls(calls)[0].request.clone().json()).toEqual({ directionId: 'd1', topicId: 't2' })
  })

  it('is unavailable, with the reason, while a session is open', async () => {
    const calls = server(makeSession({ id: 'open', state: 'RUNNING', endedAt: null, durationSeconds: null }))
    const user = userEvent.setup()
    renderPage()

    const header = await screen.findByRole('button', { name: 'Start session' })
    await screen.findAllByText('A session is already running')
    expect(header).toHaveAttribute('aria-disabled', 'true')
    expect(header).toHaveAccessibleDescription('A session is already running')

    const row = await screen.findByRole('button', { name: 'Start session on Arrays' })
    expect(row).toHaveAttribute('aria-disabled', 'true')
    expect(row).toHaveAccessibleDescription('A session is already running')

    await user.click(header)
    await user.click(row)
    expect(startCalls(calls)).toHaveLength(0)
  })

  it('keeps the unavailable buttons reachable by keyboard, so their reason can be heard', async () => {
    server(makeSession({ id: 'open', state: 'RUNNING', endedAt: null, durationSeconds: null }))
    renderPage()
    const header = await screen.findByRole('button', { name: 'Start session' })
    await screen.findAllByText('A session is already running')

    // aria-disabled, not disabled: a disabled button leaves the Tab order and could not be focused.
    expect(header).not.toBeDisabled()
    header.focus()
    expect(header).toHaveFocus()
  })

  it('shows why a start was refused', async () => {
    server(null, () =>
      json(409, {
        statusCode: 409,
        code: 'SESSION_ALREADY_ACTIVE',
        message: 'A learning session is already running. Stop it before starting a new one.',
      }),
    )
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Start session' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('A learning session is already running.')
  })

  it('shares one in-flight start: a second click on another Start button waits instead of causing a 409', async () => {
    let release: (response: Response) => void = () => {}
    const calls = server(null, () => new Promise<Response>((resolve) => (release = resolve)))
    const user = userEvent.setup()
    renderPage()

    await user.click(await screen.findByRole('button', { name: 'Start session' }))
    const row = await screen.findByRole('button', { name: 'Start session on Arrays' })
    await waitFor(() => expect(row).toHaveAttribute('aria-disabled', 'true'))
    await user.click(row)

    await waitFor(() => expect(startCalls(calls)).toHaveLength(1))
    // Only the button that was clicked says "Starting…".
    expect(screen.getByRole('button', { name: 'Starting…' })).toBeInTheDocument()
    release(json(201, makeSession({ id: 'new', state: 'RUNNING', endedAt: null, durationSeconds: null })))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Starting…' })).not.toBeInTheDocument())
    expect(startCalls(calls)).toHaveLength(1)
  })
})
