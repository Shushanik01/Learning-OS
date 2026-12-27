import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest'
import { DIRECTIONS, TOPICS_D1, fakeServer, json } from '../library/test-utils.tsx'
import { directionRef, makeSession, renderAt, pickOption } from './sessions-test-utils.tsx'
import type { LearningSession } from './sessionsApi.ts'
import { TimerBar } from './TimerBar.tsx'

// A fixed "now" for the browser. Only Date is faked: timers and promises stay real, so
// Testing Library's waitFor keeps working. Local times are used everywhere, so the tests give the
// same answer in every time zone.
const NOW = new Date(2026, 11, 22, 12, 0, 0)

const failure = (status: number, code: string, message: string) =>
  json(status, { statusCode: status, code, message, requestId: 'r1' })

/** An in-memory copy of the session endpoints: a write changes what the next GET /active returns. */
function timerBackend(options: { active?: LearningSession | null; skewMs?: number } = {}) {
  const state = {
    active: options.active ?? null,
    started: 0,
    // Tests flip these to simulate a slow re-read of /active or a refused pause.
    hangActive: false,
    pauseFailure: null as Response | null,
  }
  const serverNow = () => new Date(Date.now() + (options.skewMs ?? 0))
  const bodyOf = (request: Request) => request.clone().json() as Promise<Record<string, unknown>>

  const calls = fakeServer({
    'GET /api/learning-sessions/active': () =>
      state.hangActive ? new Promise<Response>(() => {}) : json(200, { session: state.active, serverTime: serverNow().toISOString() }),
    'GET /api/learning-directions': () => json(200, DIRECTIONS),
    'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
    'POST /api/learning-sessions/start': async (request) => {
      if (state.active) {
        return failure(409, 'SESSION_ALREADY_ACTIVE', 'A learning session is already running. Stop it before starting a new one.')
      }
      const body = await bodyOf(request)
      state.started += 1
      const topic = TOPICS_D1.find((candidate) => candidate.id === body.topicId)
      state.active = makeSession({
        id: `new-${state.started}`,
        state: 'RUNNING',
        direction: directionRef,
        topic: topic ? { id: topic.id, name: topic.name, directionId: topic.directionId } : null,
        title: (body.title as string | null) ?? null,
        startedAt: serverNow().toISOString(),
        endedAt: null,
        durationSeconds: null,
      })
      return json(201, state.active)
    },
    'POST /api/learning-sessions/:id/pause': () => {
      if (state.pauseFailure) return state.pauseFailure
      if (state.active?.state !== 'RUNNING') return failure(409, 'SESSION_NOT_RUNNING', 'Only a running session can be paused.')
      state.active = { ...state.active, state: 'PAUSED', pauses: [{ pausedAt: serverNow().toISOString(), resumedAt: null }] }
      return json(200, state.active)
    },
    'POST /api/learning-sessions/:id/resume': () => {
      if (state.active?.state !== 'PAUSED') return failure(409, 'SESSION_NOT_PAUSED', 'Only a paused session can be resumed.')
      state.active = {
        ...state.active,
        state: 'RUNNING',
        pauses: state.active.pauses.map((pause) => ({ ...pause, resumedAt: serverNow().toISOString() })),
      }
      return json(200, state.active)
    },
    'POST /api/learning-sessions/:id/stop': () => {
      const stopped = { ...state.active!, state: 'COMPLETED' as const }
      state.active = null
      return json(200, stopped)
    },
    'DELETE /api/learning-sessions/:id': () => {
      state.active = null
      return new Response(null, { status: 204 })
    },
  })
  return { calls, state }
}

const requests = (calls: ReturnType<typeof timerBackend>['calls'], key: string) => calls.filter((call) => call.key === key)

const runningSince = (startedAt: Date, overrides: Partial<LearningSession> = {}) =>
  makeSession({ id: 'open', state: 'RUNNING', startedAt: startedAt.toISOString(), endedAt: null, durationSeconds: null, ...overrides })

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('TimerBar', () => {
  it('starts, pauses, resumes and stops a session', async () => {
    const { calls } = timerBackend()
    const user = userEvent.setup()
    renderAt(<TimerBar />)

    expect(await screen.findByText('No session running')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'History' })).toHaveAttribute('href', '/sessions')

    await user.click(screen.getByRole('button', { name: 'Start session' }))
    const form = screen.getByRole('form', { name: 'Start a session' })
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    // Nested topics are indented with spaces, so the option text is matched loosely.
    await pickOption(user, await within(form).findByLabelText('Topic (optional)'), 't2')
    await user.type(within(form).getByLabelText('Title (optional)'), '  Binary search  ')
    await user.click(within(form).getByRole('button', { name: 'Start' }))

    expect(await screen.findByRole('timer')).toHaveTextContent('0:00:00')
    expect(screen.getByText(/Software Engineering/)).toBeInTheDocument()
    expect(screen.getByText(/Arrays/)).toBeInTheDocument()
    expect(screen.getByText('Binary search')).toBeInTheDocument()
    const start = requests(calls, 'POST /api/learning-sessions/start')[0]
    expect(await start.request.clone().json()).toEqual({ directionId: 'd1', topicId: 't2', title: 'Binary search' })

    await user.click(screen.getByRole('button', { name: 'Pause' }))
    expect(await screen.findByText('Paused')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect(screen.queryByText('Paused')).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Pause' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByText('No session running')).toBeInTheDocument()
    expect(await requests(calls, 'POST /api/learning-sessions/new-1/stop')[0].request.clone().json()).toEqual({})
    // The Stop button is gone, so the focus moves to the button that starts the next session.
    expect(screen.getByRole('button', { name: 'Start session' })).toHaveFocus()
  })

  it('restores a running session after a reload, from its timestamps', async () => {
    // Started 90 minutes ago, with a 15 minute pause that is over: 75 minutes of work.
    const started = new Date(2026, 11, 22, 10, 30)
    timerBackend({
      active: runningSince(started, {
        pauses: [{ pausedAt: new Date(2026, 11, 22, 11, 0).toISOString(), resumedAt: new Date(2026, 11, 22, 11, 15).toISOString() }],
      }),
    })
    renderAt(<TimerBar />)

    const clock = await screen.findByRole('timer')
    expect(clock).toHaveTextContent('1:15:00')
    // The clock is read by name, not announced every second.
    expect(clock).not.toHaveAttribute('aria-live')
  })

  it('shows a paused session frozen, however much time passes', async () => {
    const { calls } = timerBackend({
      active: runningSince(new Date(2026, 11, 22, 10, 0), {
        state: 'PAUSED',
        pauses: [{ pausedAt: new Date(2026, 11, 22, 11, 0).toISOString(), resumedAt: null }],
      }),
    })
    renderAt(<TimerBar />)

    expect(await screen.findByRole('timer')).toHaveTextContent('1:00:00')
    expect(screen.getByText('Paused')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Resume' })).toBeInTheDocument()

    // Two hours pass; a refetch makes the bar render again with the new time.
    vi.setSystemTime(new Date(NOW.getTime() + 2 * 3_600_000))
    const before = requests(calls, 'GET /api/learning-sessions/active').length
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    await waitFor(() => expect(requests(calls, 'GET /api/learning-sessions/active').length).toBeGreaterThan(before))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100))
    })
    expect(screen.getByRole('timer')).toHaveTextContent('1:00:00')
  })

  it('corrects the browser clock with the server time', async () => {
    // The server is 5 minutes ahead: for it the session is 10 minutes old, for the browser only 5.
    const serverNow = new Date(NOW.getTime() + 5 * 60_000)
    timerBackend({ skewMs: 5 * 60_000, active: runningSince(new Date(serverNow.getTime() - 10 * 60_000)) })
    renderAt(<TimerBar />)

    expect(await screen.findByRole('timer')).toHaveTextContent('0:10:00')
  })

  it('keeps counting while running: the value comes from the clock, not from counting ticks', async () => {
    timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
    renderAt(<TimerBar />)
    expect(await screen.findByRole('timer')).toHaveTextContent('1:00:00')

    // A tab that slept for 65 seconds: one tick is enough to show all of them.
    vi.setSystemTime(new Date(NOW.getTime() + 65_000))
    await waitFor(() => expect(screen.getByRole('timer')).toHaveTextContent('1:01:05'), { timeout: 3000 })
  })

  it('warns after 12 hours that the timer may have been forgotten', async () => {
    timerBackend({ active: runningSince(new Date(2026, 11, 21, 23, 0)) })
    renderAt(<TimerBar />)

    expect(await screen.findByText(/Running for more than 12 hours/)).toHaveTextContent(
      'Running for more than 12 hours. Forgot to stop? Use Stopped earlier…',
    )
    expect(screen.getByRole('timer')).toHaveTextContent('13:00:00')
  })

  it('does not warn for a shorter session', async () => {
    timerBackend({ active: runningSince(new Date(2026, 11, 22, 1, 0)) })
    renderAt(<TimerBar />)
    await screen.findByRole('timer')
    expect(screen.queryByText(/Running for more than 12 hours/)).not.toBeInTheDocument()
  })

  it('stops at an earlier time and sends it as endedAt', async () => {
    const { calls } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 10, 0)) })
    const user = userEvent.setup()
    renderAt(<TimerBar />)
    await screen.findByRole('timer')

    await user.click(screen.getByRole('button', { name: 'Stopped earlier…' }))
    const form = screen.getByRole('form', { name: 'Stop at an earlier time' })
    const input = within(form).getByLabelText('Stopped at')
    // The input only accepts times between the start and now.
    expect(input).toHaveAttribute('min', '2026-12-22T10:00')
    expect(input).toHaveAttribute('max', '2026-12-22T12:00')
    fireEvent.change(input, { target: { value: '2026-12-22T11:30' } })
    await user.click(within(form).getByRole('button', { name: 'Stop at this time' }))

    expect(await screen.findByText('No session running')).toBeInTheDocument()
    const stop = requests(calls, 'POST /api/learning-sessions/open/stop')[0]
    expect(await stop.request.clone().json()).toEqual({ endedAt: new Date(2026, 11, 22, 11, 30).toISOString() })
  })

  it('refuses an end time before the start without asking the server', async () => {
    const { calls } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 10, 0)) })
    const user = userEvent.setup()
    renderAt(<TimerBar />)
    await screen.findByRole('timer')

    await user.click(screen.getByRole('button', { name: 'Stopped earlier…' }))
    const form = screen.getByRole('form', { name: 'Stop at an earlier time' })
    fireEvent.change(within(form).getByLabelText('Stopped at'), { target: { value: '2026-12-22T09:00' } })
    // fireEvent.submit: the browser's own min/max check would otherwise block the click.
    fireEvent.submit(form)

    expect(await screen.findByRole('alert')).toHaveTextContent('The end time must be between the session start and now.')
    expect(requests(calls, 'POST /api/learning-sessions/open/stop')).toHaveLength(0)
  })

  it('discards a session only after confirmation', async () => {
    const { calls } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
    const user = userEvent.setup()
    renderAt(<TimerBar />)
    await screen.findByRole('timer')

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    const confirm = screen.getByRole('group', { name: 'Confirm discarding the session' })
    expect(within(confirm).getByText('Discard this session? Its time will not be saved.')).toBeInTheDocument()
    // Focus starts on the safe choice.
    expect(within(confirm).getByRole('button', { name: 'Cancel' })).toHaveFocus()

    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    expect(requests(calls, 'DELETE /api/learning-sessions/open')).toHaveLength(0)
    expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Discard' }))
    await user.click(screen.getByRole('button', { name: 'Yes, discard' }))
    expect(await screen.findByText('No session running')).toBeInTheDocument()
    expect(requests(calls, 'DELETE /api/learning-sessions/open')).toHaveLength(1)
  })

  it('shows the 409 message and refetches when a session was started elsewhere', async () => {
    const { calls, state } = timerBackend()
    const user = userEvent.setup()
    renderAt(<TimerBar />)
    await screen.findByText('No session running')

    // Another tab started a session after this page loaded.
    state.active = runningSince(new Date(2026, 11, 22, 11, 50))
    await user.click(screen.getByRole('button', { name: 'Start session' }))
    const form = screen.getByRole('form', { name: 'Start a session' })
    await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
    await user.click(within(form).getByRole('button', { name: 'Start' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('A learning session is already running. Stop it before starting a new one.')
    // The bar now shows the session that really is open.
    expect(await screen.findByRole('timer')).toHaveTextContent('0:10:00')
    expect(requests(calls, 'GET /api/learning-sessions/active').length).toBeGreaterThanOrEqual(2)
  })

  it('shows the message of a refused pause and refetches the real state', async () => {
    const { state } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
    const user = userEvent.setup()
    renderAt(<TimerBar />)
    await screen.findByRole('timer')

    // Another device paused it meanwhile.
    state.active = { ...state.active!, state: 'PAUSED', pauses: [{ pausedAt: new Date(2026, 11, 22, 11, 30).toISOString(), resumedAt: null }] }
    await user.click(screen.getByRole('button', { name: 'Pause' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Only a running session can be paused.')
    expect(await screen.findByText('Paused')).toBeInTheDocument()
  })

  it('refetches the open session when the window regains focus or the tab becomes visible', async () => {
    const { calls, state } = timerBackend()
    renderAt(<TimerBar />)
    await screen.findByText('No session running')
    const countActive = () => requests(calls, 'GET /api/learning-sessions/active').length
    const before = countActive()

    state.active = runningSince(new Date(2026, 11, 22, 11, 0))
    act(() => {
      window.dispatchEvent(new Event('focus'))
    })
    expect(await screen.findByRole('timer')).toHaveTextContent('1:00:00')
    expect(countActive()).toBeGreaterThan(before)

    const afterFocus = countActive()
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'))
    })
    await waitFor(() => expect(countActive()).toBeGreaterThan(afterFocus))
  })

  it('says so when the open session cannot be loaded', async () => {
    fakeServer({ 'GET /api/learning-sessions/active': () => failure(403, 'FORBIDDEN', 'no') })
    renderAt(<TimerBar />)

    expect(await screen.findByRole('alert')).toHaveTextContent('You do not have permission to do this.')
  })

  describe('the one-second interval', () => {
    /** Intervals of the bar (1000 ms) that were started and not yet cleared. */
    function liveIntervals(setSpy: MockInstance<typeof setInterval>, clearSpy: MockInstance<typeof clearInterval>) {
      const started = setSpy.mock.calls
        .map((call, index) => ({ delay: call[1], id: setSpy.mock.results[index].value }))
        .filter((entry) => entry.delay === 1000)
        .map((entry) => entry.id)
      const cleared = clearSpy.mock.calls.map((call) => call[0])
      return { started, live: started.filter((id) => !cleared.includes(id)) }
    }

    it('runs while the timer runs and is cleared when the bar goes away', async () => {
      const setSpy = vi.spyOn(globalThis, 'setInterval')
      const clearSpy = vi.spyOn(globalThis, 'clearInterval')
      timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      const { unmount } = renderAt(<TimerBar />)
      await screen.findByRole('timer')
      expect(liveIntervals(setSpy, clearSpy).live).toHaveLength(1)

      unmount()
      expect(liveIntervals(setSpy, clearSpy).live).toHaveLength(0)
    })

    it('does not run for a paused session', async () => {
      const setSpy = vi.spyOn(globalThis, 'setInterval')
      const clearSpy = vi.spyOn(globalThis, 'clearInterval')
      timerBackend({
        active: runningSince(new Date(2026, 11, 22, 11, 0), {
          state: 'PAUSED',
          pauses: [{ pausedAt: new Date(2026, 11, 22, 11, 30).toISOString(), resumedAt: null }],
        }),
      })
      renderAt(<TimerBar />)
      await screen.findByText('Paused')

      expect(liveIntervals(setSpy, clearSpy).live).toHaveLength(0)
    })

    it('is cleared when the user pauses', async () => {
      const setSpy = vi.spyOn(globalThis, 'setInterval')
      const clearSpy = vi.spyOn(globalThis, 'clearInterval')
      timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      await screen.findByRole('timer')
      expect(liveIntervals(setSpy, clearSpy).live).toHaveLength(1)

      await user.click(screen.getByRole('button', { name: 'Pause' }))
      await screen.findByText('Paused')
      expect(liveIntervals(setSpy, clearSpy).live).toHaveLength(0)
    })
  })

  describe('focus and busy buttons', () => {
    it('moves the focus to Pause after a start from the bar', async () => {
      timerBackend()
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Start session' }))
      const form = screen.getByRole('form', { name: 'Start a session' })
      await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
      await user.click(within(form).getByRole('button', { name: 'Start' }))

      expect(await screen.findByRole('button', { name: 'Pause' })).toHaveFocus()
    })

    it('shows the new session at once, without waiting for /active to be read again', async () => {
      const { state } = timerBackend()
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Start session' }))
      const form = screen.getByRole('form', { name: 'Start a session' })
      await pickOption(user, within(form).getByLabelText('Direction'), 'd1')
      // From here on the re-read of /active never answers: only the answer of the start can show the timer.
      state.hangActive = true
      await user.click(within(form).getByRole('button', { name: 'Start' }))

      expect(await screen.findByRole('timer')).toBeInTheDocument()
      expect(screen.queryByText('No session running')).not.toBeInTheDocument()
    })

    it('keeps the focus on a busy button (aria-disabled, not disabled) and ignores a second click', async () => {
      const { calls, state } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      const pause = await screen.findByRole('button', { name: 'Pause' })
      // The re-read after the pause hangs, so the bar stays busy long enough to click again.
      state.hangActive = true
      await user.click(pause)
      await screen.findByText('Paused')

      const resume = screen.getByRole('button', { name: 'Resume' })
      expect(resume).toHaveAttribute('aria-disabled', 'true')
      expect(resume).not.toBeDisabled()
      resume.focus()
      await user.click(resume)
      expect(resume).toHaveFocus()
      expect(requests(calls, 'POST /api/learning-sessions/open/resume')).toHaveLength(0)
      expect(requests(calls, 'POST /api/learning-sessions/open/pause')).toHaveLength(1)
    })

    it('drops a refused-action message when the state changes (a 409 is kept)', async () => {
      const { state } = timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      state.pauseFailure = failure(400, 'VALIDATION_ERROR', 'Something is wrong with this request.')
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Pause' }))
      expect(await screen.findByRole('alert')).toHaveTextContent('Something is wrong with this request.')

      // Another device paused it: the bar follows, and the old message no longer applies.
      state.active = { ...state.active!, state: 'PAUSED', pauses: [{ pausedAt: new Date(2026, 11, 22, 11, 30).toISOString(), resumedAt: null }] }
      act(() => {
        window.dispatchEvent(new Event('focus'))
      })
      await screen.findByText('Paused')
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('Escape closes the start form, the stopped-earlier panel and the discard confirm, and returns the focus', async () => {
      timerBackend({ active: null })
      const user = userEvent.setup()
      const { unmount } = renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Start session' }))
      expect(screen.getByRole('form', { name: 'Start a session' })).toBeInTheDocument()
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('form', { name: 'Start a session' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Start session' })).toHaveFocus()
      unmount()

      timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Stopped earlier…' }))
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('form', { name: 'Stop at an earlier time' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Stopped earlier…' })).toHaveFocus()

      await user.click(screen.getByRole('button', { name: 'Discard' }))
      await user.keyboard('{Escape}')
      expect(screen.queryByRole('group', { name: 'Confirm discarding the session' })).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Discard' })).toHaveFocus()
    })

    it('does not pull the focus back when the user moves from one panel to another', async () => {
      timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      const user = userEvent.setup()
      renderAt(<TimerBar />)
      await user.click(await screen.findByRole('button', { name: 'Stopped earlier…' }))
      await user.click(screen.getByRole('button', { name: 'Discard' }))

      expect(screen.queryByRole('form', { name: 'Stop at an earlier time' })).not.toBeInTheDocument()
      // The discard panel puts the focus on its safe choice; the closing panel did not take it away.
      expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    })
  })

  describe('sticky bar', () => {
    const offset = () => document.documentElement.style.getPropertyValue('--timer-bar-offset')

    afterEach(() => {
      vi.restoreAllMocks()
      document.documentElement.style.removeProperty('--timer-bar-offset')
    })

    it('sticks with its height as scroll padding, but only while no panel is open', async () => {
      let notify: () => void = () => {}
      let observed = 0
      let disconnected = 0
      let height = 64
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(callback: () => void) {
            notify = callback
          }
          observe() {
            observed += 1
          }
          disconnect() {
            disconnected += 1
          }
        },
      )
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ height }) as DOMRect)
      timerBackend({ active: runningSince(new Date(2026, 11, 22, 11, 0)) })
      const user = userEvent.setup()
      const { unmount } = renderAt(<TimerBar />)

      const bar = await screen.findByRole('region', { name: 'Study timer' })
      expect(bar).toHaveClass('timer-bar--sticky')
      expect(offset()).toBe('72px') // 64 + a small gap
      expect(observed).toBeGreaterThan(0)

      // The bar wraps and grows: the padding follows.
      height = 120
      act(() => notify())
      expect(offset()).toBe('128px')

      await user.click(await screen.findByRole('button', { name: 'Discard' }))
      expect(bar).not.toHaveClass('timer-bar--sticky')
      expect(offset()).toBe('')

      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(bar).toHaveClass('timer-bar--sticky')
      expect(offset()).toBe('128px')

      unmount()
      expect(offset()).toBe('')
      expect(disconnected).toBeGreaterThan(0)
    })
  })
})
