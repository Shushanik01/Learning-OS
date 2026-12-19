import { api } from '../../services/api.ts'
import { cleanParams, tagsAfterWrite } from '../library/list-params.ts'
import type { DirectionRef, LinkFields, ListParams, Page, TagRef, TopicRef } from '../library/types.ts'

// Types and endpoints for Notes. They mirror docs/architecture/core-api.md.

export type NoteType = 'GENERAL' | 'TECHNICAL' | 'INTERVIEW' | 'LEARNING_SUMMARY' | 'OTHER'
export type ContentFormat = 'MARKDOWN' | 'PLAIN_TEXT'

export const CONTENT_FORMATS: readonly ContentFormat[] = ['MARKDOWN', 'PLAIN_TEXT']

export const NOTE_TYPES: readonly NoteType[] = ['GENERAL', 'TECHNICAL', 'INTERVIEW', 'LEARNING_SUMMARY', 'OTHER']

export interface NoteSummary {
  id: string
  title: string
  noteType: NoteType
  contentFormat: ContentFormat
  /** First 200 characters of the content, or null when there is none. */
  excerpt: string | null
  createdAt: string
  updatedAt: string
  directions: DirectionRef[]
  topics: TopicRef[]
  tags: TagRef[]
  fileCount: number
}

export interface Note extends Omit<NoteSummary, 'excerpt'> {
  content: string | null
}

export interface NoteListParams extends ListParams {
  noteType?: NoteType
}

export interface NoteFields extends LinkFields {
  title?: string
  content?: string | null
  noteType?: NoteType
  contentFormat?: ContentFormat
}

export interface CreateNoteRequest extends NoteFields {
  title: string
}

export interface UpdateNoteRequest extends NoteFields {
  id: string
}

const NOTE_LIST = { type: 'Note' as const, id: 'LIST' }
const noteTag = (id: string) => ({ type: 'Note' as const, id })

export const notesApi = api.injectEndpoints({
  endpoints: (build) => ({
    getNotes: build.query<Page<NoteSummary>, NoteListParams>({
      query: (params) => ({ url: '/notes', params: cleanParams(params) }),
      providesTags: (result) => [NOTE_LIST, ...(result?.items ?? []).map(({ id }) => noteTag(id))],
    }),

    getNote: build.query<Note, string>({
      query: (id) => `/notes/${encodeURIComponent(id)}`,
      providesTags: (_result, _error, id) => [noteTag(id)],
    }),

    // Every note write also invalidates 'Tag': tags show how many notes use them.
    createNote: build.mutation<Note, CreateNoteRequest>({
      query: (body) => ({ url: '/notes', method: 'POST', body }),
      invalidatesTags: [NOTE_LIST, 'Tag'],
    }),

    updateNote: build.mutation<Note, UpdateNoteRequest>({
      query: ({ id, ...body }) => ({ url: `/notes/${encodeURIComponent(id)}`, method: 'PATCH', body }),
      invalidatesTags: (_result, error, { id }) => tagsAfterWrite(error, [noteTag(id), NOTE_LIST, 'Tag']),
    }),

    deleteNote: build.mutation<void, string>({
      query: (id) => ({ url: `/notes/${encodeURIComponent(id)}`, method: 'DELETE' }),
      // Not the note's own tag: an open detail view would refetch a note that no longer exists.
      // A 404 (already deleted elsewhere) refreshes the list too, so the ghost item goes away.
      invalidatesTags: (_result, error) => tagsAfterWrite(error, [NOTE_LIST, 'Tag']),
    }),
  }),
})

export const { useGetNotesQuery, useGetNoteQuery, useCreateNoteMutation, useUpdateNoteMutation, useDeleteNoteMutation } =
  notesApi
