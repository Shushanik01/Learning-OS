import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'

/**
 * Single RTK Query API slice. Feature modules add their endpoints with
 * `api.injectEndpoints(...)` so the store keeps one cache and one reducer.
 *
 * In production the frontend and the API share one origin through a Vercel
 * Rewrite, so the default base URL is the relative path `/api`.
 */
export const api = createApi({
  reducerPath: 'api',
  baseQuery: fetchBaseQuery({
    baseUrl: import.meta.env.VITE_API_BASE_URL ?? '/api',
    credentials: 'same-origin',
  }),
  tagTypes: [],
  endpoints: () => ({}),
})
