import { api } from '../../services/api.ts'
import { cleanParams } from '../library/list-params.ts'
import type { DirectionRef, Page, TopicRef } from '../library/types.ts'

// Types and endpoints for Learning Sessions. They mirror docs/architecture/sessions-api.md;
// change both together.

export type LearningSessionType = 'TIMER' | 'MANUAL'
export type LearningSessionState = 'RUNNING' | 'PAUSED' | 'COMPLETED'

/** Every "start" button shares one in-flight state through this key, so a second click elsewhere is blocked. */
export const START_KEY = 'start-session'

export const SESSION_TYPES: readonly LearningSessionType[] = ['TIMER', 'MANUAL']

export interface SessionPause {
  pausedAt: string
  /** null while the pause is still open. */
  resumedAt: string | null
}

export interface LearningSession {
  id: string
  type: LearningSessionType
  state: LearningSessionState
  direction: DirectionRef
  topic: TopicRef | null
  title: string | null
  notes: string | null
  startedAt: string
  endedAt: string | null
  /** Active seconds (pauses excluded); null while the session is open. */
  durationSeconds: number | null
  pauses: SessionPause[]
  createdAt: string
  updatedAt: string
}

export interface ActiveSessionResponse {
  /** The open session (RUNNING or PAUSED), if any. */
  session: LearningSession | null
  /** The server's clock, so the browser can correct its own (see useServerOffset). */
  serverTime: string
}

export interface SessionPageResponse extends Page<LearningSession> {
  /** Sum of durationSeconds over ALL rows matching the filter, not only this page. */
  totalSeconds: number
}

export interface SessionListParams {
  /** Filter `from <= startedAt < to`, both ISO instants. */
  from?: string
  to?: string
  directionId?: string
  topicId?: string
  type?: LearningSessionType
  page?: number
  pageSize?: number
}

export interface StartSessionRequest {
  directionId: string
  topicId?: string | null
  title?: string | null
  notes?: string | null
}

export interface StopSessionRequest {
  id: string
  /** Stop at an earlier time (ISO instant); the server's "now" when left out. */
  endedAt?: string
}

export interface LogSessionRequest extends StartSessionRequest {
  startedAt: string
  durationMinutes: number
}

export interface UpdateSessionRequest {
  id: string
  directionId?: string
  topicId?: string | null
  title?: string | null
  notes?: string | null
  startedAt?: string
  durationMinutes?: number
}

const SESSION_LIST = { type: 'LearningSession' as const, id: 'LIST' }
const sessionTag = (id: string) => ({ type: 'LearningSession' as const, id })

/**
 * Tags to refresh after a write. Success obviously changes things; a 404 or 409 means the
 * session was changed or removed elsewhere (another tab, another device), so the open session
 * and the history are re-read. Other failures (400, network) changed nothing on the server.
 */
function refreshAfter(error: { status?: number } | undefined, extra: ReturnType<typeof sessionTag>[] = []) {
  const stale = !error || error.status === 404 || error.status === 409
  return stale ? [{ type: 'ActiveSession' as const }, SESSION_LIST, ...extra] : []
}

const pathOf = (id: string) => `/learning-sessions/${encodeURIComponent(id)}`

export const sessionsApi = api.injectEndpoints({
  endpoints: (build) => ({
    getActiveSession: build.query<ActiveSessionResponse, void>({
      query: () => '/learning-sessions/active',
      providesTags: ['ActiveSession'],
    }),

    getSessions: build.query<SessionPageResponse, SessionListParams>({
      query: (params) => ({ url: '/learning-sessions', params: cleanParams(params) }),
      providesTags: (result) => [SESSION_LIST, ...(result?.items ?? []).map(({ id }) => sessionTag(id))],
    }),

    startSession: build.mutation<LearningSession, StartSessionRequest>({
      query: (body) => ({ url: '/learning-sessions/start', method: 'POST', body }),
      // Write the answer into the cached /active answer at once: the refetch that follows the
      // invalidation then only confirms it, so the bar never shows the old state (or "No session
      // running" right after a start) while it waits.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled
          dispatch(
            sessionsApi.util.updateQueryData('getActiveSession', undefined, (draft) => {
              draft.session = data
            }),
          )
        } catch {
          // A failed write changed nothing; the caller shows the error.
        }
      },
      invalidatesTags: (_result, error) => refreshAfter(error),
    }),

    pauseSession: build.mutation<LearningSession, string>({
      query: (id) => ({ url: `${pathOf(id)}/pause`, method: 'POST' }),
      // Write the answer into the cached /active answer at once: the refetch that follows the
      // invalidation then only confirms it, so the bar never shows the old state (or "No session
      // running" right after a start) while it waits.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled
          dispatch(
            sessionsApi.util.updateQueryData('getActiveSession', undefined, (draft) => {
              draft.session = data
            }),
          )
        } catch {
          // A failed write changed nothing; the caller shows the error.
        }
      },
      invalidatesTags: (_result, error, id) => refreshAfter(error, [sessionTag(id)]),
    }),

    resumeSession: build.mutation<LearningSession, string>({
      query: (id) => ({ url: `${pathOf(id)}/resume`, method: 'POST' }),
      // Write the answer into the cached /active answer at once: the refetch that follows the
      // invalidation then only confirms it, so the bar never shows the old state (or "No session
      // running" right after a start) while it waits.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          const { data } = await queryFulfilled
          dispatch(
            sessionsApi.util.updateQueryData('getActiveSession', undefined, (draft) => {
              draft.session = data
            }),
          )
        } catch {
          // A failed write changed nothing; the caller shows the error.
        }
      },
      invalidatesTags: (_result, error, id) => refreshAfter(error, [sessionTag(id)]),
    }),

    stopSession: build.mutation<LearningSession, StopSessionRequest>({
      query: ({ id, endedAt }) => ({
        url: `${pathOf(id)}/stop`,
        method: 'POST',
        // Always a JSON object: `{}` means "stop now", and the server's strict body schema accepts it.
        body: endedAt ? { endedAt } : {},
      }),
      // Write the answer into the cached /active answer at once: the refetch that follows the
      // invalidation then only confirms it, so the bar never shows the old state (or "No session
      // running" right after a start) while it waits.
      onQueryStarted: async (_arg, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled
          dispatch(
            sessionsApi.util.updateQueryData('getActiveSession', undefined, (draft) => {
              draft.session = null
            }),
          )
        } catch {
          // A failed write changed nothing; the caller shows the error.
        }
      },
      invalidatesTags: (_result, error, { id }) => refreshAfter(error, [sessionTag(id)]),
    }),

    logSession: build.mutation<LearningSession, LogSessionRequest>({
      query: (body) => ({ url: '/learning-sessions', method: 'POST', body }),
      invalidatesTags: (_result, error) => refreshAfter(error),
    }),

    updateSession: build.mutation<LearningSession, UpdateSessionRequest>({
      query: ({ id, ...body }) => ({ url: pathOf(id), method: 'PATCH', body }),
      invalidatesTags: (_result, error, { id }) => refreshAfter(error, [sessionTag(id)]),
    }),

    deleteSession: build.mutation<void, string>({
      query: (id) => ({ url: pathOf(id), method: 'DELETE' }),
      // Deleting from the history never touches the open session, but discarding it does; the
      // cache is only emptied when the deleted session was the open one.
      onQueryStarted: async (id, { dispatch, queryFulfilled }) => {
        try {
          await queryFulfilled
          dispatch(
            sessionsApi.util.updateQueryData('getActiveSession', undefined, (draft) => {
              if (draft.session?.id === id) draft.session = null
            }),
          )
        } catch {
          // Nothing changed; the caller shows the error.
        }
      },
      // Not the session's own tag: an open detail view would refetch a session that no longer exists.
      invalidatesTags: (_result, error) => refreshAfter(error),
    }),
  }),
})

export const {
  useGetActiveSessionQuery,
  useGetSessionsQuery,
  useStartSessionMutation,
  usePauseSessionMutation,
  useResumeSessionMutation,
  useStopSessionMutation,
  useLogSessionMutation,
  useUpdateSessionMutation,
  useDeleteSessionMutation,
} = sessionsApi
