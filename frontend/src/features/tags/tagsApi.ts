import { api } from '../../services/api.ts'
import { tagsAfterWrite } from '../library/list-params.ts'

// Types and endpoints for Tags. They mirror docs/architecture/core-api.md.

export interface Tag {
  id: string
  name: string
  color: string | null
  createdAt: string
  noteCount: number
  resourceCount: number
}

export interface CreateTagRequest {
  name: string
  color?: string | null
}

export interface UpdateTagRequest {
  id: string
  name?: string
  color?: string | null
}

const TAG_LIST = { type: 'Tag' as const, id: 'LIST' }

export const tagsApi = api.injectEndpoints({
  endpoints: (build) => ({
    getTags: build.query<Tag[], void>({
      query: () => '/tags',
      providesTags: (result) => [TAG_LIST, ...(result ?? []).map(({ id }) => ({ type: 'Tag' as const, id }))],
    }),

    createTag: build.mutation<Tag, CreateTagRequest>({
      query: (body) => ({ url: '/tags', method: 'POST', body }),
      invalidatesTags: [TAG_LIST],
    }),

    // Notes and resources embed the tag's name and colour, so they refetch too.
    updateTag: build.mutation<Tag, UpdateTagRequest>({
      query: ({ id, ...body }) => ({ url: `/tags/${encodeURIComponent(id)}`, method: 'PATCH', body }),
      invalidatesTags: (_result, error) => tagsAfterWrite(error, ['Tag', 'Note', 'Resource']),
    }),

    // The server removes the links only; notes and resources stay, but lose the tag.
    deleteTag: build.mutation<void, string>({
      query: (id) => ({ url: `/tags/${encodeURIComponent(id)}`, method: 'DELETE' }),
      invalidatesTags: (_result, error) => tagsAfterWrite(error, ['Tag', 'Note', 'Resource']),
    }),
  }),
})

export const { useGetTagsQuery, useCreateTagMutation, useUpdateTagMutation, useDeleteTagMutation } = tagsApi
