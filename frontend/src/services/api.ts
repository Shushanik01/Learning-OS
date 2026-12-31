import { createApi } from '@reduxjs/toolkit/query/react'
import { env } from '../config/env'
import { createBaseQuery } from './base-query.ts'


export const api = createApi({
  reducerPath: 'api',
  baseQuery: createBaseQuery({
    baseUrl: env.VITE_API_BASE_URL,
    credentials: 'same-origin',
    // The session cookie is HttpOnly (invisible to this code); the CSRF token
    // is the second proof the server wants on every write. It is read from the
    // store by shape, because importing the store here would be circular.
    prepareHeaders: (headers, { getState }) => {
      const csrfToken = (getState() as { auth?: { csrfToken: string | null } }).auth?.csrfToken
      if (csrfToken) headers.set('X-CSRF-Token', csrfToken)
      return headers
    },
  }),
  // Cache tags: a write invalidates them, so every query that provides them refetches.
  tagTypes: [
    'Direction',
    'Topic',
    'Note',
    'Resource',
    'Tag',
    'File',
    'ActiveSession',
    'LearningSession',
    'DsaSummary',
    'DsaPattern',
    'DsaProblem',
  ],
  endpoints: () => ({}),
})
