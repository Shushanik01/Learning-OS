import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentUrl, renderDsa } from './dsa-render.tsx'
import { ARRAYS, bodyOfCall, callsTo, makeProblem, startDsaBackend, uuid, WINDOW } from './dsa-test-utils.ts'

afterEach(() => vi.unstubAllGlobals())

const names = () => screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent).filter((text) => text !== 'Patterns')

async function openPatterns(options: Parameters<typeof startDsaBackend>[0] = {}) {
  const backend = startDsaBackend(options)
  const user = userEvent.setup()
  renderDsa('/dsa?tab=patterns')
  await screen.findByRole('heading', { name: 'Arrays & Hashing' })
  return { backend, user }
}

const row = (name: string) => screen.getByRole('heading', { name }).closest('li')!

describe('Patterns tab rows', () => {
  it('shows each pattern with its progress, to-review count and description', async () => {
    const problems = [
      makeProblem({ id: uuid(1001), title: 'A', status: 'SOLVED', patternIds: [ARRAYS] }),
      makeProblem({ id: uuid(1002), title: 'B', status: 'REVIEW', patternIds: [ARRAYS, WINDOW] }),
      makeProblem({ id: uuid(1003), title: 'C', status: 'NOT_STARTED', patternIds: [ARRAYS] }),
    ]
    await openPatterns({ problems })

    const arrays = row('Arrays & Hashing')
    expect(arrays).toHaveTextContent('2 / 3 solved')
    expect(arrays).toHaveTextContent('1 to review')
    expect(arrays).toHaveTextContent('Hash maps and sets.')
    expect(within(arrays).getByRole('progressbar', { name: 'Solved problems in Arrays & Hashing' })).toHaveAttribute('value', '2')
    // A pattern without problems has nothing to review: that line is left out.
    expect(row('Two Pointers')).toHaveTextContent('0 / 0 solved')
    expect(row('Two Pointers')).not.toHaveTextContent('to review')
  })

  it('opens the Problems tab filtered by the pattern', async () => {
    const { backend, user } = await openPatterns()

    await user.click(within(row('Arrays & Hashing')).getByRole('link', { name: 'Problems of Arrays & Hashing' }))

    expect(currentUrl()).toBe(`/dsa?patternId=${ARRAYS}`)
    expect(screen.getByRole('tab', { name: 'Problems' })).toHaveAttribute('aria-selected', 'true')
    // The link's tab is gone, so focus must land on the Problems tab, not on the page body.
    expect(screen.getByRole('tab', { name: 'Problems' })).toHaveFocus()
    expect(await screen.findByRole('link', { name: 'Valid Anagram' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /Longest Substring/ })).toBeNull()
    expect(callsTo(backend.calls, 'GET /api/dsa/problems').at(-1)?.url.searchParams.get('patternId')).toBe(ARRAYS)
  })

  it('starts a session on the pattern topic', async () => {
    const { backend, user } = await openPatterns()

    await user.click(within(row('Two Pointers')).getByRole('button', { name: 'Start session on Two Pointers' }))

    await waitFor(() => expect(callsTo(backend.calls, 'POST /api/learning-sessions/start')).toHaveLength(1))
    expect(await bodyOfCall(backend.calls, 'POST /api/learning-sessions/start')).toEqual({
      directionId: 'dsa-direction',
      topicId: 'topic-pointers',
    })
  })
})

describe('Patterns tab Up and Down', () => {
  it('moves a pattern with the topic move route and shows the new order', async () => {
    const { backend, user } = await openPatterns()
    expect(names()).toEqual(['Arrays & Hashing', 'Two Pointers', 'Sliding Window'])

    await user.click(screen.getByRole('button', { name: 'Move Two Pointers up' }))

    await waitFor(() => expect(names()).toEqual(['Two Pointers', 'Arrays & Hashing', 'Sliding Window']))
    expect(callsTo(backend.calls, 'POST /api/topics/topic-pointers/move')).toHaveLength(1)
    // A pattern stays at the top level: the parent is always null.
    expect(await bodyOfCall(backend.calls, 'POST /api/topics/topic-pointers/move')).toEqual({ parentTopicId: null, position: 0 })
  })

  it('keeps the keyboard focus on the button that was pressed, and moves down too', async () => {
    const { backend, user } = await openPatterns()

    await user.click(screen.getByRole('button', { name: 'Move Arrays & Hashing down' }))

    await waitFor(() => expect(names()).toEqual(['Two Pointers', 'Arrays & Hashing', 'Sliding Window']))
    expect(await bodyOfCall(backend.calls, 'POST /api/topics/topic-arrays/move')).toEqual({ parentTopicId: null, position: 1 })
    await waitFor(() => expect(screen.getByRole('button', { name: 'Move Arrays & Hashing down' })).toHaveFocus())
  })

  it('has no Up on the first pattern and no Down on the last', async () => {
    await openPatterns()

    expect(screen.getByRole('button', { name: 'Move Arrays & Hashing up' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Sliding Window down' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Move Two Pointers up' })).toBeEnabled()
  })
})

describe('Patterns tab add and rename', () => {
  it('adds a pattern at the end', async () => {
    const { backend, user } = await openPatterns()

    await user.click(screen.getByRole('button', { name: 'Add pattern' }))
    const form = await screen.findByRole('form', { name: 'Add pattern' })
    await user.click(within(form).getByRole('button', { name: 'Add pattern' }))
    expect(await within(form).findByText('Name is required.')).toBeInTheDocument()
    expect(callsTo(backend.calls, 'POST /api/dsa/patterns')).toHaveLength(0)

    await user.type(within(form).getByLabelText('Name'), '  Monotonic Stack ')
    await user.type(within(form).getByLabelText('Description (optional)'), 'Next greater element.')
    await user.click(within(form).getByRole('button', { name: 'Add pattern' }))

    expect(await screen.findByRole('heading', { name: 'Monotonic Stack' })).toBeInTheDocument()
    expect(names().at(-1)).toBe('Monotonic Stack')
    expect(screen.getByText('Added pattern "Monotonic Stack".')).toBeInTheDocument()
    expect(await bodyOfCall(backend.calls, 'POST /api/dsa/patterns')).toEqual({
      name: 'Monotonic Stack',
      description: 'Next greater element.',
    })
    expect(screen.getByRole('button', { name: 'Add pattern' })).toHaveFocus()
  })

  it('renames a pattern through the topic route and sends only what changed', async () => {
    const { backend, user } = await openPatterns()

    await user.click(screen.getByRole('button', { name: 'Edit Two Pointers' }))
    const form = await screen.findByRole('form', { name: 'Edit Two Pointers' })
    const name = within(form).getByLabelText('Name')
    expect(name).toHaveValue('Two Pointers')
    await user.clear(name)
    await user.type(name, 'Two-pointer technique')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    expect(await screen.findByRole('heading', { name: 'Two-pointer technique' })).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: /Edit/ })).toBeNull()
    expect(await bodyOfCall(backend.calls, 'PATCH /api/topics/topic-pointers')).toEqual({ name: 'Two-pointer technique' })
    // The Edit button gets the focus back.
    expect(screen.getByRole('button', { name: 'Edit Two-pointer technique' })).toHaveFocus()
  })

  it('closes the edit form without a request when nothing changed', async () => {
    const { backend, user } = await openPatterns()

    await user.click(screen.getByRole('button', { name: 'Edit Arrays & Hashing' }))
    await user.click(within(await screen.findByRole('form', { name: 'Edit Arrays & Hashing' })).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: /Edit/ })).toBeNull())
    expect(callsTo(backend.calls, 'PATCH /api/topics/topic-arrays')).toHaveLength(0)
  })
})

describe('Patterns tab Delete', () => {
  it('is unavailable, with its reason, while the pattern has problems', async () => {
    const { backend, user } = await openPatterns()

    const button = within(row('Arrays & Hashing')).getByRole('button', { name: 'Delete Arrays & Hashing' })
    expect(button).toHaveAttribute('aria-disabled', 'true')
    expect(button).toHaveAccessibleDescription('Move or delete its problems first')
    // aria-disabled keeps it focusable, so its reason can be heard.
    button.focus()
    expect(button).toHaveFocus()

    await user.click(button)
    expect(screen.queryByRole('group', { name: /Confirm deleting/ })).toBeNull()
    expect(callsTo(backend.calls, 'DELETE /api/topics/topic-arrays')).toHaveLength(0)
  })

  it('asks first, then deletes a pattern without problems', async () => {
    const { backend, user } = await openPatterns({ problems: [makeProblem({ id: uuid(1001), title: 'Only', patternIds: [ARRAYS] })] })

    await user.click(within(row('Two Pointers')).getByRole('button', { name: 'Delete Two Pointers' }))
    const confirm = await screen.findByRole('group', { name: 'Confirm deleting Two Pointers' })
    expect(confirm).toHaveTextContent('Delete the pattern "Two Pointers"?')
    await user.click(within(confirm).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Two Pointers' })).toBeNull())
    expect(callsTo(backend.calls, 'DELETE /api/topics/topic-pointers')).toHaveLength(1)
  })

  it('shows the server refusal when the pattern got a problem meanwhile, and refreshes the counts', async () => {
    const { backend, user } = await openPatterns({
      problems: [makeProblem({ id: uuid(1001), title: 'Only', patternIds: [ARRAYS] })],
    })
    await user.click(within(row('Two Pointers')).getByRole('button', { name: 'Delete Two Pointers' }))
    // Another tab links a problem to the pattern after this page loaded its counts.
    backend.state.problems.push(makeProblem({ id: uuid(1002), title: 'Late', patternIds: [uuid(2)] }))

    await user.click(within(await screen.findByRole('group', { name: 'Confirm deleting Two Pointers' })).getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText(/still has problems/)).toBeInTheDocument()
    // The counts were re-read, so Delete is now blocked with its reason.
    await waitFor(() => expect(row('Two Pointers')).toHaveTextContent('0 / 1 solved'))
  })
})
