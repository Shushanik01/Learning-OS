import { api } from '../../services/api.ts'
import { cleanParams, tagsAfterWrite } from '../library/list-params.ts'
import type { Page } from '../library/types.ts'

// Types and endpoints for Data Structures & Algorithms. They mirror
// docs/architecture/dsa-api.md (sections 4 and 6); change both together.

export type DsaDifficulty = 'EASY' | 'MEDIUM' | 'HARD'
export type DsaProblemStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'SOLVED' | 'REVIEW'
export type DsaAttemptResult = 'FAILED' | 'SOLVED'

export const DSA_DIFFICULTIES: readonly DsaDifficulty[] = ['EASY', 'MEDIUM', 'HARD']
export const DSA_STATUSES: readonly DsaProblemStatus[] = ['NOT_STARTED', 'IN_PROGRESS', 'SOLVED', 'REVIEW']

export interface DsaPattern {
  id: string
  /** A pattern IS a topic of the `dsa` direction: renaming, moving and deleting use the topic routes. */
  topicId: string
  name: string
  description: string | null
  sortOrder: number
  problemCount: number
  /** Of those, SOLVED or REVIEW. */
  solvedCount: number
  reviewCount: number
}

export interface DsaPatternRef {
  id: string
  topicId: string
  name: string
  isPrimary: boolean
}

export interface DsaProblemSummary {
  id: string
  title: string
  difficulty: DsaDifficulty
  status: DsaProblemStatus
  platform: string | null
  problemUrl: string | null
  /** The primary first, then by the pattern topic's sort order. */
  patterns: DsaPatternRef[]
  attemptCount: number
  lastAttemptAt: string | null
  lastResult: DsaAttemptResult | null
  createdAt: string
  updatedAt: string
}

export interface DsaAttempt {
  id: string
  problemId: string
  result: DsaAttemptResult
  timeSpentSeconds: number | null
  approachNotes: string | null
  mistakes: string | null
  solutionNotes: string | null
  attemptedAt: string
  createdAt: string
  updatedAt: string
}

export interface DsaProblem extends DsaProblemSummary {
  description: string | null
  solutionUrl: string | null
  /** Newest first. */
  attempts: DsaAttempt[]
}

export interface DsaAttemptCreated {
  attempt: DsaAttempt
  problem: DsaProblem
}

export interface DsaSummary {
  totalProblems: number
  /** SOLVED + REVIEW: a REVIEW problem was solved before. */
  solved: number
  review: number
  inProgress: number
  notStarted: number
  byDifficulty: Record<DsaDifficulty, { total: number; solved: number }>
  attempts: { total: number; solved: number; failed: number }
  /** 0..100, or null when there are no attempts. */
  successRate: number | null
  timeSpentSeconds: number
}

export interface DsaProblemListParams {
  patternId?: string
  status?: DsaProblemStatus
  difficulty?: DsaDifficulty
  search?: string
  page?: number
  pageSize?: number
}

export interface DsaProblemFields {
  title?: string
  difficulty?: DsaDifficulty
  status?: DsaProblemStatus
  description?: string | null
  platform?: string | null
  problemUrl?: string | null
  solutionUrl?: string | null
  /** Sent together with `primaryPatternId` or not at all. */
  patternIds?: string[]
  primaryPatternId?: string
}

export interface CreateDsaProblemRequest extends DsaProblemFields {
  title: string
  difficulty: DsaDifficulty
  patternIds: string[]
  primaryPatternId: string
}

export interface UpdateDsaProblemRequest extends DsaProblemFields {
  id: string
}

export interface AttemptNotes {
  timeSpentSeconds?: number | null
  approachNotes?: string | null
  mistakes?: string | null
  solutionNotes?: string | null
}

export interface CreateDsaAttemptRequest extends AttemptNotes {
  problemId: string
  result: DsaAttemptResult
  /** ISO instant; the server's "now" when left out. */
  attemptedAt?: string
}

export interface UpdateDsaAttemptRequest extends AttemptNotes {
  id: string
  /** Not sent; tells the cache which problem to refresh. */
  problemId: string
}

export interface DeleteDsaAttemptRequest {
  id: string
  problemId: string
}

export interface CreateDsaPatternRequest {
  name: string
  description?: string | null
}

export interface RenameDsaPatternRequest {
  /** `pattern.topicId`: renaming uses the topic route. */
  topicId: string
  name?: string
  description?: string | null
}

export interface MoveDsaPatternRequest {
  topicId: string
  /** Index among the patterns, 0 = first. */
  position: number
}

const PROBLEM_LIST = { type: 'DsaProblem' as const, id: 'LIST' }
const PATTERN_LIST = { type: 'DsaPattern' as const, id: 'LIST' }
const problemTag = (id: string) => ({ type: 'DsaProblem' as const, id })
const patternTag = (id: string) => ({ type: 'DsaPattern' as const, id })

/**
 * Any problem or attempt change moves the summary and the pattern counts, so those are always
 * refreshed together with the touched problem and the lists. (A 404 refreshes too, so a problem
 * deleted elsewhere disappears; other failures changed nothing.)
 */
function afterProblemWrite(error: { status?: number } | undefined, problemId?: string) {
  return tagsAfterWrite(error, [
    'DsaSummary' as const,
    'DsaPattern' as const,
    PROBLEM_LIST,
    ...(problemId ? [problemTag(problemId)] : []),
  ])
}

/**
 * A pattern is a topic: its name shows up in topic pickers (Start session), notes, resources and
 * sessions, so the tags the directions feature uses are refreshed too.
 */
const TOPIC_VIEWS = ['Topic', 'Direction', 'Note', 'Resource', 'LearningSession', 'ActiveSession'] as const

const topicPath = (topicId: string) => `/topics/${encodeURIComponent(topicId)}`
const problemPath = (id: string) => `/dsa/problems/${encodeURIComponent(id)}`

export const dsaApi = api.injectEndpoints({
  endpoints: (build) => ({
    getDsaSummary: build.query<DsaSummary, void>({
      query: () => '/dsa/summary',
      providesTags: ['DsaSummary'],
    }),

    getDsaPatterns: build.query<DsaPattern[], void>({
      query: () => '/dsa/patterns',
      providesTags: (result) => [PATTERN_LIST, ...(result ?? []).map(({ id }) => patternTag(id))],
    }),

    createDsaPattern: build.mutation<DsaPattern, CreateDsaPatternRequest>({
      query: (body) => ({ url: '/dsa/patterns', method: 'POST', body }),
      invalidatesTags: (_result, error) => (error ? [] : [PATTERN_LIST, ...TOPIC_VIEWS]),
    }),

    // The three calls below use the topic routes, with the pattern's `topicId`.
    renameDsaPattern: build.mutation<unknown, RenameDsaPatternRequest>({
      query: ({ topicId, ...body }) => ({ url: topicPath(topicId), method: 'PATCH', body }),
      // Problem rows show the names of their patterns.
      invalidatesTags: (_result, error) =>
        tagsAfterWrite(error, [PATTERN_LIST, 'DsaProblem' as const, ...TOPIC_VIEWS]),
    }),

    moveDsaPattern: build.mutation<unknown, MoveDsaPatternRequest>({
      query: ({ topicId, position }) => ({
        url: `${topicPath(topicId)}/move`,
        method: 'POST',
        // null: a pattern always stays at the top level of the dsa direction.
        body: { parentTopicId: null, position },
      }),
      // A problem lists its patterns in the patterns' order.
      invalidatesTags: (_result, error) =>
        tagsAfterWrite(error, [PATTERN_LIST, 'DsaProblem' as const, ...TOPIC_VIEWS]),
    }),

    deleteDsaPattern: build.mutation<void, string>({
      query: (topicId) => ({ url: topicPath(topicId), method: 'DELETE' }),
      // 409 PATTERN_HAS_PROBLEMS means the counts on screen were stale (a problem was added
      // elsewhere), so the patterns are re-read then as well.
      invalidatesTags: (_result, error) =>
        error?.status === 409 ? [PATTERN_LIST] : tagsAfterWrite(error, [PATTERN_LIST, ...TOPIC_VIEWS]),
    }),

    getDsaProblems: build.query<Page<DsaProblemSummary>, DsaProblemListParams>({
      query: (params) => ({ url: '/dsa/problems', params: cleanParams(params) }),
      providesTags: (result) => [PROBLEM_LIST, ...(result?.items ?? []).map(({ id }) => problemTag(id))],
    }),

    getDsaProblem: build.query<DsaProblem, string>({
      query: (id) => problemPath(id),
      providesTags: (_result, _error, id) => [problemTag(id)],
    }),

    createDsaProblem: build.mutation<DsaProblem, CreateDsaProblemRequest>({
      query: (body) => ({ url: '/dsa/problems', method: 'POST', body }),
      invalidatesTags: (_result, error) => afterProblemWrite(error),
    }),

    updateDsaProblem: build.mutation<DsaProblem, UpdateDsaProblemRequest>({
      query: ({ id, ...body }) => ({ url: problemPath(id), method: 'PATCH', body }),
      invalidatesTags: (_result, error, { id }) => afterProblemWrite(error, id),
    }),

    deleteDsaProblem: build.mutation<void, string>({
      query: (id) => ({ url: problemPath(id), method: 'DELETE' }),
      invalidatesTags: (_result, error, id) => afterProblemWrite(error, id),
    }),

    createDsaAttempt: build.mutation<DsaAttemptCreated, CreateDsaAttemptRequest>({
      query: ({ problemId, ...body }) => ({ url: `${problemPath(problemId)}/attempts`, method: 'POST', body }),
      // The status may have changed too, so the problem itself is refreshed.
      invalidatesTags: (_result, error, { problemId }) => afterProblemWrite(error, problemId),
    }),

    updateDsaAttempt: build.mutation<DsaAttempt, UpdateDsaAttemptRequest>({
      query: ({ id, problemId: _problemId, ...body }) => ({
        url: `/dsa/attempts/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      // The summary adds up time spent, so it is refreshed as well.
      invalidatesTags: (_result, error, { problemId }) => afterProblemWrite(error, problemId),
    }),

    deleteDsaAttempt: build.mutation<void, DeleteDsaAttemptRequest>({
      query: ({ id }) => ({ url: `/dsa/attempts/${encodeURIComponent(id)}`, method: 'DELETE' }),
      invalidatesTags: (_result, error, { problemId }) => afterProblemWrite(error, problemId),
    }),
  }),
})

export const {
  useGetDsaSummaryQuery,
  useGetDsaPatternsQuery,
  useCreateDsaPatternMutation,
  useRenameDsaPatternMutation,
  useMoveDsaPatternMutation,
  useDeleteDsaPatternMutation,
  useGetDsaProblemsQuery,
  useGetDsaProblemQuery,
  useCreateDsaProblemMutation,
  useUpdateDsaProblemMutation,
  useDeleteDsaProblemMutation,
  useCreateDsaAttemptMutation,
  useUpdateDsaAttemptMutation,
  useDeleteDsaAttemptMutation,
} = dsaApi
