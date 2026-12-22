// Sends a file's bytes straight to storage with the presigned request from `startUpload`.
// XMLHttpRequest is used instead of fetch only because fetch has no upload progress.

/** Where and how to send the bytes: the `upload` part of an UploadTicket. */
export interface UploadTarget {
  url: string
  method: string
  headers: Record<string, string>
}

export interface UploadProgress {
  loaded: number
  total: number
}

export interface UploadOptions {
  onProgress?: (progress: UploadProgress) => void
  /** Aborting cancels the request and rejects with reason `aborted`. */
  signal?: AbortSignal
}

export type UploadFailureReason = 'network' | 'aborted' | 'http'

/** Why the PUT did not finish. `status` is set for `http` (a non-2xx answer from storage). */
export class UploadError extends Error {
  readonly reason: UploadFailureReason
  readonly status?: number

  constructor(reason: UploadFailureReason, status?: number) {
    super(
      reason === 'aborted'
        ? 'The upload was cancelled.'
        : reason === 'http'
          ? `Storage refused the upload (${status}).`
          : 'The upload could not reach storage.',
    )
    this.name = 'UploadError'
    this.reason = reason
    this.status = status
  }
}

/**
 * PUTs `file` to the presigned URL. It sends exactly the ticket's method, URL and headers:
 * no cookies (`withCredentials = false`) and no CSRF token, because storage is another
 * host and the signature covers only what the ticket lists.
 * Resolves on a 2xx answer. Rejects with an {@link UploadError} otherwise.
 */
export function uploadToStorage(target: UploadTarget, file: File, options: UploadOptions = {}): Promise<void> {
  const { onProgress, signal } = options

  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new UploadError('aborted'))
      return
    }

    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const settle = (finish: () => void) => {
      signal?.removeEventListener('abort', abort)
      finish()
    }

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onProgress?.({ loaded: event.loaded, total: event.total })
    }
    xhr.onload = () =>
      settle(() => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new UploadError('http', xhr.status))))
    xhr.onerror = () => settle(() => reject(new UploadError('network')))
    xhr.ontimeout = () => settle(() => reject(new UploadError('network')))
    xhr.onabort = () => settle(() => reject(new UploadError('aborted')))

    try {
      xhr.open(target.method, target.url)
      xhr.withCredentials = false
      // Content-Length is not set: browsers forbid it and send the size of the body themselves.
      for (const [name, value] of Object.entries(target.headers)) xhr.setRequestHeader(name, value)
      signal?.addEventListener('abort', abort, { once: true })
      xhr.send(file)
    } catch {
      // open/send can throw at once (a malformed URL, an invalid header): the same as a network failure.
      settle(() => reject(new UploadError('network')))
    }
  })
}
