import { api } from '../../services/api.ts'
import { cleanParams, tagsAfterWrite } from '../library/list-params.ts'
import type { DirectionRef, LinkFields, ListParams, Page, TagRef, TopicRef } from '../library/types.ts'

// Types and endpoints for Resources. They mirror docs/architecture/core-api.md.

export type ResourceType = 'ARTICLE' | 'VIDEO' | 'DOCUMENT' | 'WEBSITE' | 'REPOSITORY' | 'OTHER'

export const RESOURCE_TYPES: readonly ResourceType[] = ['ARTICLE', 'VIDEO', 'DOCUMENT', 'WEBSITE', 'REPOSITORY', 'OTHER']

export interface Resource {
  id: string
  title: string
  url: string | null
  resourceType: ResourceType
  description: string | null
  createdAt: string
  updatedAt: string
  directions: DirectionRef[]
  topics: TopicRef[]
  tags: TagRef[]
  fileCount: number
}

export interface ResourceListParams extends ListParams {
  resourceType?: ResourceType
}

export interface ResourceFields extends LinkFields {
  title?: string
  url?: string | null
  resourceType?: ResourceType
  description?: string | null
}

export interface CreateResourceRequest extends ResourceFields {
  title: string
}

export interface UpdateResourceRequest extends ResourceFields {
  id: string
}

const RESOURCE_LIST = { type: 'Resource' as const, id: 'LIST' }
const resourceTag = (id: string) => ({ type: 'Resource' as const, id })

export const resourcesApi = api.injectEndpoints({
  endpoints: (build) => ({
    // The list items carry every field, so there is no separate "get one" query in the UI.
    getResources: build.query<Page<Resource>, ResourceListParams>({
      query: (params) => ({ url: '/resources', params: cleanParams(params) }),
      providesTags: (result) => [RESOURCE_LIST, ...(result?.items ?? []).map(({ id }) => resourceTag(id))],
    }),

    // Every resource write also invalidates 'Tag': tags show how many resources use them.
    createResource: build.mutation<Resource, CreateResourceRequest>({
      query: (body) => ({ url: '/resources', method: 'POST', body }),
      invalidatesTags: [RESOURCE_LIST, 'Tag'],
    }),

    updateResource: build.mutation<Resource, UpdateResourceRequest>({
      query: ({ id, ...body }) => ({ url: `/resources/${encodeURIComponent(id)}`, method: 'PATCH', body }),
      invalidatesTags: (_result, error, { id }) => tagsAfterWrite(error, [resourceTag(id), RESOURCE_LIST, 'Tag']),
    }),

    deleteResource: build.mutation<void, string>({
      query: (id) => ({ url: `/resources/${encodeURIComponent(id)}`, method: 'DELETE' }),
      // A 404 (already deleted elsewhere) refreshes the list too, so the ghost item goes away.
      invalidatesTags: (_result, error) => tagsAfterWrite(error, [RESOURCE_LIST, 'Tag']),
    }),
  }),
})

export const {
  useGetResourcesQuery,
  useCreateResourceMutation,
  useUpdateResourceMutation,
  useDeleteResourceMutation,
} = resourcesApi
