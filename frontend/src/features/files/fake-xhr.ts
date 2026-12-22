import { vi } from 'vitest'

// A stand-in for XMLHttpRequest in tests. It records how the request was made and lets a test
// decide when progress, success or failure happens.

interface ProgressEventLike {
  lengthComputable: boolean
  loaded: number
  total: number
}

export class FakeXhr {
  static instances: FakeXhr[] = []
  /** Makes open() or send() throw at once, like a malformed URL or a blocked request does. */
  static throwOn: 'open' | 'send' | null = null

  method = ''
  url = ''
  headers: Record<string, string> = {}
  withCredentials = false
  body: unknown = null
  sent = false
  aborted = false
  status = 0
  finished = false

  upload: { onprogress: ((event: ProgressEventLike) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  ontimeout: (() => void) | null = null

  constructor() {
    FakeXhr.instances.push(this)
  }

  open(method: string, url: string) {
    if (FakeXhr.throwOn === 'open') throw new DOMException('Invalid URL', 'SyntaxError')
    this.method = method
    this.url = url
  }

  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }

  send(body: unknown) {
    if (FakeXhr.throwOn === 'send') throw new DOMException('Blocked', 'NetworkError')
    this.body = body
    this.sent = true
  }

  abort() {
    if (!this.sent || this.finished) return
    this.aborted = true
    this.finished = true
    this.onabort?.()
  }

  /** Test helper: the browser reports how much has been sent. */
  progress(loaded: number, total: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded, total })
  }

  /** Test helper: storage answers. */
  respond(status: number) {
    this.status = status
    this.finished = true
    this.onload?.()
  }

  /** Test helper: the connection fails (offline, CORS, DNS). */
  fail() {
    this.finished = true
    this.onerror?.()
  }
}

/** Replaces XMLHttpRequest for the current test. The test setup unstubs globals afterwards. */
export function installFakeXhr() {
  FakeXhr.instances = []
  FakeXhr.throwOn = null
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  return FakeXhr
}
