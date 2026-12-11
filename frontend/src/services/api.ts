import { createApi, fetchBaseQuery } from '@reduxjs/toolkit/query/react'
import { env } from '../config/env'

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
    baseUrl: env.VITE_API_BASE_URL,
    credentials: 'same-origin',
  }),
  tagTypes: [],
  endpoints: () => ({}),
})
