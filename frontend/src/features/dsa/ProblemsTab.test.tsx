import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { json } from '../library/test-utils.tsx'
import { currentUrl, renderDsa } from './dsa-render.tsx'
import {
  ARRAYS,
  bodyOfCall,
  callsTo,
  makeProblem,
  POINTERS,
  startDsaBackend,
  uuid,
  WINDOW,
} from './dsa-test-utils.ts'

afterEach(() => vi.unstubAllGlobals())

const listCalls = (backend: ReturnType<typeof startDsaBackend>) => callsTo(backend.calls, 'GET /api/dsa/problems')
const lastQuery = (backend: ReturnType<typeof startDsaBackend>) => listCalls(backend).at(-1)?.url.search

describe('Problems tab list', () => {
  it('shows a row per problem with its badges, patterns, attempts and links', async () => {
    startDsaBackend()
    renderDsa()

    const twoSum = (await screen.findByRole('link', { name: 'Two Sum' })).closest('li')!
    expect(twoSum).toHaveTextContent('Easy')
    expect(twoSum).toHaveTextContent('Solved')
    expect(twoSum).toHaveTextContent('LeetCode')
    expect(twoSum).toHaveTextContent('2 attempts · last: Solved')
    expect(within(twoSum).getByRole('link', { name: 'Two Sum' })).toHaveAttribute('href', expect.stringMatching(/\/dsa\/problems\/00000000-/))

    // The primary pattern comes first and is marked for screen readers.
    const chips = within(twoSum).getAllByRole('listitem').map((item) => item.textContent)
    expect(chips).toEqual(['Arrays & Hashing (primary)', 'Two Pointers'])

    const external = within(twoSum).getByRole('link', { name: /Open problem: Two Sum/ })
    expect(external).toHaveAttribute('href', 'https://leetcode.com/problems/two-sum/')
    expect(external).toHaveAttribute('target', '_blank')
    expect(external).toHaveAttribute('rel', 'noopener noreferrer')

    const anagram = screen.getByRole('link', { name: 'Valid Anagram' }).closest('li')!
    expect(anagram).toHaveTextContent('No attempts yet')
    expect(within(anagram).queryByRole('link', { name: /Open problem/ })).toBeNull()
  })

  it('does not make a link of an address that is not http(s)', async () => {
    startDsaBackend()
    renderDsa()

    const row = (await screen.findByRole('link', { name: /Longest Substring/ })).closest('li')!
    expect(within(row).queryByRole('link', { name: /Open problem/ })).toBeNull()
    expect(document.querySelector('a[href^="javascript"]')).toBeNull()
  })

  it('says so when there are no problems, and when the filters match none', async () => {
    startDsaBackend({ problems: [] })
    const user = userEvent.setup()
    renderDsa()

    expect(await screen.findByText('No problems yet. Add the first one.')).toBeInTheDocument()
    await user.selectOptions(screen.getByLabelText('Status'), 'REVIEW')
    expect(await screen.findByText('No problems match these filters.')).toBeInTheDocument()
  })

  it('pages the list with the shared Pagination, kept in the URL', async () => {
    const many = Array.from({ length: 21 }, (_, index) => makeProblem({ id: uuid(400 + index), title: `Problem ${String(index).padStart(2, '0')}` }))
    const backend = startDsaBackend({ problems: many })
    const user = userEvent.setup()
    renderDsa()

    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    expect(screen.getByText('21 problems')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    expect(await screen.findByText('Page 2 of 2')).toBeInTheDocument()
    expect(currentUrl()).toBe('/dsa?page=2')
    expect(lastQuery(backend)).toContain('page=2')
    expect(screen.getByRole('link', { name: 'Problem 20' })).toBeInTheDocument()
  })

  it('moves back to the last page when the URL asks for one that does not exist', async () => {
    startDsaBackend()
    renderDsa('/dsa?page=9')

    expect(await screen.findByRole('link', { name: 'Two Sum' })).toBeInTheDocument()
    await waitFor(() => expect(currentUrl()).toBe('/dsa'))
  })

  it('shows the error with Try again when the list fails', async () => {
    startDsaBackend({ problemsResponse: () => json(400, { statusCode: 400, code: 'VALIDATION_FAILED', message: 'Bad query', requestId: 'r1' }) })
    renderDsa()

    expect(await screen.findByRole('alert')).toHaveTextContent('Bad query')
  })
})

describe('Problems tab filters and the URL', () => {
  it('sends the filters of the URL to the server', async () => {
    const backend = startDsaBackend()
    renderDsa(`/dsa?patternId=${ARRAYS}&status=SOLVED&difficulty=EASY&search=two`)

    expect(await screen.findByRole('link', { name: 'Two Sum' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Valid Anagram' })).toBeNull()
    const query = new URLSearchParams(lastQuery(backend))
    expect(Object.fromEntries(query)).toEqual({
      patternId: ARRAYS,
      status: 'SOLVED',
      difficulty: 'EASY',
      search: 'two',
      page: '1',
      pageSize: '20',
    })
    expect(screen.getByLabelText('Pattern')).toHaveValue(ARRAYS)
    expect(screen.getByLabelText('Status')).toHaveValue('SOLVED')
    expect(screen.getByLabelText('Difficulty')).toHaveValue('EASY')
    expect(screen.getByLabelText('Search')).toHaveValue('two')
  })

  it('writes a changed filter to the URL, asks the server again and starts at page 1', async () => {
    const many = Array.from({ length: 21 }, (_, index) => makeProblem({ id: uuid(400 + index), title: `Problem ${index}`, difficulty: index < 3 ? 'HARD' : 'EASY' }))
    const backend = startDsaBackend({ problems: many })
    const user = userEvent.setup()
    renderDsa('/dsa?page=2')
    await screen.findByText('Page 2 of 2')

    await user.selectOptions(screen.getByLabelText('Difficulty'), 'HARD')

    expect(currentUrl()).toBe('/dsa?difficulty=HARD')
    // Only the three hard problems are left, and the page number is gone.
    expect(await screen.findByText('3 problems')).toBeInTheDocument()
    expect(screen.queryByText(/Page 2/)).toBeNull()
    expect(new URLSearchParams(lastQuery(backend)).get('difficulty')).toBe('HARD')
    expect(new URLSearchParams(lastQuery(backend)).get('page')).toBe('1')
  })

  it('leaves out a filter that is cleared again', async () => {
    startDsaBackend()
    const user = userEvent.setup()
    renderDsa()
    await screen.findByRole('link', { name: 'Two Sum' })

    await user.selectOptions(screen.getByLabelText('Status'), 'IN_PROGRESS')
    expect(currentUrl()).toBe('/dsa?status=IN_PROGRESS')
    expect(await screen.findByRole('link', { name: /Longest Substring/ })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Two Sum' })).toBeNull()

    await user.selectOptions(screen.getByLabelText('Status'), '')
    expect(currentUrl()).toBe('/dsa')
    expect(await screen.findByRole('link', { name: 'Two Sum' })).toBeInTheDocument()
  })

  it('writes the search to the URL after the typing stops', async () => {
    const backend = startDsaBackend()
    const user = userEvent.setup()
    renderDsa()
    await screen.findByRole('link', { name: 'Two Sum' })
    const before = listCalls(backend).length

    await user.type(screen.getByLabelText('Search'), 'anagram')

    await waitFor(() => expect(currentUrl()).toBe('/dsa?search=anagram'))
    // One request for the whole word, not one per key.
    await waitFor(() => expect(lastQuery(backend)).toContain('search=anagram'))
    expect(listCalls(backend).length).toBe(before + 1)
    expect(await screen.findByRole('link', { name: 'Valid Anagram' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Two Sum' })).toBeNull()
  })

  it('ignores unreadable values in the URL instead of sending them', async () => {
    const backend = startDsaBackend()
    renderDsa('/dsa?patternId=not-a-uuid&status=BOGUS&difficulty=nope&page=-3')

    expect(await screen.findByRole('link', { name: 'Two Sum' })).toBeInTheDocument()
    expect(Object.fromEntries(new URLSearchParams(lastQuery(backend)))).toEqual({ page: '1', pageSize: '20' })
  })
})

describe('Add problem form', () => {
  async function openForm() {
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Add problem' }))
    const form = await screen.findByRole('form', { name: 'Add problem' })
    // The patterns arrive with their own request.
    await within(form).findByRole('checkbox', { name: 'Arrays & Hashing' })
    return { user, form }
  }

  it('makes the first checked pattern primary and moves it when the primary is unchecked', async () => {
    startDsaBackend()
    renderDsa()
    const { user, form } = await openForm()

    const radio = (name: string) => within(form).getByRole('radio', { name: `Primary: ${name}` })
    // Nothing checked: no radio can be chosen.
    expect(radio('Arrays & Hashing')).toBeDisabled()

    await user.click(within(form).getByRole('checkbox', { name: 'Two Pointers' }))
    expect(radio('Two Pointers')).toBeChecked()
    await user.click(within(form).getByRole('checkbox', { name: 'Arrays & Hashing' }))
    await user.click(within(form).getByRole('checkbox', { name: 'Sliding Window' }))
    expect(radio('Two Pointers')).toBeChecked()

    await user.click(radio('Sliding Window'))
    expect(radio('Sliding Window')).toBeChecked()
    expect(radio('Two Pointers')).not.toBeChecked()

    // Unchecking the primary hands it to the first pattern (in list order) that is still checked.
    await user.click(within(form).getByRole('checkbox', { name: 'Sliding Window' }))
    expect(radio('Arrays & Hashing')).toBeChecked()
    expect(radio('Sliding Window')).toBeDisabled()
  })

  it('checks the client rules before sending anything', async () => {
    const backend = startDsaBackend()
    renderDsa()
    const { user, form } = await openForm()

    await user.click(within(form).getByRole('button', { name: 'Add problem' }))

    expect(await within(form).findByText('Title is required.')).toBeInTheDocument()
    expect(within(form).getByText('Pick at least one pattern.')).toBeInTheDocument()
    expect(within(form).getByLabelText('Title')).toHaveFocus()
    expect(within(form).getByLabelText('Title')).toHaveAttribute('aria-invalid', 'true')

    await user.type(within(form).getByLabelText('Title'), 'Valid Parentheses')
    await user.click(within(form).getByRole('checkbox', { name: 'Arrays & Hashing' }))
    await user.type(within(form).getByLabelText('Problem URL (optional)'), 'javascript:alert(1)')
    await user.click(within(form).getByRole('button', { name: 'Add problem' }))

    expect(await within(form).findByText(/starts with http/)).toBeInTheDocument()
    expect(callsTo(backend.calls, 'POST /api/dsa/problems')).toHaveLength(0)
  })

  it('shows the server answer for a title that is taken', async () => {
    startDsaBackend()
    renderDsa()
    const { user, form } = await openForm()

    await user.type(within(form).getByLabelText('Title'), 'Duplicate')
    await user.click(within(form).getByRole('checkbox', { name: 'Arrays & Hashing' }))
    await user.click(within(form).getByRole('button', { name: 'Add problem' }))

    expect(await within(form).findByRole('alert')).toHaveTextContent('A problem with this title already exists.')
    // The form stays open with what was typed.
    expect(within(form).getByLabelText('Title')).toHaveValue('Duplicate')
  })

  it('creates the problem, refreshes the list and the summary, and closes the form', async () => {
    const backend = startDsaBackend()
    renderDsa()
    const { user, form } = await openForm()
    const summaryCalls = callsTo(backend.calls, 'GET /api/dsa/summary').length
    const patternCalls = callsTo(backend.calls, 'GET /api/dsa/patterns').length

    await user.type(within(form).getByLabelText('Title'), '  Valid Parentheses ')
    await user.selectOptions(within(form).getByLabelText('Difficulty'), 'MEDIUM')
    await user.type(within(form).getByLabelText('Platform (optional)'), 'LeetCode')
    await user.click(within(form).getByRole('checkbox', { name: 'Sliding Window' }))
    await user.click(within(form).getByRole('checkbox', { name: 'Two Pointers' }))
    await user.click(within(form).getByRole('radio', { name: 'Primary: Two Pointers' }))
    await user.click(within(form).getByRole('button', { name: 'Add problem' }))

    expect(await screen.findByRole('link', { name: 'Valid Parentheses' })).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Add problem' })).toBeNull()
    expect(screen.getByText('Added "Valid Parentheses".')).toBeInTheDocument()
    expect(await bodyOfCall(backend.calls, 'POST /api/dsa/problems')).toEqual({
      title: 'Valid Parentheses',
      difficulty: 'MEDIUM',
      platform: 'LeetCode',
      patternIds: [POINTERS, WINDOW],
      primaryPatternId: POINTERS,
    })
    // The summary and the pattern counts changed too.
    await waitFor(() => expect(callsTo(backend.calls, 'GET /api/dsa/summary').length).toBeGreaterThan(summaryCalls))
    await waitFor(() => expect(callsTo(backend.calls, 'GET /api/dsa/patterns').length).toBeGreaterThan(patternCalls))
    // Focus returns to the button that opened the form.
    expect(screen.getByRole('button', { name: 'Add problem' })).toHaveFocus()
  })

  it('starts with the pattern the list is filtered by', async () => {
    startDsaBackend()
    renderDsa(`/dsa?patternId=${WINDOW}`)
    const { form } = await openForm()

    expect(within(form).getByRole('checkbox', { name: 'Sliding Window' })).toBeChecked()
    expect(within(form).getByRole('radio', { name: 'Primary: Sliding Window' })).toBeChecked()
    expect(within(form).getByRole('checkbox', { name: 'Arrays & Hashing' })).not.toBeChecked()
  })

  it('offers the platforms as suggestions', async () => {
    startDsaBackend()
    renderDsa()
    const { form } = await openForm()

    const list = within(form).getByLabelText('Platform (optional)').getAttribute('list')!
    const options = [...document.querySelectorAll(`datalist#${CSS.escape(list)} option`)].map((option) => option.getAttribute('value'))
    expect(options).toEqual(['LeetCode', 'NeetCode', 'HackerRank', 'Codeforces', 'AtCoder', 'GeeksforGeeks'])
    // A new problem has no status field: it always starts as Not started.
    expect(within(form).queryByLabelText('Status')).toBeNull()
  })
})
