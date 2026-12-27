import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DIRECTIONS, TOPICS_D1, emptyResponse, fakeServer, json } from '../library/test-utils.tsx'
import { makeSession, renderAt, pickOption } from './sessions-test-utils.tsx'
import type { LearningSession } from './sessionsApi.ts'
import { SessionsPage } from './SessionsPage.tsx'

// Tuesday 22 December 2026, 15:00 local. Only Date is faked, so Testing Library keeps working.
const NOW = new Date(2026, 11, 22, 15, 0, 0)
const local = (day: number, hour: number, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()

const failure = (status: number, code: string, message: string) =>
  json(status, { statusCode: status, code, message, requestId: 'r1' })

const timerOne = makeSession({
  id: 's1',
  title: 'Binary search',
  notes: 'Halve the range every step.\nWatch the off-by-one.',
  topic: { id: 't2', name: 'Arrays', directionId: 'd1' },
  startedAt: local(22, 10),
  endedAt: local(22, 11, 25),
  durationSeconds: 85 * 60,
})
const manualOne = makeSession({
  id: 's2',
  type: 'MANUAL',
  direction: { id: 'd2', name: 'AI Engineering', slug: 'ai-engineering', color: null },
  startedAt: local(22, 8),
  endedAt: local(22, 8, 45),
  durationSeconds: 45 * 60,
})
const yesterday = makeSession({ id: 's3', startedAt: local(21, 18), endedAt: local(21, 19), durationSeconds: 3600 })

function sessionsServer(items: LearningSession[] = [timerOne, manualOne, yesterday], overrides: Record<string, (request: Request, params: Record<string, string>) => Response | Promise<Response>> = {}) {
  const state = { items: [...items] }
  const page = () => ({
    items: state.items,
    total: state.items.length,
    page: 1,
    pageSize: 20,
    totalSeconds: state.items.reduce((sum, item) => sum + (item.durationSeconds ?? 0), 0),
  })
  const calls = fakeServer({
    'GET /api/learning-sessions': () => json(200, page()),
    'GET /api/learning-sessions/active': () => json(200, { session: null, serverTime: new Date().toISOString() }),
    'GET /api/learning-directions': () => json(200, DIRECTIONS),
    'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
    'GET /api/learning-directions/d2/topics': () => json(200, []),
    'DELETE /api/learning-sessions/:id': (_request, params) => {
      state.items = state.items.filter((item) => item.id !== params.id)
      return emptyResponse()
    },
    ...overrides,
  })
  return { calls, state }
}

type Calls = ReturnType<typeof sessionsServer>['calls']
const listCalls = (calls: Calls) => calls.filter((call) => call.key === 'GET /api/learning-sessions')
const lastList = (calls: Calls) => listCalls(calls).at(-1)!.url.searchParams
const location = () => screen.getByTestId('location').textContent

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SessionsPage list', () => {
  it('shows the total and groups the sessions under their local day', async () => {
    sessionsServer()
    renderAt(<SessionsPage />, '/sessions')

    // 85 + 45 + 60 minutes = 3 h 10 min.
    expect(await screen.findByText('Total: 3 h 10 min · 3 sessions')).toBeInTheDocument()

    expect(screen.getByRole('heading', { level: 3, name: 'Tuesday, 22 December 2026' })).toBeInTheDocument()
    expect(screen.getByRole('heading', { level: 3, name: 'Monday, 21 December 2026' })).toBeInTheDocument()
    const days = screen.getAllByRole('list')
    expect(within(days[0]).getAllByRole('listitem')).toHaveLength(2)
    expect(within(days[1]).getAllByRole('listitem')).toHaveLength(1)

    const row = within(screen.getByText('10:00–11:25').closest('li')!)
    expect(row.getByText('1 h 25 min')).toBeInTheDocument()
    expect(row.getByText('Software Engineering')).toBeInTheDocument()
    expect(row.getByText('Arrays')).toBeInTheDocument()
    expect(row.getByText('Binary search')).toBeInTheDocument()
    expect(row.getByText('Timer')).toBeInTheDocument()
    expect(within(screen.getByText('08:00–08:45').closest('li')!).getByText('Manual')).toBeInTheDocument()
  })

  it('asks for this week from Monday by default, with no other filter', async () => {
    const { calls } = sessionsServer()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText(/^Total:/)

    const params = lastList(calls)
    expect(params.get('from')).toBe(new Date(2026, 11, 21).toISOString())
    expect(params.has('to')).toBe(false)
    expect(params.has('directionId')).toBe(false)
    expect(params.has('type')).toBe(false)
    expect(params.get('page')).toBe('1')
    expect(params.get('pageSize')).toBe('20')
  })

  it('expands and collapses the notes', async () => {
    sessionsServer()
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    const toggle = await screen.findByRole('button', { name: 'Show notes' })

    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await user.click(toggle)
    expect(screen.getByRole('button', { name: 'Hide notes' })).toHaveAttribute('aria-expanded', 'true')
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)).toHaveClass('lib-pre')
    await user.click(screen.getByRole('button', { name: 'Hide notes' }))
    expect(screen.getByRole('button', { name: 'Show notes' })).toBeInTheDocument()
  })

  it('says so when nothing was found', async () => {
    sessionsServer([])
    renderAt(<SessionsPage />, '/sessions')
    expect(await screen.findByText('No sessions found.')).toBeInTheDocument()
  })

  it('shows the error with a retry when the list cannot be loaded', async () => {
    sessionsServer([], { 'GET /api/learning-sessions': () => failure(400, 'VALIDATION_ERROR', 'Bad filter') })
    renderAt(<SessionsPage />, '/sessions')
    expect(await screen.findByRole('alert')).toHaveTextContent('Bad filter')
  })
})

describe('SessionsPage filters', () => {
  it('turns the filters into query parameters and keeps them in the URL', async () => {
    const { calls } = sessionsServer()
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText(/^Total:/)
    expect(location()).toBe('/sessions')

    await user.selectOptions(screen.getByLabelText('Period'), 'month')
    await pickOption(user, screen.getByLabelText('Direction'), 'd2')
    await user.selectOptions(screen.getByLabelText('Type'), 'MANUAL')

    await waitFor(() => expect(lastList(calls).get('type')).toBe('MANUAL'))
    const params = lastList(calls)
    expect(params.get('from')).toBe(new Date(2026, 11, 1).toISOString())
    expect(params.get('directionId')).toBe('d2')
    expect(location()).toBe('/sessions?period=month&directionId=d2&type=MANUAL')

    // Back to the default period: it disappears from the URL again.
    await user.selectOptions(screen.getByLabelText('Period'), 'week')
    expect(location()).toBe('/sessions?directionId=d2&type=MANUAL')
  })

  it('reads the filters from the URL', async () => {
    const { calls } = sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=7days&directionId=d1&type=TIMER&page=3')
    await screen.findByText(/^Total:/)

    const params = lastList(calls)
    expect(params.get('from')).toBe(new Date(2026, 11, 16).toISOString())
    expect(params.get('directionId')).toBe('d1')
    expect(params.get('type')).toBe('TIMER')
    expect(params.get('page')).toBe('3')
    expect(screen.getByLabelText('Period')).toHaveValue('7days')
  })

  it('ignores a nonsense URL instead of breaking', async () => {
    const { calls } = sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=forever&type=OTHER&page=-4&from=garbage')
    await screen.findByText(/^Total:/)

    const params = lastList(calls)
    expect(params.get('from')).toBe(new Date(2026, 11, 21).toISOString())
    expect(params.has('type')).toBe(false)
    expect(params.get('page')).toBe('1')
  })

  it('a custom range includes its last day: `to` is the start of the next day', async () => {
    const { calls } = sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=custom&from=2026-12-01&to=2026-12-31')
    await screen.findByText(/^Total:/)

    const params = lastList(calls)
    expect(params.get('from')).toBe(new Date(2026, 11, 1).toISOString())
    expect(params.get('to')).toBe(new Date(2027, 0, 1).toISOString())
  })

  it('shows date inputs only for a custom range and a start-after-end problem without asking the server', async () => {
    const { calls } = sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=custom&from=2026-12-10&to=2026-12-01')

    expect(await screen.findByRole('alert')).toHaveTextContent('The start date must not be after the end date.')
    expect(screen.getByLabelText('From')).toHaveValue('2026-12-10')
    expect(listCalls(calls)).toHaveLength(0)
  })

  it('does not show date inputs for the other periods', async () => {
    sessionsServer()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText(/^Total:/)
    expect(screen.queryByLabelText('From')).not.toBeInTheDocument()
  })

  it('a changed filter goes back to the first page', async () => {
    sessionsServer()
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions?page=2&type=TIMER')
    await screen.findByText(/^Total:/)

    await user.selectOptions(screen.getByLabelText('Type'), '')
    expect(location()).toBe('/sessions')
  })
})

describe('log session form', () => {
  async function openForm() {
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText(/^Total:/)
    await user.click(screen.getByRole('button', { name: 'Log session' }))
    return { user, form: screen.getByRole('form', { name: 'Log a session' }) }
  }

  async function fill(user: ReturnType<typeof userEvent.setup>, form: HTMLElement, startTime: string, hours = '1', minutes = '15') {
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    await pickOption(user, await within(form).findByLabelText('Topic (optional)'), 't1')
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: startTime } })
    await user.clear(within(form).getByLabelText('Hours'))
    await user.type(within(form).getByLabelText('Hours'), hours)
    await user.clear(within(form).getByLabelText('Minutes'))
    await user.type(within(form).getByLabelText('Minutes'), minutes)
    await user.type(within(form).getByLabelText('Title (optional)'), 'Graphs')
  }

  it('logs a session with the date of today, then closes and says so', async () => {
    const { calls } = sessionsServer([timerOne], {
      'POST /api/learning-sessions': () => json(201, makeSession({ id: 'new', type: 'MANUAL' })),
    })
    const { user, form } = await openForm()
    expect(within(form).getByLabelText('Date')).toHaveValue('2026-12-22')

    await fill(user, form, '09:00')
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await screen.findByText('Session logged.')).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Log a session' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Log session' })).toHaveFocus()
    const post = calls.find((call) => call.key === 'POST /api/learning-sessions')!
    expect(await post.request.clone().json()).toEqual({
      directionId: 'd1',
      topicId: 't1',
      title: 'Graphs',
      notes: null,
      startedAt: local(22, 9),
      durationMinutes: 75,
    })
    // The history is read again after the write.
    await waitFor(() => expect(listCalls(calls).length).toBeGreaterThanOrEqual(2))
  })

  it('refuses a session that ends in the future before asking the server', async () => {
    const { calls } = sessionsServer([timerOne])
    const { user, form } = await openForm()

    await fill(user, form, '14:30', '1', '0') // ends 15:30, "now" is 15:00
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('A logged session must end in the past.')
    expect(calls.some((call) => call.key === 'POST /api/learning-sessions')).toBe(false)
  })

  it('shows the server message when the time overlaps another session, and keeps the form', async () => {
    sessionsServer([timerOne], {
      'POST /api/learning-sessions': () => failure(409, 'SESSION_OVERLAP', 'This time overlaps another learning session.'),
    })
    const { user, form } = await openForm()

    await fill(user, form, '09:00')
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('This time overlaps another learning session.')
    expect(within(form).getByLabelText('Title (optional)')).toHaveValue('Graphs')
  })

  it('needs a direction and a start time', async () => {
    const { calls } = sessionsServer([timerOne])
    const { user, form } = await openForm()

    await user.click(within(form).getByRole('button', { name: 'Log session' }))
    expect(calls.some((call) => call.key === 'POST /api/learning-sessions')).toBe(false)
    expect(within(form).getByLabelText('Direction')).toBeInvalid()
  })

  it('cancels and returns the focus to the button that opened it', async () => {
    sessionsServer([timerOne])
    const { user, form } = await openForm()
    await user.click(within(form).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Log session' })).toHaveFocus()
  })
})

describe('edit session', () => {
  it('edits a timer session: no time fields, the locked hint, and only direction/topic/title/notes are sent', async () => {
    const { calls } = sessionsServer([timerOne], {
      'PATCH /api/learning-sessions/:id': () => json(200, timerOne),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await user.click(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 10:00–11:25' }))

    const form = screen.getByRole('form', { name: 'Edit session' })
    expect(within(form).queryByLabelText('Date')).not.toBeInTheDocument()
    expect(within(form).queryByLabelText('Start time')).not.toBeInTheDocument()
    expect(within(form).getByText('The times of a timer session cannot be changed. Delete it and log it by hand instead.')).toBeInTheDocument()
    expect(within(form).getByLabelText('Title (optional)')).toHaveValue('Binary search')

    await user.selectOptions(await within(form).findByLabelText('Topic (optional)'), '')
    await user.clear(within(form).getByLabelText('Title (optional)'))
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit session' })).not.toBeInTheDocument())
    const patch = calls.find((call) => call.key === 'PATCH /api/learning-sessions/s1')!
    expect(await patch.request.clone().json()).toEqual({
      directionId: 'd1',
      topicId: null,
      title: null,
      notes: 'Halve the range every step.\nWatch the off-by-one.',
    })
    expect(screen.getByRole('button', { name: 'Edit session Tue 22 Dec 10:00–11:25' })).toHaveFocus()
  })

  it('edits the times of a manual session and sends them only when they changed', async () => {
    const { calls } = sessionsServer([manualOne], {
      'PATCH /api/learning-sessions/:id': () => json(200, manualOne),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await user.click(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 08:00–08:45' }))

    const form = screen.getByRole('form', { name: 'Edit session' })
    expect(within(form).getByLabelText('Date')).toHaveValue('2026-12-22')
    expect(within(form).getByLabelText('Start time')).toHaveValue('08:00')
    expect(within(form).getByLabelText('Hours')).toHaveValue(0)
    expect(within(form).getByLabelText('Minutes')).toHaveValue(45)

    // Untouched times are not sent: a title change must not re-check overlaps.
    await user.type(within(form).getByLabelText('Title (optional)'), 'Prompting')
    await user.click(within(form).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'PATCH /api/learning-sessions/s2')).toBe(true))
    expect(await calls.find((call) => call.key === 'PATCH /api/learning-sessions/s2')!.request.clone().json()).not.toHaveProperty('startedAt')

    // Now change the duration to 1 h 30 min.
    await user.click(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 08:00–08:45' }))
    const second = screen.getByRole('form', { name: 'Edit session' })
    await user.clear(within(second).getByLabelText('Hours'))
    await user.type(within(second).getByLabelText('Hours'), '1')
    await user.clear(within(second).getByLabelText('Minutes'))
    await user.type(within(second).getByLabelText('Minutes'), '30')
    await user.click(within(second).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(calls.filter((call) => call.key === 'PATCH /api/learning-sessions/s2')).toHaveLength(2))
    const body = await calls.filter((call) => call.key === 'PATCH /api/learning-sessions/s2')[1].request.clone().json()
    expect(body).toMatchObject({ startedAt: local(22, 8), durationMinutes: 90 })
  })

  it('shows the overlap message and keeps the form open', async () => {
    sessionsServer([manualOne], {
      'PATCH /api/learning-sessions/:id': () => failure(409, 'SESSION_OVERLAP', 'This time overlaps another learning session.'),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await user.click(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 08:00–08:45' }))
    const form = screen.getByRole('form', { name: 'Edit session' })
    await user.clear(within(form).getByLabelText('Minutes'))
    await user.type(within(form).getByLabelText('Minutes'), '50')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('This time overlaps another learning session.')
  })

  it('cancelling leaves the row as it was', async () => {
    sessionsServer([timerOne])
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await user.click(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 10:00–11:25' }))
    await user.click(within(screen.getByRole('form', { name: 'Edit session' })).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('form', { name: 'Edit session' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit session Tue 22 Dec 10:00–11:25' })).toHaveFocus()
  })
})

describe('delete session', () => {
  it('asks first, deletes, and the list and the total are refreshed', async () => {
    const { calls } = sessionsServer()
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText('Total: 3 h 10 min · 3 sessions')

    await user.click(screen.getByRole('button', { name: 'Delete session Tue 22 Dec 08:00–08:45' }))
    expect(screen.getByText(/Delete this session\?/)).toBeInTheDocument()
    expect(calls.some((call) => call.key.startsWith('DELETE'))).toBe(false)
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText('Total: 2 h 25 min · 2 sessions')).toBeInTheDocument()
    expect(screen.queryByText('08:00–08:45')).not.toBeInTheDocument()
    expect(calls.some((call) => call.key === 'DELETE /api/learning-sessions/s2')).toBe(true)
  })

  it('tells the user when the session was already deleted elsewhere', async () => {
    sessionsServer(undefined, {
      'DELETE /api/learning-sessions/:id': () => failure(404, 'NOT_FOUND', 'Learning session not found.'),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await user.click(await screen.findByRole('button', { name: 'Delete session Tue 22 Dec 08:00–08:45' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText('That session no longer exists, so it was removed from the list.')).toBeInTheDocument()
  })
})

describe('review fixes', () => {
  const never = () => new Promise<Response>(() => {})

  async function openForm(path = '/sessions') {
    const user = userEvent.setup()
    renderAt(<SessionsPage />, path)
    await screen.findByText(/^Total:/)
    await user.click(screen.getByRole('button', { name: 'Log session' }))
    return { user, form: screen.getByRole('form', { name: 'Log a session' }) }
  }

  it('gives every row its own button names: the day is part of them', async () => {
    const mondayTwin = makeSession({ id: 's4', startedAt: local(21, 10), endedAt: local(21, 11, 25) })
    sessionsServer([timerOne, mondayTwin])
    renderAt(<SessionsPage />, '/sessions')

    expect(await screen.findByRole('button', { name: 'Edit session Tue 22 Dec 10:00–11:25' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Edit session Mon 21 Dec 10:00–11:25' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete session Tue 22 Dec 10:00–11:25' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete session Mon 21 Dec 10:00–11:25' })).toBeInTheDocument()
  })

  it('judges "ends in the past" on the server clock, not the browser clock', async () => {
    // The server is one hour behind the browser: 14:00 there while the browser says 15:00.
    const behind = new Date(NOW.getTime() - 3_600_000).toISOString()
    const { calls } = sessionsServer([timerOne], {
      'GET /api/learning-sessions/active': () => json(200, { session: null, serverTime: behind }),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText(/^Total:/)
    await user.click(screen.getByRole('button', { name: 'Log session' }))
    const form = screen.getByRole('form', { name: 'Log a session' })
    // (In the app the timer bar has read the server time long before; here the form is the first to ask.)
    await waitFor(() => expect(calls.some((call) => call.key === 'GET /api/learning-sessions/active')).toBe(true))
    await within(form).findByRole('option', { name: 'Software Engineering' })

    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: '13:00' } })
    await user.clear(within(form).getByLabelText('Hours'))
    await user.type(within(form).getByLabelText('Hours'), '1')
    await user.clear(within(form).getByLabelText('Minutes'))
    await user.type(within(form).getByLabelText('Minutes'), '30') // ends 14:30: past for the browser, future for the server
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('A logged session must end in the past.')
    expect(calls.some((call) => call.key === 'POST /api/learning-sessions')).toBe(false)
  })

  it('never offers the topics of the previous direction while the new ones load', async () => {
    sessionsServer([timerOne], { 'GET /api/learning-directions/d2/topics': never })
    const { user, form } = await openForm()
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    expect(await within(form).findByRole('option', { name: 'Data structures' })).toBeInTheDocument()

    await pickOption(user, within(form).getByLabelText('Direction'), 'd2')

    expect(within(form).queryByRole('option', { name: /Data structures/ })).not.toBeInTheDocument()
    expect(within(form).queryByRole('option', { name: /Arrays/ })).not.toBeInTheDocument()
  })

  it('does not show the list of the old filters under the new ones while it loads', async () => {
    sessionsServer([timerOne, manualOne], {
      'GET /api/learning-sessions': (request) =>
        new URL(request.url).searchParams.get('type') === 'MANUAL'
          ? never()
          : json(200, { items: [timerOne, manualOne], total: 2, page: 1, pageSize: 20, totalSeconds: 130 * 60 }),
    })
    const user = userEvent.setup()
    renderAt(<SessionsPage />, '/sessions')
    await screen.findByText('Total: 2 h 10 min · 2 sessions')

    await user.selectOptions(screen.getByLabelText('Type'), 'MANUAL')

    expect(await screen.findByText('Loading sessions…')).toBeInTheDocument()
    expect(screen.queryByText('10:00–11:25')).not.toBeInTheDocument()
    expect(screen.queryByText(/^Total:/)).not.toBeInTheDocument()
  })

  it('says when a logged session falls outside the selected period', async () => {
    sessionsServer([timerOne], {
      'POST /api/learning-sessions': () =>
        json(201, makeSession({ id: 'old', type: 'MANUAL', startedAt: local(1, 9), endedAt: local(1, 10) })),
    })
    const { user, form } = await openForm()
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: '09:00' } })
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await screen.findByText('Session logged. It is outside the selected period.')).toBeInTheDocument()
  })

  it('says when a logged session does not match the direction or type filter', async () => {
    sessionsServer([timerOne], {
      'POST /api/learning-sessions': () => json(201, makeSession({ id: 'new', type: 'MANUAL' })),
    })
    const { user, form } = await openForm('/sessions?type=TIMER')
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    fireEvent.change(within(form).getByLabelText('Start time'), { target: { value: '09:00' } })
    await user.click(within(form).getByRole('button', { name: 'Log session' }))

    expect(await screen.findByText('Session logged. It does not match the selected filters.')).toBeInTheDocument()
  })

  it('a custom period with no dates says that everything is listed', async () => {
    sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=custom')

    expect(await screen.findByText('No dates chosen yet, so all sessions are listed.')).toBeInTheDocument()
  })

  it('no hint once a date is chosen', async () => {
    sessionsServer()
    renderAt(<SessionsPage />, '/sessions?period=custom&from=2026-12-01')
    await screen.findByText(/^Total:/)

    expect(screen.queryByText(/No dates chosen yet/)).not.toBeInTheDocument()
  })
})
