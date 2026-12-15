import type { FetchBaseQueryError } from '@reduxjs/toolkit/query'
import { z } from 'zod'

export interface ApiError {
  kind: 'http' | 'network' | 'timeout' | 'unknown'
  status?: number
  code: string
  message: string
  errors: string[]
  requestId?: string
  retryable: boolean
}

const errorBodySchema = z.object({
  statusCode: z.number(),
  code: z.string().min(1),
  message: z.string(),
  errors: z.array(z.string()).optional(),
  requestId: z.string().optional(),
})

const UNAVAILABLE_STATUSES = new Set([502, 503, 504])

const SERVER_MESSAGE = 'Something went wrong on our side. Please try again.'

const MESSAGE_BY_CODE: Record<string, string> = {
  NETWORK_ERROR:
    'Cannot reach the server. Check your connection and try again.',
  TIMEOUT: 'The server took too long to answer. Please try again.',
  UNKNOWN: 'Something unexpected happened. Please try again.',
  UNAUTHORIZED: 'Your session has expired. Please sign in again.',
  FORBIDDEN: 'You do not have permission to do this.',
  TOO_MANY_REQUESTS: 'Too many requests. Please wait a moment and try again.',
  PAYLOAD_TOO_LARGE: 'The request is too large.',
}

function messageFor(status: number | undefined, code: string, serverMessage?: string) {
  const fixed = MESSAGE_BY_CODE[code]
  if (fixed) return fixed
  if (status !== undefined && status >= 500) return SERVER_MESSAGE
  return serverMessage || `The request failed (${status ?? 'unknown'}).`
}

function fromStatus(
  status: number,
  body: unknown,
  fallbackRequestId?: string,
): ApiError {
  const parsed = errorBodySchema.safeParse(body)

  const code = parsed.success ? parsed.data.code : status >= 500 ? 'INTERNAL_ERROR' : `HTTP_${status}`
  const retryable = status >= 500 ? UNAVAILABLE_STATUSES.has(status) : status === 408 || status === 429

  return {
    kind: 'http',
    status,
    code,
    message: messageFor(status, code, parsed.success ? parsed.data.message : undefined),
    errors: parsed.success ? (parsed.data.errors ?? []) : [],
    requestId: parsed.success ? parsed.data.requestId : fallbackRequestId,
    retryable,
  }
}

export function isApiError(value: unknown): value is ApiError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.kind === 'string' &&
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    Array.isArray(candidate.errors) &&
    typeof candidate.retryable === 'boolean'
  )
}

function isFetchBaseQueryError(value: unknown): value is FetchBaseQueryError {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    (typeof (value as { status: unknown }).status === 'number' ||
      typeof (value as { status: unknown }).status === 'string')
  )
}

export function normalizeApiError(error: unknown, requestId?: string): ApiError {
  if (isApiError(error)) return error

  if (isFetchBaseQueryError(error)) {
    switch (error.status) {
      case 'FETCH_ERROR':
        return {
          kind: 'network',
          code: 'NETWORK_ERROR',
          message: MESSAGE_BY_CODE.NETWORK_ERROR,
          errors: [],
          retryable: true,
        }
      case 'TIMEOUT_ERROR':
        return {
          kind: 'timeout',
          code: 'TIMEOUT',
          message: MESSAGE_BY_CODE.TIMEOUT,
          errors: [],
          retryable: true,
        }
      case 'PARSING_ERROR':
        return fromStatus(error.originalStatus, undefined, requestId)
      case 'CUSTOM_ERROR':
        break
      default:
        if (typeof error.status === 'number') {
          return fromStatus(error.status, error.data, requestId)
        }
    }
  }

  return {
    kind: 'unknown',
    code: 'UNKNOWN',
    message: MESSAGE_BY_CODE.UNKNOWN,
    errors: [],
    retryable: false,
  }
}

export function getErrorMessage(error: unknown): string {
  return normalizeApiError(error).message
}
