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
import { NotesPage } from './NotesPage.tsx'
import { NotesPanel } from './NotesPanel.tsx'

const summary = {
  id: 'n1',
  title: 'Binary search notes',
  noteType: 'TECHNICAL',
  contentFormat: 'MARKDOWN',
  excerpt: 'Halve the range every step',
  createdAt: '2026-03-01T10:00:00.000Z',
  updatedAt: '2026-03-02T10:00:00.000Z',
  directions: [{ id: 'd1', name: 'Software Engineering', slug: 'software-engineering', color: null }],
  topics: [{ id: 't2', name: 'Arrays', directionId: 'd1' }],
  tags: [{ id: 'tag1', name: 'Algorithms', color: '#336699' }],
  fileCount: 0,
}

const fullNote = (content: string | null) => ({ ...summary, excerpt: undefined, content })

const page = (items: unknown[], total = items.length) => ({ items, total, page: 1, pageSize: 10 })

/** The routes every notes screen needs; tests add or override what they care about. */
const baseRoutes = (overrides: Record<string, (request: Request) => Response> = {}) => ({
  'GET /api/notes': () => json(200, page([summary])),
  'GET /api/tags': () => json(200, TAGS),
  'GET /api/learning-directions': () => json(200, DIRECTIONS),
  'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
  // An expanded note lists its files.
  'GET /api/notes/:id/files': () => json(200, []),
  ...overrides,
})

afterEach(() => vi.unstubAllGlobals())

describe('NotesPanel', () => {
  it('lists the notes of the direction with the directionId filter', async () => {
    const calls = fakeServer(baseRoutes())
    renderSignedIn(<NotesPanel directionId="d1" />)

    expect(await screen.findByRole('button', { name: 'Binary search notes' })).toBeInTheDocument()
    // Scoped to the note: the same words are also options of the filters.
    const item = within(screen.getByRole('article'))
    expect(item.getByText('Technical')).toBeInTheDocument()
    expect(item.getByText('Halve the range every step')).toBeInTheDocument()
    expect(item.getByText('Algorithms')).toBeInTheDocument()
    expect(item.getByText('Direction: Software Engineering')).toBeInTheDocument()
    expect(item.getByText('Topic: Arrays')).toBeInTheDocument()
    expect(screen.getByText('Page 1 of 1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'All notes' })).toHaveAttribute('href', '/notes')

    const list = calls.find((call) => call.key === 'GET /api/notes')
    expect(list?.url.searchParams.get('directionId')).toBe('d1')
    expect(list?.url.searchParams.get('pageSize')).toBe('10')
    // Empty filters are left out instead of being sent as empty values.
    expect(list?.url.searchParams.has('search')).toBe(false)
    expect(list?.url.searchParams.has('tagId')).toBe(false)
  })

  it('sends the search text only after the debounce', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await screen.findByRole('button', { name: 'Binary search notes' })

    await user.type(screen.getByRole('searchbox', { name: 'Search notes' }), 'react')
    const searchCalls = () => calls.filter((call) => call.url.searchParams.get('search') === 'react')
    expect(searchCalls()).toHaveLength(0)

    await waitFor(() => expect(searchCalls()).toHaveLength(1))
    // One request for the whole word, not one per key.
    expect(calls.filter((call) => call.url.searchParams.has('search'))).toHaveLength(1)
  })

  it('sends the chosen filters and sort', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await screen.findByRole('button', { name: 'Binary search notes' })

    await user.selectOptions(screen.getByLabelText('Note type'), 'INTERVIEW')
    await user.selectOptions(screen.getByLabelText('Tag'), 'tag1')
    await screen.findByRole('option', { name: /Arrays/ }) // the topic list has loaded
    await user.selectOptions(screen.getByLabelText('Topic'), 't2')
    await user.selectOptions(screen.getByLabelText('Sort by'), 'title')

    await waitFor(() => {
      const last = calls.filter((call) => call.key === 'GET /api/notes').at(-1)
      expect(Object.fromEntries(last!.url.searchParams)).toMatchObject({
        directionId: 'd1',
        noteType: 'INTERVIEW',
        tagId: 'tag1',
        topicId: 't2',
        sort: 'title',
        order: 'asc',
        page: '1',
      })
    })
  })

  it('moves between pages', async () => {
    const calls = fakeServer(
      baseRoutes({ 'GET /api/notes': () => json(200, { items: [summary], total: 25, page: 1, pageSize: 10 }) }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)

    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Next' }))

    await waitFor(() => expect(calls.some((call) => call.url.searchParams.get('page') === '2')).toBe(true))
  })

  it('creates a note linked to the direction, with chosen topics and tags, and the CSRF header', async () => {
    const calls = fakeServer(
      baseRoutes({ 'POST /api/notes': () => json(201, fullNote('Body')) }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await screen.findByRole('button', { name: 'Binary search notes' })

    await user.click(screen.getByRole('button', { name: 'New note' }))
    const form = screen.getByRole('form', { name: 'New note' })
    expect(await within(form).findByRole('checkbox', { name: 'Software Engineering' })).toBeChecked()
    expect(within(form).getByRole('checkbox', { name: 'AI Engineering' })).not.toBeChecked()

    await user.type(within(form).getByLabelText('Title'), '  Two pointers  ')
    await user.type(within(form).getByLabelText('Content'), 'Body')
    await user.click(await within(form).findByRole('checkbox', { name: 'Arrays' }))
    await user.click(await within(form).findByRole('checkbox', { name: 'Algorithms' }))
    await user.click(within(form).getByRole('button', { name: 'Create note' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/notes')).toBe(true))
    const post = calls.find((call) => call.key === 'POST /api/notes')!
    expect(post.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    expect(await post.request.clone().json()).toEqual({
      title: 'Two pointers',
      content: 'Body',
      noteType: 'GENERAL',
      contentFormat: 'MARKDOWN',
      directionIds: ['d1'],
      topicIds: ['t2'],
      tagIds: ['tag1'],
    })
    // The form closes after saving.
    await waitFor(() => expect(screen.queryByRole('form', { name: 'New note' })).not.toBeInTheDocument())
  })

  it('does not link topics of a direction that was unchecked', async () => {
    const calls = fakeServer(baseRoutes({ 'POST /api/notes': () => json(201, fullNote(null)) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'New note' }))
    const form = screen.getByRole('form', { name: 'New note' })

    await user.click(await within(form).findByRole('checkbox', { name: 'Arrays' }))
    await user.click(within(form).getByRole('checkbox', { name: 'Software Engineering' }))
    expect(within(form).queryByRole('checkbox', { name: 'Arrays' })).not.toBeInTheDocument()
    await user.type(within(form).getByLabelText('Title'), 'Loose note')
    await user.click(within(form).getByRole('button', { name: 'Create note' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/notes')).toBe(true))
    const body = await calls.find((call) => call.key === 'POST /api/notes')!.request.clone().json()
    expect(body).toMatchObject({ directionIds: [], topicIds: [] })
  })

  it('requires a title and shows server validation errors', async () => {
    let answer = 400
    const calls = fakeServer(
      baseRoutes({
        'POST /api/notes': () =>
          json(answer, {
            statusCode: 400,
            code: 'VALIDATION_FAILED',
            message: 'Validation failed',
            errors: ['title: too long'],
            requestId: 'r1',
          }),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'New note' }))
    const form = screen.getByRole('form', { name: 'New note' })

    await user.type(within(form).getByLabelText('Title'), '   ')
    await user.click(within(form).getByRole('button', { name: 'Create note' }))
    expect(await within(form).findByText('Title is required.')).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'POST /api/notes')).toBe(false)

    await user.type(within(form).getByLabelText('Title'), 'Something')
    answer = 400
    await user.click(within(form).getByRole('button', { name: 'Create note' }))
    expect(await within(form).findByText('title: too long')).toBeInTheDocument()
    expect(within(form).getByRole('button', { name: 'Create note' })).toBeEnabled()
  })

  it('shows the note content as text, never as HTML', async () => {
    const hostile = '<script>window.hacked = true</script><img src=x onerror="window.hacked = true"><b>bold</b>'
    fakeServer(baseRoutes({ 'GET /api/notes/n1': () => json(200, fullNote(hostile)) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)

    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))

    const content = await screen.findByText(hostile)
    expect(content.tagName).toBe('P')
    expect(content.querySelector('script, img, b')).toBeNull()
    expect(content).toHaveClass('lib-pre')
  })

  it('asks for confirmation before deleting, then sends DELETE', async () => {
    const calls = fakeServer(
      baseRoutes({
        'GET /api/notes/n1': () => json(200, fullNote('text')),
        'DELETE /api/notes/n1': () => emptyResponse(),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))

    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))
    expect(screen.getByText(/This cannot be undone/)).toBeInTheDocument()
    expect(calls.some((call) => call.key === 'DELETE /api/notes/n1')).toBe(false)

    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'DELETE /api/notes/n1')).toBe(true))
    const del = calls.find((call) => call.key === 'DELETE /api/notes/n1')!
    expect(del.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
  })

  it('can cancel the deletion', async () => {
    const calls = fakeServer(baseRoutes({ 'GET /api/notes/n1': () => json(200, fullNote('text')) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(screen.queryByText(/This cannot be undone/)).not.toBeInTheDocument()
    expect(calls.some((call) => call.request.method === 'DELETE')).toBe(false)
  })

  it('explains a 409 when the note still has files', async () => {
    fakeServer(
      baseRoutes({
        'GET /api/notes/n1': () => json(200, fullNote('text')),
        'DELETE /api/notes/n1': () =>
          json(409, { statusCode: 409, code: 'CONFLICT', message: 'Note has files', requestId: 'r2' }),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/still has files attached/)
    expect(screen.getByRole('button', { name: 'Yes, delete' })).toBeEnabled()
  })

  it('says so when a note was already deleted elsewhere', async () => {
    fakeServer(
      baseRoutes({
        'GET /api/notes/n1': () => json(200, fullNote('text')),
        'DELETE /api/notes/n1': () => json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Note not found' }),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/no longer exists/)
  })

  it('edits a note and sends the full link sets', async () => {
    const calls = fakeServer(
      baseRoutes({
        'GET /api/notes/n1': () => json(200, fullNote('old text')),
        'PATCH /api/notes/n1': () => json(200, fullNote('new text')),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Edit' }))

    const form = screen.getByRole('form', { name: 'Edit note' })
    const content = within(form).getByLabelText('Content')
    expect(content).toHaveValue('old text')
    await user.clear(content)
    await user.type(content, 'new text')
    await user.click(within(form).getByRole('button', { name: 'Save note' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'PATCH /api/notes/n1')).toBe(true))
    const body = await calls.find((call) => call.key === 'PATCH /api/notes/n1')!.request.clone().json()
    expect(body).toEqual({
      title: 'Binary search notes',
      content: 'new text',
      noteType: 'TECHNICAL',
      directionIds: ['d1'],
      topicIds: ['t2'],
      tagIds: ['tag1'],
    })
  })
})

describe('NotesPanel editing safety and focus', () => {
  it('does not let the title close the form while editing, so typed text is kept', async () => {
    fakeServer(baseRoutes({ 'GET /api/notes/n1': () => json(200, fullNote('old text')) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    const title = await screen.findByRole('button', { name: 'Binary search notes' })
    await user.click(title)
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const content = screen.getByLabelText('Content')
    await user.type(content, ' and more')

    expect(title).toBeDisabled()
    await user.click(title)

    expect(screen.getByRole('form', { name: 'Edit note' })).toBeInTheDocument()
    expect(screen.getByLabelText('Content')).toHaveValue('old text and more')
  })

  it('moves focus into the new-note form and back to the button on Cancel', async () => {
    fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    const newButton = await screen.findByRole('button', { name: 'New note' })

    await user.click(newButton)
    const form = screen.getByRole('form', { name: 'New note' })
    expect(within(form).getByLabelText('Title')).toHaveFocus()

    await user.click(within(form).getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'New note' })).toHaveFocus()
  })

  it('moves focus to the confirmation and back to Delete on Cancel', async () => {
    fakeServer(baseRoutes({ 'GET /api/notes/n1': () => json(200, fullNote('text')) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))

    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))
    expect(screen.getByRole('button', { name: 'Yes, delete' })).toHaveFocus()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByRole('button', { name: 'Delete Binary search notes' })).toHaveFocus()
  })

  it('returns focus to Edit when the edit form closes', async () => {
    fakeServer(baseRoutes({ 'GET /api/notes/n1': () => json(200, fullNote('text')) }))
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    expect(screen.getByLabelText('Title')).toHaveFocus()

    await user.click(within(screen.getByRole('form', { name: 'Edit note' })).getByRole('button', { name: 'Cancel' }))

    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
  })

  it('moves focus to the next note after a delete', async () => {
    const second = { ...summary, id: 'n2', title: 'Second note' }
    fakeServer(
      baseRoutes({
        'GET /api/notes': () => json(200, page([summary, second])),
        'GET /api/notes/n1': () => json(200, fullNote('text')),
        'DELETE /api/notes/n1': () => emptyResponse(),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Binary search notes' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.getByRole('button', { name: 'Second note' })).toHaveFocus())
  })

  it('sends the chosen format on create, and on edit only when it changed', async () => {
    const calls = fakeServer(
      baseRoutes({
        'POST /api/notes': () => json(201, fullNote(null)),
        'GET /api/notes/n1': () => json(200, fullNote('text')),
        'PATCH /api/notes/n1': () => json(200, fullNote('text')),
      }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPanel directionId="d1" />)
    await user.click(await screen.findByRole('button', { name: 'New note' }))
    let form = screen.getByRole('form', { name: 'New note' })
    await user.type(within(form).getByLabelText('Title'), 'Plain one')
    await user.selectOptions(within(form).getByLabelText('Format'), 'PLAIN_TEXT')
    await user.click(within(form).getByRole('button', { name: 'Create note' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'POST /api/notes')).toBe(true))
    expect(await calls.find((call) => call.key === 'POST /api/notes')!.request.clone().json()).toMatchObject({
      contentFormat: 'PLAIN_TEXT',
    })

    await user.click(await screen.findByRole('button', { name: 'Binary search notes' }))
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    form = screen.getByRole('form', { name: 'Edit note' })
    await user.selectOptions(within(form).getByLabelText('Format'), 'PLAIN_TEXT')
    await user.click(within(form).getByRole('button', { name: 'Save note' }))
    await waitFor(() => expect(calls.some((call) => call.key === 'PATCH /api/notes/n1')).toBe(true))
    expect(await calls.find((call) => call.key === 'PATCH /api/notes/n1')!.request.clone().json()).toMatchObject({
      contentFormat: 'PLAIN_TEXT',
    })
  })
})

describe('NotesPage', () => {
  it('lists all notes and filters by direction', async () => {
    const calls = fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    expect(screen.getByRole('heading', { level: 2, name: 'Notes' })).toBeInTheDocument()
    await screen.findByRole('button', { name: 'Binary search notes' })
    const first = calls.find((call) => call.key === 'GET /api/notes')!
    expect(first.url.searchParams.has('directionId')).toBe(false)
    // Topics need a direction first.
    expect(screen.getByLabelText('Topic')).toBeDisabled()

    await user.selectOptions(await screen.findByLabelText('Direction'), 'd1')

    await waitFor(() => {
      const last = calls.filter((call) => call.key === 'GET /api/notes').at(-1)!
      expect(last.url.searchParams.get('directionId')).toBe('d1')
    })
    expect(screen.getByLabelText('Topic')).toBeEnabled()
  })

  it('starts a new note with no links', async () => {
    fakeServer(baseRoutes())
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)
    await user.click(await screen.findByRole('button', { name: 'New note' }))
    const form = screen.getByRole('form', { name: 'New note' })

    const boxes = await within(form).findAllByRole('checkbox', { name: /Engineering/ })
    for (const box of boxes) expect(box).not.toBeChecked()
  })
})
