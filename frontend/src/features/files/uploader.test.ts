import { afterEach, describe, expect, it, vi } from 'vitest'
import { FakeXhr, installFakeXhr } from './fake-xhr.ts'
import { UploadError, uploadToStorage } from './uploader.ts'

afterEach(() => vi.unstubAllGlobals())

const target = {
  url: 'http://storage.test/pending/u1?X-Amz-Signature=abc',
  method: 'PUT',
  headers: { 'Content-Type': 'application/pdf', 'x-amz-meta-note': 'x' },
}
const file = new File(['%PDF-1.7'], 'Graphs.pdf', { type: 'application/pdf' })

describe('uploadToStorage', () => {
  it('sends exactly the ticket request: method, URL, headers, no credentials, the file as body', async () => {
    installFakeXhr()
    const done = uploadToStorage(target, file)
    const xhr = FakeXhr.instances[0]

    expect(FakeXhr.instances).toHaveLength(1)
    expect(xhr.method).toBe('PUT')
    expect(xhr.url).toBe(target.url)
    expect(xhr.headers).toEqual(target.headers)
    expect(xhr.withCredentials).toBe(false)
    expect(xhr.body).toBe(file)

    xhr.respond(200)
    await expect(done).resolves.toBeUndefined()
  })

  it('resolves on any 2xx answer', async () => {
    installFakeXhr()
    const done = uploadToStorage(target, file)
    FakeXhr.instances[0].respond(204)
    await expect(done).resolves.toBeUndefined()
  })

  it('reports progress only when the total is known', () => {
    installFakeXhr()
    const onProgress = vi.fn()
    void uploadToStorage(target, file, { onProgress })
    const xhr = FakeXhr.instances[0]

    xhr.progress(2, 8)
    xhr.upload.onprogress?.({ lengthComputable: false, loaded: 5, total: 0 })

    expect(onProgress).toHaveBeenCalledTimes(1)
    expect(onProgress).toHaveBeenCalledWith({ loaded: 2, total: 8 })
  })

  it('rejects with the status when storage refuses', async () => {
    installFakeXhr()
    const done = uploadToStorage(target, file)
    FakeXhr.instances[0].respond(403)
    await expect(done).rejects.toMatchObject({ name: 'UploadError', reason: 'http', status: 403 })
  })

  it('rejects with reason network on a network error', async () => {
    installFakeXhr()
    const done = uploadToStorage(target, file)
    FakeXhr.instances[0].fail()
    await expect(done).rejects.toMatchObject({ reason: 'network' })
  })

  it('aborts the request when the signal fires', async () => {
    installFakeXhr()
    const controller = new AbortController()
    const done = uploadToStorage(target, file, { signal: controller.signal })
    controller.abort()

    expect(FakeXhr.instances[0].aborted).toBe(true)
    await expect(done).rejects.toBeInstanceOf(UploadError)
    await expect(done).rejects.toMatchObject({ reason: 'aborted' })
  })

  it.each(['open', 'send'] as const)('rejects as a network failure when %s throws at once', async (step) => {
    installFakeXhr()
    FakeXhr.throwOn = step
    await expect(uploadToStorage(target, file)).rejects.toMatchObject({ name: 'UploadError', reason: 'network' })
  })

  it('does not set Content-Length: the browser sends the size of the body itself', () => {
    installFakeXhr()
    void uploadToStorage({ ...target, headers: { 'Content-Type': 'application/pdf' } }, file)
    expect(Object.keys(FakeXhr.instances[0].headers).map((name) => name.toLowerCase())).not.toContain('content-length')
  })

  it('does not even open a request when the signal is already aborted', async () => {
    installFakeXhr()
    const controller = new AbortController()
    controller.abort()
    await expect(uploadToStorage(target, file, { signal: controller.signal })).rejects.toMatchObject({
      reason: 'aborted',
    })
    expect(FakeXhr.instances).toHaveLength(0)
  })
})
