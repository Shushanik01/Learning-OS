import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NotesPage } from '../notes/NotesPage.tsx'
import { ResourcesPage } from '../resources/ResourcesPage.tsx'
import { SettingsPage } from '../settings/SettingsPage.tsx'
import { DIRECTIONS, TOPICS_D1, emptyResponse, fakeServer, json, renderSignedIn } from './test-utils.tsx'

// These tests use a server that remembers what was written. They prove the cache tags work:
// if a mutation stopped invalidating a tag, the screen would show stale data and a test fails.

interface NoteRecord {
  id: string
  title: string
  content: string | null
  noteType: string
  tagIds: string[]
  directionIds: string[]
  topicIds: string[]
}

interface ResourceRecord {
  id: string
  title: string
  url: string | null
  tagIds: string[]
}

interface TagRecord {
  id: string
  name: string
  color: string | null
}

const note = (index: number, overrides: Partial<NoteRecord> = {}): NoteRecord => ({
  id: `n${index}`,
  title: `Note ${String(index).padStart(2, '0')}`,
  content: `content ${index}`,
  noteType: index % 2 === 0 ? 'TECHNICAL' : 'GENERAL',
  tagIds: [],
  directionIds: [],
  topicIds: [],
  ...overrides,
})

/** A small in-memory backend for notes, resources and tags. */
function statefulServer(seed: { notes: NoteRecord[]; resources?: ResourceRecord[]; tags?: TagRecord[] }) {
  const state = {
    notes: [...seed.notes],
    resources: [...(seed.resources ?? [])],
    tags: seed.tags ?? [
      { id: 'tag1', name: 'Algorithms', color: null },
      { id: 'tag2', name: 'Career', color: null },
    ],
    nextId: 1000,
  }

  const tagRef = (id: string) => state.tags.find((tag) => tag.id === id)!
  const noteBody = (record: NoteRecord) => ({
    id: record.id,
    title: record.title,
    noteType: record.noteType,
    contentFormat: 'MARKDOWN',
    createdAt: '2026-03-01T10:00:00.000Z',
    updatedAt: '2026-03-02T10:00:00.000Z',
    directions: DIRECTIONS.filter((direction) => record.directionIds.includes(direction.id)),
    topics: TOPICS_D1.filter((topic) => record.topicIds.includes(topic.id)),
    tags: record.tagIds.map(tagRef),
    fileCount: 0,
  })
  const resourceBody = (record: ResourceRecord) => ({
    id: record.id,
    title: record.title,
    url: record.url,
    resourceType: 'ARTICLE',
    description: null,
    createdAt: '2026-03-01T10:00:00.000Z',
    updatedAt: '2026-03-02T10:00:00.000Z',
    directions: [],
    topics: [],
    tags: record.tagIds.map(tagRef),
    fileCount: 0,
  })
  const paged = (items: unknown[], url: URL) => {
    const page = Number(url.searchParams.get('page') ?? 1)
    const pageSize = Number(url.searchParams.get('pageSize') ?? 20)
    return { items: items.slice((page - 1) * pageSize, page * pageSize), total: items.length, page, pageSize }
  }
  const missing = () => json(404, { statusCode: 404, code: 'NOT_FOUND', message: 'Not found' })

  const calls = fakeServer({
    'GET /api/learning-directions': () => json(200, DIRECTIONS),
    'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
    'GET /api/learning-directions/d2/topics': () => json(200, []),

    'GET /api/tags': () =>
      json(
        200,
        state.tags.map((tag) => ({
          ...tag,
          createdAt: '2026-01-01T00:00:00.000Z',
          noteCount: state.notes.filter((record) => record.tagIds.includes(tag.id)).length,
          resourceCount: state.resources.filter((record) => record.tagIds.includes(tag.id)).length,
        })),
      ),
    'PATCH /api/tags/:id': async (request, params) => {
      const tag = state.tags.find((candidate) => candidate.id === params.id)
      if (!tag) return missing()
      Object.assign(tag, await request.clone().json())
      return json(200, tag)
    },

    'GET /api/notes': (request) => {
      const { searchParams } = new URL(request.url)
      const type = searchParams.get('noteType')
      const search = searchParams.get('search')?.toLowerCase()
      const topicId = searchParams.get('topicId')
      const matching = state.notes.filter(
        (record) =>
          (!type || record.noteType === type) &&
          (!search || record.title.toLowerCase().includes(search)) &&
          (!topicId || record.topicIds.includes(topicId)),
      )
      return json(200, paged(matching.map(noteBody), new URL(request.url)))
    },
    'GET /api/notes/:id': (_request, params) => {
      const record = state.notes.find((candidate) => candidate.id === params.id)
      return record ? json(200, { ...noteBody(record), content: record.content }) : missing()
    },
    'POST /api/notes': async (request) => {
      const body = (await request.clone().json()) as Partial<NoteRecord> & { title: string }
      const record = note(state.nextId++, {
        title: body.title,
        content: body.content ?? null,
        tagIds: body.tagIds ?? [],
        directionIds: body.directionIds ?? [],
        topicIds: body.topicIds ?? [],
      })
      state.notes.unshift(record)
      return json(201, { ...noteBody(record), content: record.content })
    },
    'PATCH /api/notes/:id': async (request, params) => {
      const record = state.notes.find((candidate) => candidate.id === params.id)
      if (!record) return missing()
      Object.assign(record, await request.clone().json())
      return json(200, { ...noteBody(record), content: record.content })
    },
    // Expanding a note or resource loads its files; these tests do not attach any.
    'GET /api/notes/:id/files': () => json(200, []),
    'GET /api/resources/:id/files': () => json(200, []),
    'DELETE /api/notes/:id': (_request, params) => {
      const before = state.notes.length
      state.notes = state.notes.filter((candidate) => candidate.id !== params.id)
      return state.notes.length === before ? missing() : emptyResponse()
    },

    'GET /api/resources': (request) => json(200, paged(state.resources.map(resourceBody), new URL(request.url))),
    'PATCH /api/resources/:id': async (request, params) => {
      const record = state.resources.find((candidate) => candidate.id === params.id)
      if (!record) return missing()
      Object.assign(record, await request.clone().json())
      return json(200, resourceBody(record))
    },
  })

  return { state, calls }
}

const lastNotesRequest = (calls: ReturnType<typeof statefulServer>['calls']) =>
  calls.filter((call) => call.key === 'GET /api/notes').at(-1)!

afterEach(() => vi.unstubAllGlobals())

describe('cache invalidation', () => {
  it('refetches the note list and the tag counts after creating and deleting a note', async () => {
    statefulServer({ notes: [note(1, { tagIds: ['tag1'] })] })
    const user = userEvent.setup()
    renderSignedIn(
      <>
        <NotesPage />
        <SettingsPage />
      </>,
    )
    expect(await screen.findByText('1 note, 0 resources')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'New note' }))
    const form = screen.getByRole('form', { name: 'New note' })
    await user.type(within(form).getByLabelText('Title'), 'Fresh note')
    await user.click(await within(form).findByRole('checkbox', { name: 'Algorithms' }))
    await user.click(within(form).getByRole('button', { name: 'Create note' }))

    // The list refetched (Note tag) and so did the tags (Tag tag): "2 notes".
    expect(await screen.findByRole('button', { name: 'Fresh note' })).toBeInTheDocument()
    expect(await screen.findByText('2 notes, 0 resources')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Fresh note' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Fresh note' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByRole('button', { name: 'Fresh note' })).not.toBeInTheDocument())
    expect(await screen.findByText('1 note, 0 resources')).toBeInTheDocument()
  })

  it('refetches the notes after a tag is renamed', async () => {
    statefulServer({ notes: [note(1, { tagIds: ['tag1'] })] })
    const user = userEvent.setup()
    renderSignedIn(
      <>
        <NotesPage />
        <SettingsPage />
      </>,
    )
    const item = within(await screen.findByRole('article'))
    expect(await item.findByText('Algorithms')).toBeInTheDocument()

    await user.click(await screen.findByRole('button', { name: 'Rename tag Algorithms' }))
    const input = screen.getByLabelText('Name of tag Algorithms')
    await user.clear(input)
    await user.type(input, 'Algos')
    await user.click(screen.getByRole('button', { name: 'Save name for Algorithms' }))

    expect(await item.findByText('Algos')).toBeInTheDocument()
    expect(item.queryByText('Algorithms')).not.toBeInTheDocument()
  })

  it('shows the new text and closes the form after editing a note', async () => {
    statefulServer({ notes: [note(1)] })
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    await user.click(await screen.findByRole('button', { name: 'Note 01' }))
    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const content = screen.getByLabelText('Content')
    await user.clear(content)
    await user.type(content, 'brand new text')
    await user.click(screen.getByRole('button', { name: 'Save note' }))

    expect(await screen.findByText('brand new text')).toBeInTheDocument()
    expect(screen.queryByRole('form', { name: 'Edit note' })).not.toBeInTheDocument()
  })

  it('drops a deleted-elsewhere note from the list when the server answers 404', async () => {
    const { state } = statefulServer({ notes: [note(1), note(2)] })
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)
    await user.click(await screen.findByRole('button', { name: 'Note 01' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Note 01' }))
    // Someone else deletes it first.
    state.notes = state.notes.filter((record) => record.id !== 'n1')
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    // The item vanishes with its own message, so the list keeps a notice.
    expect(await screen.findByText(/“Note 01” no longer exists/)).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Note 01' })).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Note 02' })).toBeInTheDocument()
  })
})

describe('paging', () => {
  const twentyFive = Array.from({ length: 25 }, (_, index) => note(index + 1))

  it('goes back to page 1 when the search or a filter changes, also when returning to an earlier filter', async () => {
    const { calls } = statefulServer({ notes: twentyFive })
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    await screen.findByText('Page 1 of 3')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    expect(await screen.findByText('Page 2 of 3')).toBeInTheDocument()

    await user.selectOptions(screen.getByLabelText('Note type'), 'TECHNICAL')
    expect(await screen.findByText('Page 1 of 2')).toBeInTheDocument()
    expect(lastNotesRequest(calls).url.searchParams.get('page')).toBe('1')

    // Back to the filter that page 2 was chosen for: it must not come back.
    await user.selectOptions(screen.getByLabelText('Note type'), '')
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
    expect(lastNotesRequest(calls).url.searchParams.get('page')).toBe('1')

    await user.click(screen.getByRole('button', { name: 'Next' }))
    await screen.findByText('Page 2 of 3')
    await user.type(screen.getByRole('searchbox', { name: 'Search notes' }), 'Note')
    await waitFor(() => expect(lastNotesRequest(calls).url.searchParams.get('search')).toBe('Note'))
    expect(lastNotesRequest(calls).url.searchParams.get('page')).toBe('1')
    expect(await screen.findByText('Page 1 of 3')).toBeInTheDocument()
  })

  it('falls back to the previous page after the last item of the last page is deleted', async () => {
    const { calls } = statefulServer({ notes: Array.from({ length: 11 }, (_, index) => note(index + 1)) })
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    await screen.findByText('Page 1 of 2')
    await user.click(screen.getByRole('button', { name: 'Next' }))
    await user.click(await screen.findByRole('button', { name: 'Note 11' }))
    await user.click(await screen.findByRole('button', { name: 'Delete Note 11' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText('Page 1 of 1')).toBeInTheDocument()
    expect(lastNotesRequest(calls).url.searchParams.get('page')).toBe('1')
    expect(await screen.findByRole('button', { name: 'Note 01' })).toBeInTheDocument()
  })
})

describe('filters', () => {
  it('clears the topic filter when the direction filter changes', async () => {
    const { calls } = statefulServer({ notes: [note(1, { directionIds: ['d1'], topicIds: ['t2'] })] })
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    await user.selectOptions(await screen.findByLabelText('Direction'), 'd1')
    await screen.findByRole('option', { name: /Arrays/ })
    await user.selectOptions(screen.getByLabelText('Topic'), 't2')
    await waitFor(() => expect(lastNotesRequest(calls).url.searchParams.get('topicId')).toBe('t2'))

    await user.selectOptions(screen.getByLabelText('Direction'), 'd2')

    await waitFor(() => expect(lastNotesRequest(calls).url.searchParams.get('directionId')).toBe('d2'))
    expect(lastNotesRequest(calls).url.searchParams.has('topicId')).toBe(false)
    expect(screen.getByLabelText('Topic')).toHaveValue('')
  })
})

describe('resources', () => {
  it('sends url: null when the URL is cleared on edit', async () => {
    const { calls } = statefulServer({
      notes: [],
      resources: [{ id: 'r1', title: 'Docs', url: 'https://example.com/docs', tagIds: [] }],
    })
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPage />)

    await user.click(await screen.findByRole('button', { name: 'Edit' }))
    const form = screen.getByRole('form', { name: 'Edit resource' })
    const url = within(form).getByLabelText('URL')
    expect(url).toHaveValue('https://example.com/docs')
    await user.clear(url)
    await user.click(within(form).getByRole('button', { name: 'Save resource' }))

    await waitFor(() => expect(calls.some((call) => call.key === 'PATCH /api/resources/r1')).toBe(true))
    const body = await calls.find((call) => call.key === 'PATCH /api/resources/r1')!.request.clone().json()
    expect(body).toMatchObject({ title: 'Docs', url: null })
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Edit resource' })).not.toBeInTheDocument())
    expect(screen.queryByRole('link', { name: /example.com/ })).not.toBeInTheDocument()
    // Focus returns to the Edit button that opened the form.
    expect(screen.getByRole('button', { name: 'Edit' })).toHaveFocus()
  })
})
