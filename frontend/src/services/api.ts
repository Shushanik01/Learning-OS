import { createApi } from '@reduxjs/toolkit/query/react'
import { env } from '../config/env'
import { createBaseQuery } from './base-query.ts'


export const api = createApi({
  reducerPath: 'api',
  baseQuery: createBaseQuery({
    baseUrl: env.VITE_API_BASE_URL,
    credentials: 'same-origin',
  }),
  tagTypes: [],
  endpoints: () => ({}),
})
