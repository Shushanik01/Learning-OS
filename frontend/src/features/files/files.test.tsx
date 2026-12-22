import { act, configure, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotesPage } from '../notes/NotesPage.tsx'
import { ResourcesPage } from '../resources/ResourcesPage.tsx'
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
import { FakeXhr, installFakeXhr } from './fake-xhr.ts'
import { FilesSection } from './FilesSection.tsx'
import { FILE_KINDS, type FileItem, type FileKind, type FileParent, MAX_FILE_BYTES } from './filesApi.ts'

type Responder = () => Response

interface Failure {
  status: number
  code: string
  message: string
}

const failure = ({ status, code, message }: Failure) => json(status, { statusCode: status, code, message })

const PARENT_ID = 'p1'
const PARENT_TITLE = 'Binary search'

const fileItem = (id: string, fileName: string, kind: FileKind = 'pdf', overrides: Partial<FileItem> = {}): FileItem => ({
  id,
  fileName,
  kind,
  mimeType: FILE_KINDS[kind].mimeType,
  fileSize: 1_234_567,
  checksum: 'a'.repeat(64),
  uploadedAt: '2026-03-02T10:00:00.000Z',
  ...overrides,
})

/** The kind of a file name, the way the server derives it. */
const kindOf = (name: string): FileKind => (name.toLowerCase().endsWith('.pdf') ? 'pdf' : name.toLowerCase().endsWith('.docx') ? 'docx' : 'doc')

/**
 * A fake backend for one parent (a note or a resource) that remembers its files, so the screen
 * can only change if the component refetches after a write.
 */
function filesServer(parent: FileParent, seed: FileItem[] = []) {
  const base = `/api/${parent}/${PARENT_ID}`
  const state = {
    files: [...seed],
    started: [] as { fileName: string; fileSize: number; contentType: string }[],
    startFails: null as Failure | null,
    completeFails: null as Failure | null,
    cancelFails: false,
    listFails: null as Failure | null,
    nextUpload: 1,
    /** Answers for the first complete calls, in order; after them `completeFails` or success applies. */
    completeScript: [] as ('network' | 'lost' | Failure)[],
    completeCalls: 0,
    /** While set, the request waits for it: lets a test look at the screen mid-flight. */
    startGate: null as Promise<void> | null,
    completeGate: null as Promise<void> | null,
    listGate: null as Promise<void> | null,
  }
  const startedBy = new Map<string, { fileName: string; fileSize: number }>()

  const routes: Record<string, (request: Request, params: Record<string, string>) => Response | Promise<Response>> = {
    [`GET ${base}/files`]: async () => {
      await state.listGate
      return state.listFails ? failure(state.listFails) : json(200, state.files)
    },
    [`POST ${base}/files/uploads`]: async (request) => {
      await state.startGate
      if (state.startFails) return failure(state.startFails)
      const body = (await request.clone().json()) as { fileName: string; fileSize: number; contentType: string }
      state.started.push(body)
      const uploadId = `u${state.nextUpload++}`
      startedBy.set(uploadId, body)
      return json(201, {
        uploadId,
        upload: {
          url: `http://storage.test/pending/${uploadId}?X-Amz-Signature=abc`,
          method: 'PUT',
          headers: { 'Content-Type': body.contentType },
        },
        urlExpiresAt: '2026-12-19T10:10:00.000Z',
        completeBy: '2026-12-19T11:00:00.000Z',
      })
    },
    [`POST ${base}/files/uploads/:uploadId/complete`]: async (_request, params) => {
      state.completeCalls += 1
      await state.completeGate
      const scripted = state.completeScript.shift()
      if (scripted && scripted !== 'lost' && scripted !== 'network') return failure(scripted)
      if (!scripted && state.completeFails) return failure(state.completeFails)
      if (scripted === 'network') throw new TypeError('Failed to fetch')
      // Complete is idempotent: a second call answers with the same file.
      const existing = state.files.find((file) => file.id === params.uploadId)
      const started = startedBy.get(params.uploadId)!
      const stored =
        existing ?? fileItem(params.uploadId, started.fileName, kindOf(started.fileName), { fileSize: started.fileSize })
      if (!existing) state.files.push(stored)
      // 'lost': the server did store the file, but the answer never reaches the browser.
      if (scripted === 'lost') throw new TypeError('Failed to fetch')
      return json(201, stored)
    },
    [`DELETE ${base}/files/uploads/:uploadId`]: () =>
      state.cancelFails ? failure({ status: 500, code: 'INTERNAL_ERROR', message: 'boom' }) : emptyResponse(),
    [`DELETE ${base}/files/:fileId`]: (_request, params) => {
      const before = state.files.length
      state.files = state.files.filter((file) => file.id !== params.fileId)
      return state.files.length === before
        ? failure({ status: 404, code: 'NOT_FOUND', message: 'Not found' })
        : emptyResponse()
    },
  }
  return { state, routes, base }
}

const pdf = (name = 'Graphs.pdf', size = 2000) => new File([new Uint8Array(size)], name, { type: 'application/pdf' })
const callKeys = (calls: { key: string }[]) => calls.map((call) => call.key)
const attachInput = () => screen.getByLabelText('Attach file')

/** The PUT only starts after the start request answered. */
async function waitForPut() {
  await waitFor(() => expect(FakeXhr.instances).toHaveLength(1))
  return FakeXhr.instances[0]
}

// findBy/waitFor wait 1000 ms by default, which is also the first complete retry wait: keep them apart.
configure({ asyncUtilTimeout: 4321 })

const realSetTimeout = globalThis.setTimeout
/** Every delay passed to setTimeout in the current test. */
let timeouts: number[] = []
const RETRY_WAITS = [1000, 3000, 6000]
const retryWaits = () => timeouts.filter((ms) => RETRY_WAITS.includes(ms))

beforeEach(() => {
  installFakeXhr()
  timeouts = []
  // The waits between complete retries (1 s, 3 s, 6 s) run instantly, but are still recorded.
  vi.spyOn(globalThis, 'setTimeout').mockImplementation(((handler: () => void, ms?: number, ...args: unknown[]) => {
    timeouts.push(ms ?? 0)
    return realSetTimeout(handler, ms !== undefined && RETRY_WAITS.includes(ms) ? 0 : ms, ...args)
  }) as typeof setTimeout)
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

/** A promise a test settles by hand. */
function gate() {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

function renderSection(parent: FileParent = 'notes', seed: FileItem[] = []) {
  const server = filesServer(parent, seed)
  const calls = fakeServer(server.routes)
  renderSignedIn(<FilesSection parent={parent} parentId={PARENT_ID} parentTitle={PARENT_TITLE} />)
  return { ...server, calls }
}

describe('file list', () => {
  it('shows name, kind, size and date for every file, and a message when there are none', async () => {
    renderSection('notes', [
      fileItem('f1', 'Graphs.pdf'),
      fileItem('f2', 'Essay.docx', 'docx', { fileSize: 512 }),
    ])

    const list = await screen.findByRole('list')
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(within(rows[0]).getByText('Graphs.pdf')).toBeInTheDocument()
    expect(within(rows[0]).getByText('PDF')).toBeInTheDocument()
    expect(within(rows[0]).getByText('1.2 MB')).toBeInTheDocument()
    expect(rows[0].querySelector('time')).toHaveAttribute('datetime', '2026-03-02T10:00:00.000Z')
    expect(within(rows[0]).getByText(/2026/)).toBeInTheDocument()
    expect(within(rows[1]).getByText('DOCX')).toBeInTheDocument()
    expect(within(rows[1]).getByText('512 B')).toBeInTheDocument()
    expect(screen.queryByText('No files yet.')).not.toBeInTheDocument()
  })

  it('says so when there are no files', async () => {
    renderSection()
    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
  })

  it('shows a loading state first', async () => {
    renderSection()
    expect(screen.getByText('Loading files…')).toBeInTheDocument()
    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
    expect(screen.queryByText('Loading files…')).not.toBeInTheDocument()
  })

  it('shows an error with a retry button when loading fails', async () => {
    const server = filesServer('notes')
    server.state.listFails = { status: 503, code: 'UNAVAILABLE', message: 'down' }
    const calls = fakeServer(server.routes)
    const user = userEvent.setup()
    renderSignedIn(<FilesSection parent="notes" parentId={PARENT_ID} parentTitle={PARENT_TITLE} />)

    // Reads are retried twice with a pause before the error is shown.
    expect(await screen.findByRole('alert', {}, { timeout: 5000 })).toBeInTheDocument()
    server.state.listFails = null
    await user.click(screen.getByRole('button', { name: 'Try again' }))
    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
    expect(callKeys(calls).filter((key) => key === `GET ${server.base}/files`).length).toBeGreaterThanOrEqual(2)
  }, 15_000)
})

describe('open and download links', () => {
  it('offers Open only for a PDF, in a new tab without opener access, plus Download for every file', async () => {
    renderSection('notes', [
      fileItem('f1', 'Graphs.pdf'),
      fileItem('f2', 'Essay.docx', 'docx'),
      fileItem('f3', 'Old.doc', 'doc'),
    ])
    await screen.findByText('Graphs.pdf')

    const open = screen.getByRole('link', { name: 'Open Graphs.pdf' })
    expect(open).toHaveAttribute('href', 'http://api.test/api/notes/p1/files/f1/download?disposition=inline')
    expect(open).toHaveAttribute('target', '_blank')
    expect(open).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('link', { name: 'Open Essay.docx' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Open Old.doc' })).not.toBeInTheDocument()

    const download = screen.getByRole('link', { name: 'Download Graphs.pdf' })
    expect(download).toHaveAttribute('href', 'http://api.test/api/notes/p1/files/f1/download?disposition=attachment')
    // Like Open, in a new tab: an API error page must never replace the app.
    expect(download).toHaveAttribute('target', '_blank')
    expect(download).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByRole('link', { name: 'Download Essay.docx' })).toHaveAttribute(
      'href',
      'http://api.test/api/notes/p1/files/f2/download?disposition=attachment',
    )
    expect(screen.getByRole('link', { name: 'Download Old.doc' })).toBeInTheDocument()
  })

  it('uses the resources path for a resource', async () => {
    renderSection('resources', [fileItem('f1', 'Graphs.pdf')])
    expect(await screen.findByRole('link', { name: 'Download Graphs.pdf' })).toHaveAttribute(
      'href',
      'http://api.test/api/resources/p1/files/f1/download?disposition=attachment',
    )
  })
})

describe('attaching a file', () => {
  it('has a labelled file input that only offers PDF, DOC and DOCX', async () => {
    renderSection()
    await screen.findByText('No files yet.')
    const input = attachInput()
    expect(input).toHaveAttribute('type', 'file')
    expect(input).toHaveAttribute('accept', expect.stringContaining('.pdf,.doc,.docx'))
    expect(input.getAttribute('accept')).toContain('application/pdf')
    expect(input.getAttribute('accept')).toContain('application/msword')
    expect(input.getAttribute('accept')).toContain('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
    expect(input).toHaveAccessibleDescription('PDF, DOC or DOCX, up to 25 MB.')
  })

  it('goes start, PUT with progress, complete, then lists the file and focuses it', async () => {
    const { state, calls } = renderSection()
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    const file = pdf('Graphs.pdf', 4000)

    await user.upload(attachInput(), file)

    // 1. The upload is started with the file's real name and size and the type of its extension.
    const xhr = await waitForPut()
    expect(state.started).toEqual([{ fileName: 'Graphs.pdf', fileSize: 4000, contentType: 'application/pdf' }])
    const start = calls.find((call) => call.key === 'POST /api/notes/p1/files/uploads')!
    expect(start.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)

    // 2. The PUT is exactly the ticket: its URL, method and headers, and nothing else, without credentials.
    expect(xhr.method).toBe('PUT')
    expect(xhr.url).toBe('http://storage.test/pending/u1?X-Amz-Signature=abc')
    expect(xhr.headers).toEqual({ 'Content-Type': 'application/pdf' })
    expect(xhr.withCredentials).toBe(false)
    expect(xhr.body).toBe(file)

    // 3. While it runs: progress is reported, the chooser is off, and Cancel has focus.
    const bar = screen.getByRole('progressbar', { name: 'Upload progress of Graphs.pdf' })
    expect(bar).toHaveAttribute('aria-valuemin', '0')
    expect(bar).toHaveAttribute('aria-valuemax', '100')
    expect(bar).toHaveAttribute('aria-valuenow', '0')
    act(() => xhr.progress(1000, 4000))
    expect(bar).toHaveAttribute('aria-valuenow', '25')
    act(() => xhr.progress(3000, 4000))
    expect(bar).toHaveAttribute('aria-valuenow', '75')
    expect(attachInput()).toBeDisabled()
    expect(screen.getByText('Uploading Graphs.pdf…')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Cancel upload of Graphs.pdf' })).toHaveFocus()
    expect(callKeys(calls)).not.toContain('POST /api/notes/p1/files/uploads/u1/complete')

    // 4. The bytes arrived: complete is called, the list is refetched and the new file is focused.
    act(() => xhr.respond(200))
    expect(await screen.findByText('Attached Graphs.pdf.')).toBeInTheDocument()
    const complete = calls.find((call) => call.key === 'POST /api/notes/p1/files/uploads/u1/complete')!
    expect(complete.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    const name = await screen.findByText('Graphs.pdf', { selector: '.file-name' })
    await waitFor(() => expect(name).toHaveFocus())
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
    expect(screen.queryByText('No files yet.')).not.toBeInTheDocument()
    expect(attachInput()).toBeEnabled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(state.files.map((stored) => stored.fileName)).toEqual(['Graphs.pdf'])
  })

  it('derives the content type from the extension, not from the type the system reports', async () => {
    const { state } = renderSection()
    const user = userEvent.setup()
    await screen.findByText('No files yet.')

    // Systems often report '' or a wrong type for Word files.
    await user.upload(attachInput(), new File(['x'], 'Essay.DOCX', { type: '' }))
    await waitForPut()

    expect(state.started).toEqual([
      { fileName: 'Essay.DOCX', fileSize: 1, contentType: FILE_KINDS.docx.mimeType },
    ])
    expect(FakeXhr.instances[0].headers['Content-Type']).toBe(FILE_KINDS.docx.mimeType)
  })

  it('can attach a second file after the first, and the same file again after a failure', async () => {
    const { state } = renderSection()
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    const file = pdf('Graphs.pdf')

    await user.upload(attachInput(), file)
    const first = await waitForPut()
    act(() => first.respond(500))
    expect(await screen.findByRole('alert')).toHaveTextContent('The upload failed. Check your connection and try again.')

    // The input was reset, so the same file fires a new change.
    await user.upload(attachInput(), file)
    await waitFor(() => expect(FakeXhr.instances).toHaveLength(2))
    act(() => FakeXhr.instances[1].respond(200))
    expect(await screen.findByText('Graphs.pdf', { selector: '.file-name' })).toBeInTheDocument()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(state.started).toHaveLength(2)
  })

  describe('client-side checks', () => {
    const refusals: [string, () => File, string][] = [
      ['a wrong extension', () => new File(['x'], 'notes.txt', { type: 'text/plain' }), 'Only PDF, DOC and DOCX files can be attached.'],
      ['an empty file', () => new File([], 'Empty.pdf'), 'This file is empty.'],
      [
        'a file over 25 MB',
        () => {
          const big = new File(['x'], 'Big.pdf')
          Object.defineProperty(big, 'size', { value: MAX_FILE_BYTES + 1 })
          return big
        },
        'This file is too large. The limit is 25 MB per file.',
      ],
      ['a name over 255 characters', () => new File(['x'], `${'a'.repeat(252)}.pdf`), 'The file name is too long (255 characters at most).'],
    ]

    it.each(refusals)('refuses %s with a clear message and sends nothing', async (_label, makeFile, message) => {
      const { calls } = renderSection()
      // The browser's accept filter is not applied here: a user can still pick "All files".
      const user = userEvent.setup({ applyAccept: false })
      await screen.findByText('No files yet.')
      const before = calls.length

      await user.upload(attachInput(), makeFile())

      expect(await screen.findByRole('alert')).toHaveTextContent(message)
      expect(calls).toHaveLength(before)
      expect(FakeXhr.instances).toHaveLength(0)
      expect(attachInput()).toBeEnabled()
    })

    it('accepts exactly 25 MB', async () => {
      const { state } = renderSection()
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      const edge = new File(['x'], 'Edge.pdf')
      Object.defineProperty(edge, 'size', { value: MAX_FILE_BYTES })

      await user.upload(attachInput(), edge)
      await waitForPut()
      expect(state.started[0].fileSize).toBe(MAX_FILE_BYTES)
    })

    it('clears an old refusal when the next file is fine', async () => {
      renderSection()
      const user = userEvent.setup({ applyAccept: false })
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), new File([], 'Empty.pdf'))
      expect(await screen.findByRole('alert')).toBeInTheDocument()

      await user.upload(attachInput(), pdf())
      await waitForPut()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })
  })

  describe('cancel', () => {
    it('aborts the PUT, tells the server to cancel the upload, and gives the chooser back', async () => {
      const { calls, state } = renderSection()
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()

      await user.click(screen.getByRole('button', { name: 'Cancel upload of Graphs.pdf' }))

      expect(xhr.aborted).toBe(true)
      await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
      const cancel = calls.find((call) => call.key === 'DELETE /api/notes/p1/files/uploads/u1')!
      expect(cancel.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
      expect(callKeys(calls)).not.toContain('POST /api/notes/p1/files/uploads/u1/complete')
      expect(await screen.findByText('Upload cancelled.')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(attachInput()).toBeEnabled()
      await waitFor(() => expect(attachInput()).toHaveFocus())
      expect(state.files).toEqual([])
    })

    it('ignores a failed cancel request silently', async () => {
      const { calls, state } = renderSection()
      state.cancelFails = true
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      await waitForPut()

      await user.click(screen.getByRole('button', { name: 'Cancel upload of Graphs.pdf' }))

      await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
      expect(await screen.findByText('Upload cancelled.')).toBeInTheDocument()
      expect(screen.queryByRole('alert')).not.toBeInTheDocument()
      expect(attachInput()).toBeEnabled()
    })

    it('cancels the upload when the section goes away mid-upload (the note is collapsed)', async () => {
      const server = filesServer('notes')
      const calls = fakeServer(server.routes)
      const user = userEvent.setup()
      const view = renderSignedIn(<FilesSection parent="notes" parentId={PARENT_ID} parentTitle={PARENT_TITLE} />)
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()

      view.unmount()

      expect(xhr.aborted).toBe(true)
      await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
      expect(callKeys(calls)).not.toContain('POST /api/notes/p1/files/uploads/u1/complete')
    })
  })

  describe('errors', () => {
    const quota = 'File storage is almost full (8 GB limit). Delete files you no longer need.'

    const startErrors: [string, Failure, string][] = [
      ['STORAGE_QUOTA_EXCEEDED', { status: 409, code: 'STORAGE_QUOTA_EXCEEDED', message: quota }, quota],
      ['FILE_NAME_INVALID', { status: 400, code: 'FILE_NAME_INVALID', message: 'The name contains a control character.' }, 'The name contains a control character.'],
      ['FILE_TYPE_NOT_ALLOWED', { status: 400, code: 'FILE_TYPE_NOT_ALLOWED', message: 'Only pdf, doc and docx are allowed.' }, 'Only pdf, doc and docx are allowed.'],
      ['STORAGE_NOT_CONFIGURED', { status: 503, code: 'STORAGE_NOT_CONFIGURED', message: 'internal wording' }, 'File storage is not available right now.'],
      ['STORAGE_UNAVAILABLE', { status: 503, code: 'STORAGE_UNAVAILABLE', message: 'internal wording' }, 'File storage is not available right now.'],
      ['a missing parent (404)', { status: 404, code: 'NOT_FOUND', message: 'Not found' }, 'This note no longer exists. Reload the list.'],
    ]

    it.each(startErrors)('start answers %s: shows the right text and never starts the PUT', async (_label, answer, text) => {
      const { state } = renderSection()
      state.startFails = answer
      const user = userEvent.setup()
      await screen.findByText('No files yet.')

      await user.upload(attachInput(), pdf())

      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(FakeXhr.instances).toHaveLength(0)
      expect(attachInput()).toBeEnabled()
      await waitFor(() => expect(attachInput()).toHaveFocus())
    })

    const completeErrors: [string, Failure, string][] = [
      ['FILE_REJECTED', { status: 422, code: 'FILE_REJECTED', message: 'The file is not a valid PDF.' }, 'The file is not a valid PDF.'],
      ['UPLOAD_EXPIRED', { status: 410, code: 'UPLOAD_EXPIRED', message: 'Gone' }, 'The upload took too long. Try again.'],
      ['UPLOAD_NOT_RECEIVED', { status: 409, code: 'UPLOAD_NOT_RECEIVED', message: 'x' }, 'The file did not arrive in storage. Try again.'],
      ['UPLOAD_CANCELLED', { status: 409, code: 'UPLOAD_CANCELLED', message: 'x' }, 'The upload was cancelled.'],
      ['STORAGE_QUOTA_EXCEEDED', { status: 409, code: 'STORAGE_QUOTA_EXCEEDED', message: quota }, quota],
    ]

    it.each(completeErrors)('complete answers %s: shows the right text and no file is added', async (_label, answer, text) => {
      const { state } = renderSection()
      state.completeFails = answer
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()

      act(() => xhr.respond(200))

      expect(await screen.findByRole('alert')).toHaveTextContent(text)
      expect(screen.getByText('No files yet.')).toBeInTheDocument()
      expect(screen.queryByText('Attached Graphs.pdf.')).not.toBeInTheDocument()
      expect(attachInput()).toBeEnabled()
      await waitFor(() => expect(attachInput()).toHaveFocus())
    })

    it('cleans up with a cancel request when the file never arrived', async () => {
      const { state, calls } = renderSection()
      state.completeFails = { status: 409, code: 'UPLOAD_NOT_RECEIVED', message: 'x' }
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()
      act(() => xhr.respond(200))
      await screen.findByRole('alert')
      await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
    })

    it('shows a failed PUT (403 from storage) with a fixed text, cancels the upload and never completes', async () => {
      const { calls } = renderSection()
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()

      act(() => xhr.respond(403))

      expect(await screen.findByRole('alert')).toHaveTextContent('The upload failed. Check your connection and try again.')
      await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
      expect(callKeys(calls)).not.toContain('POST /api/notes/p1/files/uploads/u1/complete')
      expect(screen.queryByRole('progressbar')).not.toBeInTheDocument()
      expect(attachInput()).toBeEnabled()
      await waitFor(() => expect(attachInput()).toHaveFocus())
    })

    it('shows the same text when the PUT fails on the network (offline, CORS)', async () => {
      renderSection()
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      await user.upload(attachInput(), pdf())
      const xhr = await waitForPut()

      act(() => xhr.fail())

      expect(await screen.findByRole('alert')).toHaveTextContent('The upload failed. Check your connection and try again.')
    })

    it('shows the generic connection message when the start request cannot reach the server', async () => {
      const { state } = renderSection()
      state.startFails = null
      const user = userEvent.setup()
      await screen.findByText('No files yet.')
      vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))))

      await user.upload(attachInput(), pdf())

      expect(await screen.findByRole('alert')).toHaveTextContent('Cannot reach the server')
      expect(FakeXhr.instances).toHaveLength(0)
    })
  })
})

describe('deleting a file', () => {
  it('asks first, then deletes, refreshes the list and moves focus on', async () => {
    const { calls, state } = renderSection('notes', [fileItem('f1', 'Graphs.pdf'), fileItem('f2', 'Essay.docx', 'docx')])
    const user = userEvent.setup()
    await screen.findByText('Graphs.pdf')

    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    const confirm = screen.getByRole('group', { name: 'Confirm deleting Graphs.pdf' })
    expect(confirm).toHaveTextContent('Delete “Graphs.pdf”?')
    expect(callKeys(calls)).not.toContain('DELETE /api/notes/p1/files/f1')
    await user.click(within(confirm).getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByText('Graphs.pdf')).not.toBeInTheDocument())
    const del = calls.find((call) => call.key === 'DELETE /api/notes/p1/files/f1')!
    expect(del.request.headers.get('X-CSRF-Token')).toBe(CSRF_TOKEN)
    expect(state.files.map((file) => file.id)).toEqual(['f2'])
    expect(screen.getByText('Essay.docx')).toBeInTheDocument()
    // Focus went to the next file's first action, not to <body>.
    expect(document.body).not.toHaveFocus()
    expect(screen.getByRole('link', { name: 'Download Essay.docx' })).toHaveFocus()
  })

  it('shows "No files yet." and focuses the chooser after the last file is deleted', async () => {
    renderSection('resources', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    await screen.findByText('Graphs.pdf')

    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
    expect(attachInput()).toHaveFocus()
  })

  it('does nothing when the confirmation is cancelled', async () => {
    const { calls } = renderSection('notes', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    await screen.findByText('Graphs.pdf')

    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(callKeys(calls).some((key) => key.startsWith('DELETE'))).toBe(false)
    expect(screen.getByRole('button', { name: 'Delete Graphs.pdf' })).toHaveFocus()
  })

  it('keeps telling the user the file was already deleted elsewhere, after its row is gone', async () => {
    const { state } = renderSection('notes', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    await screen.findByText('Graphs.pdf')
    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    state.files = []

    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    // A 404 still refreshes the list (tagsAfterWrite), so the row disappears ...
    expect(await screen.findByText('No files yet.')).toBeInTheDocument()
    expect(screen.queryByText('Graphs.pdf', { selector: '.file-name' })).not.toBeInTheDocument()
    // ... and the message lives on in the section, because the row's own message went with the row.
    expect(screen.getByText('“Graphs.pdf” no longer exists. The list is being refreshed.')).toBeInTheDocument()
    expect(attachInput()).toHaveFocus()
  })

  it('removes the row at once when the server confirms, even if the list refresh then fails', async () => {
    const { state } = renderSection('notes', [fileItem('f1', 'Graphs.pdf'), fileItem('f2', 'Essay.docx', 'docx')])
    const user = userEvent.setup()
    await screen.findByText('Graphs.pdf')
    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    // A non-retried failure, so the refetch ends quickly.
    state.listFails = { status: 400, code: 'BAD_REQUEST', message: 'nope' }

    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    await waitFor(() => expect(screen.queryByText('Graphs.pdf')).not.toBeInTheDocument())
    expect(screen.queryByText('Deleting…')).not.toBeInTheDocument()
    expect(screen.getByText('Essay.docx')).toBeInTheDocument()
  })
})

// --- The section inside notes and resources, and the parent's Delete hint --------------------------

const noteSummary = (fileCount: number) => ({
  id: PARENT_ID,
  title: PARENT_TITLE,
  noteType: 'TECHNICAL',
  contentFormat: 'MARKDOWN',
  excerpt: 'Halve the range',
  createdAt: '2026-03-01T10:00:00.000Z',
  updatedAt: '2026-03-02T10:00:00.000Z',
  directions: [],
  topics: [],
  tags: [],
  fileCount,
})

const resourceBody = (fileCount: number) => ({
  id: PARENT_ID,
  title: PARENT_TITLE,
  url: null,
  resourceType: 'DOCUMENT',
  description: null,
  createdAt: '2026-03-01T10:00:00.000Z',
  updatedAt: '2026-03-02T10:00:00.000Z',
  directions: [],
  topics: [],
  tags: [],
  fileCount,
})

const page = (items: unknown[]) => ({ items, total: items.length, page: 1, pageSize: 20 })

function parentServer(parent: FileParent, seed: FileItem[], deleteAnswer?: Responder) {
  const server = filesServer(parent, seed)
  const common = {
    'GET /api/tags': () => json(200, TAGS),
    'GET /api/learning-directions': () => json(200, DIRECTIONS),
    'GET /api/learning-directions/d1/topics': () => json(200, TOPICS_D1),
  }
  const parentRoutes =
    parent === 'notes'
      ? {
          'GET /api/notes': () => json(200, page([noteSummary(server.state.files.length)])),
          [`GET /api/notes/${PARENT_ID}`]: () => json(200, { ...noteSummary(server.state.files.length), content: 'Body' }),
          ...(deleteAnswer ? { [`DELETE /api/notes/${PARENT_ID}`]: deleteAnswer } : {}),
        }
      : {
          'GET /api/resources': () => json(200, page([resourceBody(server.state.files.length)])),
          ...(deleteAnswer ? { [`DELETE /api/resources/${PARENT_ID}`]: deleteAnswer } : {}),
        }
  const calls = fakeServer({ ...common, ...parentRoutes, ...server.routes })
  return { ...server, calls }
}

describe('files in a note', () => {
  it('shows the Files section only while the note is expanded', async () => {
    parentServer('notes', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)

    await user.click(await screen.findByRole('button', { name: PARENT_TITLE }))
    const files = await screen.findByRole('region', { name: `Files of ${PARENT_TITLE}` })
    expect(within(files).getByRole('heading', { name: 'Files' })).toBeInTheDocument()
    expect(await within(files).findByText('Graphs.pdf')).toBeInTheDocument()
    expect(within(files).getByLabelText('Attach file')).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: PARENT_TITLE }))
    expect(screen.queryByRole('region', { name: `Files of ${PARENT_TITLE}` })).not.toBeInTheDocument()
  })

  it('does not load files while the note is collapsed', async () => {
    const { calls } = parentServer('notes', [])
    renderSignedIn(<NotesPage />)
    await screen.findByRole('button', { name: PARENT_TITLE })
    expect(callKeys(calls).some((key) => key.includes('/files'))).toBe(false)
  })

  it('explains that files must go first while the note has files, and lifts the hint when they are gone', async () => {
    const { calls } = parentServer('notes', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)
    await user.click(await screen.findByRole('button', { name: PARENT_TITLE }))

    const del = await screen.findByRole('button', { name: `Delete ${PARENT_TITLE}` })
    expect(del).toHaveAttribute('aria-disabled', 'true')
    expect(del).toHaveAccessibleDescription('Delete its files first.')
    expect(screen.getByText('Delete its files first.')).toBeInTheDocument()
    // It does nothing: no confirmation, no request.
    await user.click(del)
    expect(screen.queryByRole('group', { name: `Confirm deleting ${PARENT_TITLE}` })).not.toBeInTheDocument()
    expect(callKeys(calls)).not.toContain(`DELETE /api/notes/${PARENT_ID}`)

    // Deleting the last file refreshes the note's fileCount, and with it the hint.
    await user.click(await screen.findByRole('button', { name: 'Delete Graphs.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(screen.queryByText('Delete its files first.')).not.toBeInTheDocument())
    const free = screen.getByRole('button', { name: `Delete ${PARENT_TITLE}` })
    expect(free).not.toHaveAttribute('aria-disabled')
    await user.click(free)
    expect(screen.getByRole('group', { name: `Confirm deleting ${PARENT_TITLE}` })).toBeInTheDocument()
  })

  it('refreshes the list and the note after an upload: the file appears and the hint shows up', async () => {
    const { calls } = parentServer('notes', [])
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)
    await user.click(await screen.findByRole('button', { name: PARENT_TITLE }))
    await screen.findByText('No files yet.')
    expect(screen.queryByText('Delete its files first.')).not.toBeInTheDocument()

    await user.upload(screen.getByLabelText('Attach file'), pdf('Graphs.pdf'))
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByText('Graphs.pdf', { selector: '.file-name' })).toBeInTheDocument()
    expect(await screen.findByText('Delete its files first.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Delete ${PARENT_TITLE}` })).toHaveAttribute('aria-disabled', 'true')
    // The count lives in the list; the open note's own text is not loaded again for nothing.
    expect(callKeys(calls).filter((key) => key === `GET /api/notes/${PARENT_ID}`)).toHaveLength(1)
    expect(callKeys(calls).filter((key) => key === 'GET /api/notes').length).toBeGreaterThanOrEqual(2)
  })

  it('still shows the server message when it refuses the delete with 409 although the count was 0', async () => {
    parentServer('notes', [], () =>
      failure({ status: 409, code: 'CONFLICT', message: 'Note still has files' }),
    )
    const user = userEvent.setup()
    renderSignedIn(<NotesPage />)
    await user.click(await screen.findByRole('button', { name: PARENT_TITLE }))
    await user.click(await screen.findByRole('button', { name: `Delete ${PARENT_TITLE}` }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('still has files attached, so it cannot be deleted')
  })
})

describe('files in a resource', () => {
  it('has a Files button with the count that opens and closes the section', async () => {
    const { calls } = parentServer('resources', [fileItem('f1', 'Graphs.pdf')])
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPage />)

    const toggle = await screen.findByRole('button', { name: `Files (1) of ${PARENT_TITLE}` })
    expect(toggle).toHaveAttribute('aria-expanded', 'false')
    expect(callKeys(calls).some((key) => key.includes('/files'))).toBe(false)

    expect(toggle).not.toHaveAttribute('aria-controls')
    await user.click(toggle)
    expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const files = await screen.findByRole('region', { name: `Files of ${PARENT_TITLE}` })
    // The button points at the section it opens.
    expect(files.id).not.toBe('')
    expect(toggle).toHaveAttribute('aria-controls', files.id)
    expect(await within(files).findByText('Graphs.pdf')).toBeInTheDocument()

    await user.click(toggle)
    expect(screen.queryByRole('region', { name: `Files of ${PARENT_TITLE}` })).not.toBeInTheDocument()
  })

  it('shows the Delete hint while it has files; uploading and deleting refresh the count', async () => {
    parentServer('resources', [])
    const user = userEvent.setup()
    renderSignedIn(<ResourcesPage />)
    await user.click(await screen.findByRole('button', { name: `Files (0) of ${PARENT_TITLE}` }))
    await screen.findByText('No files yet.')
    expect(screen.queryByText('Delete its files first.')).not.toBeInTheDocument()

    await user.upload(screen.getByLabelText('Attach file'), pdf('Notes.docx'))
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByText('Notes.docx', { selector: '.file-name' })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: `Files (1) of ${PARENT_TITLE}` })).toBeInTheDocument()
    expect(screen.getByText('Delete its files first.')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: `Delete ${PARENT_TITLE}` })).toHaveAttribute('aria-disabled', 'true')

    await user.click(screen.getByRole('button', { name: 'Delete Notes.docx' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    expect(await screen.findByRole('button', { name: `Files (0) of ${PARENT_TITLE}` })).toBeInTheDocument()
    expect(screen.queryByText('Delete its files first.')).not.toBeInTheDocument()
  })
})

// --- Hardening -----------------------------------------------------------------------------------------

/** Chooses a file without user-event's own focus handling, which would hide what the component does with focus. */
const choose = (file: File) => fireEvent.change(attachInput(), { target: { files: [file] } })
const cancelButton = (name = 'Graphs.pdf') => screen.getByRole('button', { name: `Cancel upload of ${name}` })

describe('complete: timeout and retries', () => {
  it('gives complete a 90 s timeout of its own', async () => {
    renderSection()
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))
    await screen.findByText('Attached Graphs.pdf.')

    expect(timeouts).toContain(90_000)
  })

  it('asks complete again after server failures and lost answers, waiting 1 s, 3 s and 6 s', async () => {
    const { state } = renderSection()
    state.completeScript = [
      { status: 503, code: 'STORAGE_UNAVAILABLE', message: 'x' },
      'network',
      { status: 500, code: 'INTERNAL_ERROR', message: 'x' },
    ]
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByText('Attached Graphs.pdf.')).toBeInTheDocument()
    expect(state.completeCalls).toBe(4)
    expect(retryWaits()).toEqual([1000, 3000, 6000])
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(await screen.findByText('Graphs.pdf', { selector: '.file-name' })).toBeInTheDocument()
  })

  it.each(['UPLOAD_IN_PROGRESS', 'UPLOAD_CHANGED'])('asks again after 409 %s', async (code) => {
    const { state } = renderSection()
    state.completeScript = [{ status: 409, code, message: 'x' }]
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByText('Attached Graphs.pdf.')).toBeInTheDocument()
    expect(state.completeCalls).toBe(2)
    expect(retryWaits()).toEqual([1000])
  })

  it('does not add the file twice when the first answer was lost but the file was stored', async () => {
    const { state } = renderSection()
    state.completeScript = ['lost']
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByText('Attached Graphs.pdf.')).toBeInTheDocument()
    expect(state.files).toHaveLength(1)
    expect(state.completeCalls).toBe(2)
  })

  it('does not retry an answer that will not change: one call for a rejected file', async () => {
    const { state } = renderSection()
    state.completeFails = { status: 422, code: 'FILE_REJECTED', message: 'The file is not a valid PDF.' }
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByRole('alert')).toHaveTextContent('The file is not a valid PDF.')
    expect(state.completeCalls).toBe(1)
    expect(retryWaits()).toEqual([])
  })

  it('after three retries: cancels quietly, refreshes the list (a stored file shows up) and says it could not confirm', async () => {
    const { state, calls } = renderSection()
    // The first call stores the file but its answer is lost; the three retries cannot reach the server.
    state.completeScript = ['lost', 'network', 'network', 'network']
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    const listCalls = () => callKeys(calls).filter((key) => key === 'GET /api/notes/p1/files').length
    const before = listCalls()
    act(() => xhr.respond(200))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'We could not confirm the upload. If the file does not appear in the list, attach it again.',
    )
    expect(state.completeCalls).toBe(4)
    expect(retryWaits()).toEqual([1000, 3000, 6000])
    await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
    // The list was refetched, so the file that did complete is there.
    await waitFor(() => expect(listCalls()).toBeGreaterThan(before))
    expect(await screen.findByText('Graphs.pdf', { selector: '.file-name' })).toBeInTheDocument()
    expect(screen.queryByText('Attached Graphs.pdf.')).not.toBeInTheDocument()
    expect(attachInput()).toBeEnabled()
  })

  it.each([
    ['STORAGE_UNAVAILABLE', 503],
    ['INTERNAL_ERROR', 500],
  ])('says it could not confirm when complete keeps failing with %s', async (code, status) => {
    const { state } = renderSection()
    state.completeFails = { status, code, message: 'x' }
    const user = userEvent.setup()
    await screen.findByText('No files yet.')
    await user.upload(attachInput(), pdf())
    const xhr = await waitForPut()
    act(() => xhr.respond(200))

    expect(await screen.findByRole('alert')).toHaveTextContent('We could not confirm the upload.')
    expect(state.completeCalls).toBe(4)
  })
})

describe('focus during an upload', () => {
  it('keeps focus on Cancel through preparing, uploading and checking, then returns it', async () => {
    const { state, calls } = renderSection()
    const start = gate()
    const complete = gate()
    state.startGate = start.promise
    state.completeGate = complete.promise
    await screen.findByText('No files yet.')

    choose(pdf())
    // Preparing: the chooser is disabled, so focus must already be on Cancel, not on <body>.
    await waitFor(() => expect(cancelButton()).toHaveFocus())
    expect(attachInput()).toBeDisabled()
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '0')
    // The same text for preparing and uploading: no extra announcement.
    expect(screen.getByText('Uploading Graphs.pdf…')).toBeInTheDocument()

    start.open()
    const xhr = await waitForPut()
    expect(cancelButton()).toHaveFocus()
    act(() => xhr.progress(1, 2))
    expect(cancelButton()).toHaveFocus()

    act(() => xhr.respond(200))
    // Checking: Cancel is still there (and still focused), but cannot be used any more.
    expect(await screen.findByText('Checking Graphs.pdf…')).toBeInTheDocument()
    expect(cancelButton()).toHaveFocus()
    expect(cancelButton()).toHaveAttribute('aria-disabled', 'true')
    act(() => cancelButton().click())
    expect(xhr.aborted).toBe(false)
    expect(callKeys(calls).some((key) => key.startsWith('DELETE'))).toBe(false)

    complete.open()
    const name = await screen.findByText('Graphs.pdf', { selector: '.file-name' })
    await waitFor(() => expect(name).toHaveFocus())
  })

  it('can cancel while the upload is still being prepared: no PUT is made and the upload is cancelled', async () => {
    const { state, calls } = renderSection()
    const start = gate()
    state.startGate = start.promise
    await screen.findByText('No files yet.')
    choose(pdf())
    await waitFor(() => expect(cancelButton()).toHaveFocus())

    act(() => cancelButton().click())
    start.open()

    expect(await screen.findByText('Upload cancelled.')).toBeInTheDocument()
    expect(FakeXhr.instances).toHaveLength(0)
    await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
    expect(attachInput()).toBeEnabled()
    await waitFor(() => expect(attachInput()).toHaveFocus())
  })

  it('does not pull focus away from where the user went while the new file was still loading', async () => {
    const { state } = renderSection('notes', [fileItem('f0', 'Existing.pdf')])
    await screen.findByText('Existing.pdf')
    choose(pdf())
    const xhr = await waitForPut()
    // The list refetch after complete is held back.
    const list = gate()
    state.listGate = list.promise
    act(() => xhr.respond(200))
    await screen.findByText('Attached Graphs.pdf.')
    await waitFor(() => expect(attachInput()).toHaveFocus())

    // The user moves on to another file's link.
    const link = screen.getByRole('link', { name: 'Download Existing.pdf' })
    link.focus()
    list.open()
    await screen.findByText('Graphs.pdf', { selector: '.file-name' })

    expect(link).toHaveFocus()
  })
})

describe('messages', () => {
  it('announces the same failure again when it happens again', async () => {
    renderSection()
    await screen.findByText('No files yet.')
    const empty = new File([], 'Empty.pdf')

    choose(empty)
    const first = await screen.findByRole('alert')
    choose(empty)

    await waitFor(() => expect(first).not.toBeInTheDocument())
    expect(screen.getByRole('alert')).toHaveTextContent('This file is empty.')
  })

  it('maps a PUT that throws at once (open or send) to the normal upload-failed message and cancels', async () => {
    const { calls } = renderSection()
    await screen.findByText('No files yet.')
    FakeXhr.throwOn = 'send'

    choose(pdf())

    expect(await screen.findByRole('alert')).toHaveTextContent('The upload failed. Check your connection and try again.')
    await waitFor(() => expect(callKeys(calls)).toContain('DELETE /api/notes/p1/files/uploads/u1'))
    expect(attachInput()).toBeEnabled()
  })
})

describe('ids in URLs', () => {
  it('encodes the parent id and the file id in every files URL and link', async () => {
    const parentId = 'a b/c'
    const fileId = 'f 1/x'
    const deletes: string[] = []
    fakeServer({
      'GET /api/notes/a%20b%2Fc/files': () => json(200, [fileItem(fileId, 'Graphs.pdf')]),
      'DELETE /api/notes/a%20b%2Fc/files/f%201%2Fx': () => {
        deletes.push('deleted')
        return emptyResponse()
      },
    })
    const user = userEvent.setup()
    renderSignedIn(<FilesSection parent="notes" parentId={parentId} parentTitle={PARENT_TITLE} />)

    const link = await screen.findByRole('link', { name: 'Download Graphs.pdf' })
    expect(link).toHaveAttribute('href', 'http://api.test/api/notes/a%20b%2Fc/files/f%201%2Fx/download?disposition=attachment')
    await user.click(screen.getByRole('button', { name: 'Delete Graphs.pdf' }))
    await user.click(screen.getByRole('button', { name: 'Yes, delete' }))
    await waitFor(() => expect(deletes).toEqual(['deleted']))
  })
})
