import { describe, expect, it } from 'vitest'
import { getErrorMessage, isApiError, normalizeApiError } from './api-error.ts'

const backendBody = (over: Record<string, unknown> = {}) => ({
  statusCode: 404,
  code: 'NOT_FOUND',
  message: 'Record not found',
  requestId: 'req-1',
  ...over,
})

describe('normalizeApiError', () => {
  it('reads the backend error shape', () => {
    expect(normalizeApiError({ status: 404, data: backendBody() })).toEqual({
      kind: 'http',
      status: 404,
      code: 'NOT_FOUND',
      message: 'Record not found',
      errors: [],
      requestId: 'req-1',
      retryable: false,
    })
  })

  it('keeps the validation problems', () => {
    const error = normalizeApiError({
      status: 400,
      data: backendBody({
        statusCode: 400,
        code: 'VALIDATION_FAILED',
        message: 'Validation failed',
        errors: ['name: Too small', 'color: Invalid'],
      }),
    })

    expect(error.code).toBe('VALIDATION_FAILED')
    expect(error.errors).toEqual(['name: Too small', 'color: Invalid'])
    expect(error.retryable).toBe(false)
  })

  it('never shows the server text of a 5xx, only the request id', () => {
    const error = normalizeApiError({
      status: 500,
      data: backendBody({
        statusCode: 500,
        code: 'INTERNAL_ERROR',
        message: 'relation "x" does not exist',
      }),
    })

    expect(error.message).toBe('Something went wrong on our side. Please try again.')
    expect(error.message).not.toContain('relation')
    expect(error.requestId).toBe('req-1')
    expect(error.retryable).toBe(false)
  })

  it('treats 502, 503 and 504 as retryable, and 429 and 408 too', () => {
    for (const status of [502, 503, 504, 429, 408]) {
      expect(normalizeApiError({ status, data: undefined }).retryable).toBe(true)
    }
    for (const status of [400, 401, 403, 404, 409, 500]) {
      expect(normalizeApiError({ status, data: undefined }).retryable).toBe(false)
    }
  })

  it('handles an HTML error page from the proxy (not JSON)', () => {
    const error = normalizeApiError(
      { status: 'PARSING_ERROR', originalStatus: 502, data: '<html>Bad Gateway</html>', error: 'x' },
      'edge-7',
    )

    expect(error).toMatchObject({
      kind: 'http',
      status: 502,
      code: 'INTERNAL_ERROR',
      retryable: true,
      requestId: 'edge-7',
    })
    expect(JSON.stringify(error)).not.toContain('Bad Gateway')
  })

  it('uses fixed wording for sign-in and permission problems', () => {
    expect(normalizeApiError({ status: 401, data: backendBody({ code: 'UNAUTHORIZED', message: 'x' }) }).message)
      .toBe('Your session has expired. Please sign in again.')
    expect(normalizeApiError({ status: 403, data: backendBody({ code: 'FORBIDDEN', message: 'x' }) }).message)
      .toBe('You do not have permission to do this.')
  })

  it('falls back to HTTP_<status> for a body in an unknown shape', () => {
    const error = normalizeApiError({ status: 418, data: { oops: true } })

    expect(error.code).toBe('HTTP_418')
    expect(error.message).toBe('The request failed (418).')
  })

  it('maps a failed fetch to a retryable network error', () => {
    expect(normalizeApiError({ status: 'FETCH_ERROR', error: 'TypeError: Failed to fetch' })).toEqual({
      kind: 'network',
      code: 'NETWORK_ERROR',
      message: 'Cannot reach the server. Check your connection and try again.',
      errors: [],
      retryable: true,
    })
  })

  it('maps a timeout', () => {
    expect(normalizeApiError({ status: 'TIMEOUT_ERROR', error: 'x' })).toMatchObject({
      kind: 'timeout',
      code: 'TIMEOUT',
      retryable: true,
    })
  })

  it('hides the message of an exception thrown inside a query', () => {
    const error = normalizeApiError({ name: 'Error', message: 'secret internal detail' })

    expect(error).toMatchObject({ kind: 'unknown', code: 'UNKNOWN', retryable: false })
    expect(JSON.stringify(error)).not.toContain('secret')
  })

  it('returns an ApiError unchanged and survives garbage input', () => {
    const once = normalizeApiError({ status: 404, data: backendBody() })

    expect(normalizeApiError(once)).toBe(once)
    for (const garbage of [undefined, null, 'boom', 42, {}]) {
      expect(isApiError(normalizeApiError(garbage))).toBe(true)
    }
    expect(getErrorMessage(undefined)).toBe('Something unexpected happened. Please try again.')
  })
})
