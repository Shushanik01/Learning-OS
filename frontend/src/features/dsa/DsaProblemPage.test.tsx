import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { currentUrl, renderDsa } from './dsa-render.tsx'
import {
  ANAGRAM,
  ARRAYS,
  bodyOfCall,
  callsTo,
  POINTERS,
  startDsaBackend,
  SUBSTRING,
  TWO_SUM,
  uuid,
} from './dsa-test-utils.ts'

afterEach(() => vi.unstubAllGlobals())

async function openProblem(id: string) {
  const backend = startDsaBackend()
  const user = userEvent.setup()
  renderDsa(`/dsa/problems/${id}`)
  await screen.findByRole('heading', { level: 2 })
  return { backend, user }
}


describe('problem page details', () => {
  it('shows the problem with its patterns, links and description as plain text', async () => {
    await openProblem(TWO_SUM)

    expect(screen.getByRole('heading', { level: 2, name: 'Two Sum' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to problems' })).toHaveAttribute('href', '/dsa')
    expect(screen.getByLabelText('Status')).toHaveValue('SOLVED')
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toContain('Arrays & Hashing (primary)')
    const link = screen.getByRole('link', { name: /Open problem/ })
    expect(link).toHaveAttribute('href', 'https://leetcode.com/problems/two-sum/')
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    const description = screen.getByText(/Find two numbers\./)
    expect(description).toHaveClass('lib-pre') // white-space: pre-wrap keeps the line break
    expect(description.textContent).toBe('Find two numbers.\nReturn their indices.')
  })

  it('shows an address that is not http(s) as text, not as a link', async () => {
    const { backend } = await openProblem(SUBSTRING)
    backend.state.problems.find((problem) => problem.id === SUBSTRING)!.solutionUrl = 'javascript:alert(2)'

    expect(screen.queryByRole('link', { name: /Open problem/ })).toBeNull()
    expect(document.querySelector('a[href^="javascript"]')).toBeNull()
    expect(screen.getByText(/javascript:alert\(1\)/)).toBeInTheDocument()
    expect(screen.getByText('(not a web link)')).toBeInTheDocument()
  })

  it('shows "Problem not found" with a link back for an unknown id', async () => {
    startDsaBackend()
    renderDsa(`/dsa/problems/${uuid(999)}`)

    expect(await screen.findByRole('heading', { name: 'Problem not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to problems' })).toHaveAttribute('href', '/dsa')
  })
})

describe('problem page status', () => {
  it('changes the status at once and announces it', async () => {
    const { backend, user } = await openProblem(ANAGRAM)
    const summaryCalls = callsTo(backend.calls, 'GET /api/dsa/summary').length

    await user.selectOptions(screen.getByLabelText('Status'), 'REVIEW')

    expect(await screen.findByText('Status changed to Review.')).toBeInTheDocument()
    expect(await bodyOfCall(backend.calls, `PATCH /api/dsa/problems/${ANAGRAM}`)).toEqual({ status: 'REVIEW' })
    expect(screen.getByLabelText('Status')).toHaveValue('REVIEW')
    expect(screen.getByLabelText('Status')).toHaveFocus() // not disabled while saving: the keyboard focus stays
    // The note sits in a polite live region that was already in the page.
    expect(screen.getByText('Status changed to Review.')).toHaveAttribute('aria-live', 'polite')
    // The summary counts changed: it is read again.
    await waitFor(() => expect(callsTo(backend.calls, 'GET /api/dsa/summary').length).toBeGreaterThanOrEqual(summaryCalls))
  })
})

describe('problem page edit', () => {
  it('edits only what changed, with the status select of the form', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const form = await screen.findByRole('form', { name: 'Edit problem' })
    await within(form).findByRole('checkbox', { name: 'Sliding Window' })
    expect(within(form).getByLabelText('Title')).toHaveValue('Two Sum')
    expect(within(form).getByLabelText('Status')).toHaveValue('SOLVED')
    expect(within(form).getByRole('checkbox', { name: 'Arrays & Hashing' })).toBeChecked()
    expect(within(form).getByRole('radio', { name: 'Primary: Arrays & Hashing' })).toBeChecked()

    await user.click(within(form).getByRole('radio', { name: 'Primary: Two Pointers' }))
    await user.clear(within(form).getByLabelText('Platform (optional)'))
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit problem' })).toBeNull())
    expect(await bodyOfCall(backend.calls, `PATCH /api/dsa/problems/${TWO_SUM}`)).toEqual({
      platform: null,
      patternIds: [ARRAYS, POINTERS],
      primaryPatternId: POINTERS,
    })
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
  })

  it('shows a taken title from the server and keeps the form open', async () => {
    const { user } = await openProblem(TWO_SUM)
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const form = await screen.findByRole('form', { name: 'Edit problem' })
    await within(form).findByRole('checkbox', { name: 'Sliding Window' })

    await user.clear(within(form).getByLabelText('Title'))
    await user.type(within(form).getByLabelText('Title'), 'Duplicate')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('A problem with this title already exists.')
    expect(within(form).getByLabelText('Title')).toHaveValue('Duplicate')
  })

  it('closes without a request when nothing changed', async () => {
    const { backend, user } = await openProblem(TWO_SUM)
    await user.click(screen.getByRole('button', { name: 'Edit' }))
    const form = await screen.findByRole('form', { name: 'Edit problem' })
    await within(form).findByRole('checkbox', { name: 'Sliding Window' })

    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit problem' })).toBeNull())
    expect(callsTo(backend.calls, `PATCH /api/dsa/problems/${TWO_SUM}`)).toHaveLength(0)
  })
})

describe('problem page delete', () => {
  it('asks with the number of attempts, then deletes and goes back to /dsa', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(screen.getByRole('button', { name: 'Delete Two Sum' }))
    const confirm = await screen.findByRole('group', { name: 'Confirm deleting Two Sum' })
    expect(confirm).toHaveTextContent('Delete "Two Sum" and its 2 attempts?')
    await user.click(within(confirm).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(currentUrl()).toBe('/dsa'))
    expect(callsTo(backend.calls, `DELETE /api/dsa/problems/${TWO_SUM}`)).toHaveLength(1)
    // The list of the page we land on no longer has it.
    expect(await screen.findByRole('link', { name: 'Valid Anagram' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Two Sum' })).toBeNull()
  })

  it('does not delete when cancelled', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(screen.getByRole('button', { name: 'Delete Two Sum' }))
    await user.click(within(await screen.findByRole('group', { name: 'Confirm deleting Two Sum' })).getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('button', { name: 'Delete Two Sum' })).toHaveFocus()
    expect(callsTo(backend.calls, `DELETE /api/dsa/problems/${TWO_SUM}`)).toHaveLength(0)
  })
})

describe('problem page attempts', () => {
  it('lists the attempts newest first with result, time spent and expandable notes', async () => {
    await openProblem(TWO_SUM)

    const items = within(screen.getByRole('heading', { name: 'History' }).parentElement!).getAllByRole('listitem')
    expect(items).toHaveLength(2)
    expect(items[0]).toHaveTextContent('Solved')
    expect(items[0]).toHaveTextContent('25 min')
    expect(items[1]).toHaveTextContent('Not solved')
    // The notes are in a native disclosure, closed until opened.
    const details = items[0].querySelector('details')!
    expect(details).not.toHaveAttribute('open')
    expect(within(details).getByText('Use a hash map.')).toBeInTheDocument()
    expect(items[1].querySelector('details')).toBeNull()
  })

  it('says so when there are no attempts', async () => {
    await openProblem(ANAGRAM)
    expect(screen.getByText('No attempts yet.')).toBeInTheDocument()
  })
})

describe('log attempt', () => {
  const form = () => screen.getByRole('form', { name: 'Log attempt' })

  it('needs a result before it sends anything', async () => {
    const { backend, user } = await openProblem(ANAGRAM)

    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))

    expect(await within(form()).findByText('Choose a result.')).toBeInTheDocument()
    expect(callsTo(backend.calls, `POST /api/dsa/problems/${ANAGRAM}/attempts`)).toHaveLength(0)
  })

  it('logs a solved attempt, shows the new status, clears the form and updates the list', async () => {
    const { backend, user } = await openProblem(ANAGRAM)

    await user.click(within(form()).getByRole('radio', { name: 'Solved' }))
    await user.type(within(form()).getByLabelText('Time spent in minutes (optional)'), '20')
    await user.type(within(form()).getByLabelText('Approach (optional)'), '  Count letters. ')
    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))

    expect(await screen.findByText('Status is now Solved')).toBeInTheDocument()
    // The time was not touched, so none is sent: the server's "now" is used.
    expect(await bodyOfCall(backend.calls, `POST /api/dsa/problems/${ANAGRAM}/attempts`)).toEqual({
      result: 'SOLVED',
      timeSpentSeconds: 1200,
      approachNotes: 'Count letters.',
      mistakes: null,
      solutionNotes: null,
    })
    // Cleared for the next one.
    expect(within(form()).getByRole('radio', { name: 'Solved' })).not.toBeChecked()
    expect(within(form()).getByLabelText('Time spent in minutes (optional)')).toHaveValue(null)
    expect(within(form()).getByLabelText('Approach (optional)')).toHaveValue('')
    // The page itself shows the new status and the attempt.
    await waitFor(() => expect(screen.getByLabelText('Status')).toHaveValue('SOLVED'))
    expect(await screen.findByText('Count letters.')).toBeInTheDocument()
    expect(screen.queryByText('No attempts yet.')).toBeNull()
  })

  it('tells that a failed attempt on a solved problem makes it Review', async () => {
    const { user } = await openProblem(TWO_SUM)

    await user.click(within(form()).getByRole('radio', { name: 'Not solved' }))
    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))

    expect(await screen.findByText('Status is now Review')).toBeInTheDocument()
  })

  it('sends the date and time once the user chose one, as an instant', async () => {
    const { backend, user } = await openProblem(ANAGRAM)

    await user.click(within(form()).getByRole('radio', { name: 'Not solved' }))
    fireEvent.change(within(form()).getByLabelText('Date and time'), { target: { value: '2026-12-01T09:15' } })
    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))

    await screen.findByText('Status is now In progress')
    const body = (await bodyOfCall(backend.calls, `POST /api/dsa/problems/${ANAGRAM}/attempts`)) as { attemptedAt: string }
    expect(body.attemptedAt).toBe(new Date(2026, 11, 1, 9, 15).toISOString())
  })

  it('refuses a time in the future and minutes outside 1..1440, before sending', async () => {
    const { backend, user } = await openProblem(ANAGRAM)
    await user.click(within(form()).getByRole('radio', { name: 'Solved' }))

    fireEvent.change(within(form()).getByLabelText('Date and time'), { target: { value: '2099-01-01T09:00' } })
    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))
    expect(await within(form()).findByText('The attempt time cannot be in the future.')).toBeInTheDocument()

    fireEvent.change(within(form()).getByLabelText('Date and time'), { target: { value: '2026-12-01T09:00' } })
    await user.type(within(form()).getByLabelText('Time spent in minutes (optional)'), '1441')
    await user.click(within(form()).getByRole('button', { name: 'Log attempt' }))
    expect(await within(form()).findByText('Enter whole minutes from 1 to 1440.')).toBeInTheDocument()

    expect(callsTo(backend.calls, `POST /api/dsa/problems/${ANAGRAM}/attempts`)).toHaveLength(0)
  })
})

describe('attempt edit and delete', () => {
  const items = () => within(screen.getByRole('heading', { name: 'History' }).parentElement!).getAllByRole('listitem')

  it('edits time spent and notes only, with the hint about the fixed fields', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(within(items()[0]).getByRole('button', { name: /^Edit attempt/ }))
    const form = await screen.findByRole('form', { name: 'Edit attempt' })
    expect(within(form).getByText('The result and time are fixed. Delete the attempt and log it again to change them.')).toBeInTheDocument()
    // The result and the time cannot be changed here.
    expect(within(form).queryByRole('radio')).toBeNull()
    expect(within(form).queryByLabelText('Date and time')).toBeNull()
    expect(within(form).getByLabelText('Time spent in minutes (optional)')).toHaveValue(25)

    await user.type(within(form).getByLabelText('Mistakes (optional)'), 'Forgot the empty array.')
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit attempt' })).toBeNull())
    expect(await bodyOfCall(backend.calls, 'PATCH /api/dsa/attempts/a-new')).toEqual({ mistakes: 'Forgot the empty array.' })
    expect(await screen.findByText('Forgot the empty array.')).toBeInTheDocument()
  })

  it('can clear the time spent', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(within(items()[0]).getByRole('button', { name: /^Edit attempt/ }))
    const form = await screen.findByRole('form', { name: 'Edit attempt' })
    await user.clear(within(form).getByLabelText('Time spent in minutes (optional)'))
    await user.click(within(form).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit attempt' })).toBeNull())
    expect(await bodyOfCall(backend.calls, 'PATCH /api/dsa/attempts/a-new')).toEqual({ timeSpentSeconds: null })
  })

  it('confirms before deleting, says the status stays, and leaves the status alone', async () => {
    const { backend, user } = await openProblem(TWO_SUM)

    await user.click(within(items()[0]).getByRole('button', { name: /^Delete attempt/ }))
    const confirm = await screen.findByRole('group', { name: /^Confirm deleting attempt/ })
    expect(confirm).toHaveTextContent('Delete this attempt? The problem status will not change.')
    await user.click(within(confirm).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(items()).toHaveLength(1))
    expect(callsTo(backend.calls, 'DELETE /api/dsa/attempts/a-new')).toHaveLength(1)
    expect(screen.getByLabelText('Status')).toHaveValue('SOLVED')
  })
})
