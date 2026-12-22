import { useCallback, useEffect, useRef, useState } from 'react'
import { useDispatch } from 'react-redux'
import { normalizeApiError } from '../../services/api-error.ts'
import { checkFile } from './file-checks.ts'
import {
  type FileItem,
  type FileParent,
  type ParentRef,
  type UploadTicket,
  refreshFileTags,
  useCancelUploadMutation,
  useCompleteUploadMutation,
  useStartUploadMutation,
} from './filesApi.ts'
import { UploadError, uploadToStorage } from './uploader.ts'

export type UploadPhase = 'idle' | 'preparing' | 'uploading' | 'finishing'

/** A failed upload: our own text, or an API error the shared error component can show. `id` is new every time. */
export type UploadFailure = ({ text: string } | { api: unknown }) & { id: number }

const PUT_FAILED = 'The upload failed. Check your connection and try again.'
const STORAGE_DOWN = 'File storage is not available right now.'
const UNCONFIRMED = 'We could not confirm the upload. If the file does not appear in the list, attach it again.'

/** `complete` is idempotent, so it is safe to ask again. The waits (ms) before retry 1, 2 and 3. */
export const COMPLETE_RETRY_DELAYS_MS = [1000, 3000, 6000]

/** The server's own message is shown for these: it says exactly what is wrong. */
const SERVER_MESSAGE_CODES = new Set(['STORAGE_QUOTA_EXCEEDED', 'FILE_REJECTED', 'FILE_NAME_INVALID', 'FILE_TYPE_NOT_ALLOWED'])

const FIXED_TEXT_BY_CODE: Record<string, string> = {
  UPLOAD_EXPIRED: 'The upload took too long. Try again.',
  STORAGE_UNAVAILABLE: STORAGE_DOWN,
  STORAGE_NOT_CONFIGURED: STORAGE_DOWN,
  UPLOAD_NOT_RECEIVED: 'The file did not arrive in storage. Try again.',
  UPLOAD_CANCELLED: 'The upload was cancelled.',
}

function describeFailure(failure: unknown, parent: FileParent): { text: string } | { api: unknown } {
  const error = normalizeApiError(failure)
  if (SERVER_MESSAGE_CODES.has(error.code) && error.message) return { text: error.message }
  const fixed = FIXED_TEXT_BY_CODE[error.code]
  if (fixed) return { text: fixed }
  if (error.status === 404) {
    return { text: `This ${parent === 'notes' ? 'note' : 'resource'} no longer exists. Reload the list.` }
  }
  return { api: failure }
}

/**
 * Whether asking `complete` again can help: the answer may have been lost (network, timeout), the
 * server may have failed (5xx) or another check may still be running or have seen a changed object.
 */
function canRetryComplete(failure: unknown): boolean {
  const error = normalizeApiError(failure)
  return (
    error.kind === 'network' ||
    error.kind === 'timeout' ||
    (error.status !== undefined && error.status >= 500) ||
    error.code === 'UPLOAD_IN_PROGRESS' ||
    error.code === 'UPLOAD_CHANGED'
  )
}

/** Resolves after `ms`, or at once when `signal` aborts. */
function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const done = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    signal.addEventListener('abort', done, { once: true })
  })
}

export interface FileUpload {
  phase: UploadPhase
  /** Name of the file being sent (empty when idle). */
  fileName: string
  /** 0–100. */
  percent: number
  failure: UploadFailure | null
  /** Result of the last finished upload ("Attached X." / "Upload cancelled."). `id` is new every time. */
  notice: { text: string; id: number } | null
  /** Starts the upload after the client-side checks. Ignored while one is running. */
  start: (file: File) => Promise<void>
  /** Aborts the PUT and cancels the upload on the server. Possible until the file is being checked. */
  cancel: () => void
}

/**
 * One upload at a time: checks → startUpload → PUT with progress → completeUpload.
 * Cancelling (or leaving the page) aborts the PUT and tells the server to drop the upload.
 */
export function useFileUpload(ref: ParentRef, onUploaded: (file: FileItem) => void): FileUpload {
  const { parent, parentId } = ref
  const dispatch = useDispatch()
  const [phase, setPhase] = useState<UploadPhase>('idle')
  const [fileName, setFileName] = useState('')
  const [percent, setPercent] = useState(0)
  const [failure, setFailure] = useState<UploadFailure | null>(null)
  const [notice, setNotice] = useState<FileUpload['notice']>(null)
  const [startUpload] = useStartUploadMutation()
  const [completeUpload] = useCompleteUploadMutation()
  const [cancelUpload] = useCancelUploadMutation()
  const controllerRef = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  const phaseRef = useRef<UploadPhase>('idle')
  const messageId = useRef(0)
  const onUploadedRef = useRef(onUploaded)
  useEffect(() => {
    onUploadedRef.current = onUploaded
  })

  // Leaving while an upload runs (e.g. the note is collapsed) cancels it; the flow below cleans up.
  useEffect(() => () => controllerRef.current?.abort(), [])

  const enter = useCallback((next: UploadPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const start = useCallback(
    async (file: File) => {
      if (busyRef.current) return
      const fail = (problem: { text: string } | { api: unknown }) => setFailure({ ...problem, id: ++messageId.current })
      setFailure(null)
      setNotice(null)

      const checked = checkFile(file)
      if (!checked.ok) {
        fail({ text: checked.message })
        return
      }

      busyRef.current = true
      const controller = new AbortController()
      controllerRef.current = controller
      const scope = { parent, parentId }
      // Asks `complete` again after a lost answer or a server failure; null when it never answered.
      const completeWithRetry = async (uploadId: string, signal: AbortSignal): Promise<FileItem | null> => {
        for (let attempt = 0; ; attempt += 1) {
          try {
            return await completeUpload({ ...scope, uploadId }).unwrap()
          } catch (problem) {
            if (!canRetryComplete(problem)) throw problem
            const delay = COMPLETE_RETRY_DELAYS_MS[attempt]
            if (delay === undefined || signal.aborted) return null
            await wait(delay, signal)
          }
        }
      }
      let ticket: UploadTicket | null = null
      // Best effort: a failed cancel only leaves the upload to expire by itself.
      const cancelQuietly = () => {
        if (ticket) void cancelUpload({ ...scope, uploadId: ticket.uploadId }).unwrap().catch(() => undefined)
      }

      setFileName(file.name)
      setPercent(0)
      enter('preparing')
      try {
        ticket = await startUpload({
          ...scope,
          fileName: file.name,
          fileSize: file.size,
          contentType: checked.contentType,
        }).unwrap()

        enter('uploading')
        await uploadToStorage(ticket.upload, file, {
          signal: controller.signal,
          onProgress: ({ loaded, total }) => setPercent(Math.min(100, Math.round((loaded / total) * 100))),
        })

        enter('finishing')
        setPercent(100)
        const stored = await completeWithRetry(ticket.uploadId, controller.signal)
        if (!stored) {
          // Still no answer: the file may or may not have been stored. Tidy up, refresh what the
          // list shows (a file that did complete appears there), and say that we cannot tell.
          cancelQuietly()
          dispatch(refreshFileTags(scope))
          fail({ text: UNCONFIRMED })
          return
        }
        setNotice({ text: `Attached ${stored.fileName}.`, id: ++messageId.current })
        onUploadedRef.current(stored)
      } catch (problem) {
        if (problem instanceof UploadError) {
          cancelQuietly()
          if (problem.reason === 'aborted') setNotice({ text: 'Upload cancelled.', id: ++messageId.current })
          else fail({ text: PUT_FAILED })
        } else {
          if (normalizeApiError(problem).code === 'UPLOAD_NOT_RECEIVED') cancelQuietly()
          fail(describeFailure(problem, parent))
        }
      } finally {
        busyRef.current = false
        controllerRef.current = null
        enter('idle')
        setPercent(0)
        setFileName('')
      }
    },
    [parent, parentId, startUpload, completeUpload, cancelUpload, dispatch, enter],
  )

  // Once the file is being checked it can no longer be cancelled.
  const cancel = useCallback(() => {
    if (phaseRef.current === 'preparing' || phaseRef.current === 'uploading') controllerRef.current?.abort()
  }, [])

  return { phase, fileName, percent, failure, notice, start, cancel }
}
