import { api } from '../../services/api.ts'

// Types and endpoints for Learning Directions and Topics. They mirror the API
// contract in docs/architecture/core-api.md; change both together.

export type DirectionStatus = 'ACTIVE' | 'COMPLETED' | 'PAUSED'
export type TopicStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED' | 'PAUSED'
export type TopicDifficulty = 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED'

export const DIRECTION_STATUSES: readonly DirectionStatus[] = ['ACTIVE', 'PAUSED', 'COMPLETED']
export const TOPIC_STATUSES: readonly TopicStatus[] = [
  'NOT_STARTED',
  'IN_PROGRESS',
  'PAUSED',
  'COMPLETED',
]
export const TOPIC_DIFFICULTIES: readonly TopicDifficulty[] = [
  'BEGINNER',
  'INTERMEDIATE',
  'ADVANCED',
]

export interface DirectionProgress {
  totalTopics: number
  /** Topics without subtopics; progress is measured on these. */
  leafTopics: number
  completedLeafTopics: number
  /** 0..100, rounded. */
  percent: number
  byStatus: Record<TopicStatus, number>
}

export interface Direction {
  id: string
  slug: string | null
  /** Fixed directions belong to a sidebar section: no rename, no delete. */
  isFixed: boolean
  name: string
  description: string | null
  color: string | null
  status: DirectionStatus
  createdAt: string
  updatedAt: string
  progress: DirectionProgress
}

export interface Topic {
  id: string
  directionId: string
  parentTopicId: string | null
  name: string
  description: string | null
  difficulty: TopicDifficulty | null
  status: TopicStatus
  sortOrder: number
  createdAt: string
  updatedAt: string
}

export interface DirectionFields {
  name?: string
  description?: string | null
  color?: string | null
  status?: DirectionStatus
}

export interface CreateDirectionRequest extends DirectionFields {
  name: string
}

export interface UpdateDirectionRequest extends DirectionFields {
  id: string
}

export interface TopicFields {
  name?: string
  description?: string | null
  difficulty?: TopicDifficulty | null
  status?: TopicStatus
}

export interface CreateTopicRequest extends TopicFields {
  directionId: string
  name: string
  parentTopicId?: string | null
}

export interface UpdateTopicRequest extends TopicFields {
  id: string
  /** Not sent; tells the cache which direction's topic list to refresh. */
  directionId: string
}

export interface MoveTopicRequest {
  id: string
  directionId: string
  parentTopicId: string | null
  /** Index among the new siblings, 0 = first. The server clamps it. */
  position: number
}

export interface DeleteTopicRequest {
  id: string
  directionId: string
}

const topicsOf = (directionId: string) => ({ type: 'Topic' as const, id: `DIRECTION-${directionId}` })
const directionTag = (id: string) => ({ type: 'Direction' as const, id })
const DIRECTION_LIST = { type: 'Direction' as const, id: 'LIST' }

export const directionsApi = api.injectEndpoints({
  endpoints: (build) => ({
    getDirections: build.query<Direction[], void>({
      query: () => '/learning-directions',
      providesTags: (result) => [
        DIRECTION_LIST,
        ...(result ?? []).map((direction) => directionTag(direction.id)),
      ],
    }),

    getDirection: build.query<Direction, string>({
      query: (id) => `/learning-directions/${encodeURIComponent(id)}`,
      providesTags: (_result, _error, id) => [directionTag(id)],
    }),

    getDirectionBySlug: build.query<Direction, string>({
      query: (slug) => `/learning-directions/by-slug/${encodeURIComponent(slug)}`,
      providesTags: (result) => (result ? [directionTag(result.id)] : []),
    }),

    createDirection: build.mutation<Direction, CreateDirectionRequest>({
      query: (body) => ({ url: '/learning-directions', method: 'POST', body }),
      invalidatesTags: [DIRECTION_LIST],
    }),

    updateDirection: build.mutation<Direction, UpdateDirectionRequest>({
      query: ({ id, ...body }) => ({
        url: `/learning-directions/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      // Notes, resources and sessions show direction names and colours.
      invalidatesTags: (_result, _error, { id }) => [
        directionTag(id),
        DIRECTION_LIST,
        'Note',
        'Resource',
        'LearningSession',
        'ActiveSession',
      ],
    }),

    deleteDirection: build.mutation<void, string>({
      query: (id) => ({ url: `/learning-directions/${encodeURIComponent(id)}`, method: 'DELETE' }),
      invalidatesTags: (_result, _error, id) => [directionTag(id), DIRECTION_LIST, 'Note', 'Resource'],
    }),

    getDirectionTopics: build.query<Topic[], string>({
      query: (directionId) => `/learning-directions/${encodeURIComponent(directionId)}/topics`,
      providesTags: (_result, _error, directionId) => [topicsOf(directionId)],
    }),

    getTopic: build.query<Topic, string>({
      query: (id) => `/topics/${encodeURIComponent(id)}`,
      providesTags: (result) => (result ? [topicsOf(result.directionId)] : []),
    }),

    // Every topic write also refreshes the direction, because its progress
    // (leaf and status counts) may change.
    createTopic: build.mutation<Topic, CreateTopicRequest>({
      query: ({ directionId, ...body }) => ({
        url: `/learning-directions/${encodeURIComponent(directionId)}/topics`,
        method: 'POST',
        body,
      }),
      invalidatesTags: (_result, _error, { directionId }) => [
        topicsOf(directionId),
        directionTag(directionId),
        DIRECTION_LIST,
      ],
    }),

    updateTopic: build.mutation<Topic, UpdateTopicRequest>({
      query: ({ id, directionId: _directionId, ...body }) => ({
        url: `/topics/${encodeURIComponent(id)}`,
        method: 'PATCH',
        body,
      }),
      // Notes, resources and sessions show topic names.
      invalidatesTags: (_result, _error, { directionId }) => [
        topicsOf(directionId),
        directionTag(directionId),
        DIRECTION_LIST,
        'Note',
        'Resource',
        'LearningSession',
        'ActiveSession',
      ],
    }),

    moveTopic: build.mutation<Topic, MoveTopicRequest>({
      query: ({ id, parentTopicId, position }) => ({
        url: `/topics/${encodeURIComponent(id)}/move`,
        method: 'POST',
        body: { parentTopicId, position },
      }),
      invalidatesTags: (_result, _error, { directionId }) => [
        topicsOf(directionId),
        directionTag(directionId),
        DIRECTION_LIST,
      ],
    }),

    deleteTopic: build.mutation<void, DeleteTopicRequest>({
      query: ({ id }) => ({ url: `/topics/${encodeURIComponent(id)}`, method: 'DELETE' }),
      // Sessions on the deleted topic keep existing and lose the topic (the server detaches it).
      invalidatesTags: (_result, _error, { directionId }) => [
        topicsOf(directionId),
        directionTag(directionId),
        DIRECTION_LIST,
        'Note',
        'Resource',
        'LearningSession',
        'ActiveSession',
      ],
    }),
  }),
})

export const {
  useGetDirectionsQuery,
  useGetDirectionQuery,
  useGetDirectionBySlugQuery,
  useCreateDirectionMutation,
  useUpdateDirectionMutation,
  useDeleteDirectionMutation,
  useGetDirectionTopicsQuery,
  useGetTopicQuery,
  useCreateTopicMutation,
  useUpdateTopicMutation,
  useMoveTopicMutation,
  useDeleteTopicMutation,
} = directionsApi
