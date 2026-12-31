import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json } from '../library/test-utils.tsx'
import { renderDsa, currentUrl } from './dsa-render.tsx'
import { callsTo, defaultProblems, makeAttempt, makeProblem, startDsaBackend, uuid } from './dsa-test-utils.ts'

// The notes and resources panels belong to other features; here only the wiring is under test.
vi.mock('../notes/NotesPanel.tsx', () => ({
  NotesPanel: ({ directionId }: { directionId: string }) => <p>Notes panel for {directionId}</p>,
}))
vi.mock('../resources/ResourcesPanel.tsx', () => ({
  ResourcesPanel: ({ directionId }: { directionId: string }) => <p>Resources panel for {directionId}</p>,
}))

afterEach(() => vi.unstubAllGlobals())

describe('DsaPage header and summary', () => {
  it('shows the heading and a Start session button for the dsa direction', async () => {
    const backend = startDsaBackend()
    const user = userEvent.setup()
    renderDsa()

    expect(screen.getByRole('heading', { level: 2, name: 'Data Structures & Algorithms' })).toBeInTheDocument()
    await user.click(await screen.findByRole('button', { name: 'Start session' }))

    await waitFor(() => expect(callsTo(backend.calls, 'POST /api/learning-sessions/start')).toHaveLength(1))
    expect(await callsTo(backend.calls, 'POST /api/learning-sessions/start')[0].request.clone().json()).toEqual({
      directionId: 'dsa-direction',
    })
  })

  it('writes the progress numbers like the contract', async () => {
    const problems = [
      ...defaultProblems(), // Two Sum solved (easy), Substring in progress (medium), Anagram not started (easy)
      makeProblem({ id: uuid(110), title: 'Reviewed', difficulty: 'HARD', status: 'REVIEW', attempts: [makeAttempt(uuid(110), { id: 'x1', result: 'FAILED', timeSpentSeconds: 3600 })] }),
    ]
    startDsaBackend({ problems })
    renderDsa()

    // 2 of 4 problems are solved (SOLVED + REVIEW).
    expect(await screen.findByText('2 / 4 solved (50%)')).toBeInTheDocument()
    expect(screen.getByRole('progressbar', { name: 'Solved problems' })).toHaveAttribute('value', '2')
    expect(screen.getByText('1 to review · 1 in progress · 1 not started')).toBeInTheDocument()
    expect(screen.getByText('Easy 1/2 · Medium 0/1 · Hard 1/1')).toBeInTheDocument()
    // 4 attempts: 1 solved of 4 -> 25%; 25 + 25... = (25 min + 0 + 25 min + 60 min) minutes
    expect(screen.getByText(/^4 attempts · 25% success · /)).toBeInTheDocument()
  })

  it('shows dashes instead of a success rate and time when there are no attempts', async () => {
    startDsaBackend({ problems: [] })
    renderDsa()

    expect(await screen.findByText('0 / 0 solved (0%)')).toBeInTheDocument()
    expect(screen.getByText('0 attempts · — success · —')).toBeInTheDocument()
  })

  it('shows the error with Try again when the summary fails', async () => {
    startDsaBackend()
    const user = userEvent.setup()
    let failing = true
    const original = globalThis.fetch
    vi.stubGlobal('fetch', vi.fn(async (input: Request) => {
      if (failing && new URL(input.url).pathname === '/api/dsa/summary') {
        return json(503, { statusCode: 503, code: 'UNAVAILABLE', message: 'x', requestId: 'r1' })
      }
      return original(input)
    }))
    renderDsa()

    expect(await screen.findByRole('button', { name: 'Try again' })).toBeInTheDocument()
    failing = false
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText(/solved \(/)).toBeInTheDocument()
  })
})

describe('DsaPage tabs', () => {
  it('opens on Problems and keeps the active tab in the URL', async () => {
    startDsaBackend()
    const user = userEvent.setup()
    renderDsa()

    const problems = screen.getByRole('tab', { name: 'Problems' })
    expect(problems).toHaveAttribute('aria-selected', 'true')
    expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual(['Problems', 'Patterns', 'Notes', 'Resources'])
    expect(await screen.findByRole('link', { name: 'Two Sum' })).toBeInTheDocument()

    await user.click(screen.getByRole('tab', { name: 'Patterns' }))
    expect(currentUrl()).toBe('/dsa?tab=patterns')
    expect(screen.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('aria-selected', 'true')
    expect(await screen.findByRole('heading', { name: 'Arrays & Hashing' })).toBeInTheDocument()

    // The default tab leaves no `tab` key behind.
    await user.click(screen.getByRole('tab', { name: 'Problems' }))
    expect(currentUrl()).toBe('/dsa')
  })

  it('opens the tab named in the URL', async () => {
    startDsaBackend()
    renderDsa('/dsa?tab=patterns')
    expect(screen.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('aria-selected', 'true')
  })

  it('falls back to Problems for an unknown tab name', () => {
    startDsaBackend()
    renderDsa('/dsa?tab=nonsense')
    expect(screen.getByRole('tab', { name: 'Problems' })).toHaveAttribute('aria-selected', 'true')
  })

  it('moves between tabs with the arrow keys, Home and End', async () => {
    startDsaBackend()
    const user = userEvent.setup()
    renderDsa()

    screen.getByRole('tab', { name: 'Problems' }).focus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Patterns' })).toHaveFocus()
    expect(currentUrl()).toBe('/dsa?tab=patterns')
    await user.keyboard('{End}')
    expect(screen.getByRole('tab', { name: 'Resources' })).toHaveFocus()
    await user.keyboard('{ArrowRight}')
    expect(screen.getByRole('tab', { name: 'Problems' })).toHaveFocus()
    // Only the active tab is in the Tab order.
    expect(screen.getByRole('tab', { name: 'Patterns' })).toHaveAttribute('tabindex', '-1')
  })

  it('gives Notes and Resources the id of the dsa direction', async () => {
    startDsaBackend()
    const user = userEvent.setup()
    renderDsa()

    await user.click(screen.getByRole('tab', { name: 'Notes' }))
    expect(await screen.findByText('Notes panel for dsa-direction')).toBeInTheDocument()
    await user.click(screen.getByRole('tab', { name: 'Resources' }))
    expect(await screen.findByText('Resources panel for dsa-direction')).toBeInTheDocument()
    expect(within(screen.getByRole('tabpanel', { name: 'Resources' })).queryByText(/Notes panel/)).toBeNull()
  })
})
