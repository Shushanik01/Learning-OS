import { createSlice, type PayloadAction } from '@reduxjs/toolkit'

export interface AuthState {
  user: { id: string; email: string } | null
  /** Sent as X-CSRF-Token on every request. Lives in memory only, never in storage. */
  csrfToken: string | null
}

const initialState: AuthState = { user: null, csrfToken: null }

export const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    setSession: (_state, action: PayloadAction<{ user: AuthState['user']; csrfToken: string }>) =>
      action.payload,
    clearSession: () => initialState,
  },
})

export const { setSession, clearSession } = authSlice.actions
