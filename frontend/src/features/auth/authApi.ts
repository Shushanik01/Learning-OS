import { api } from '../../services/api.ts'
import { clearSession, setSession } from './authSlice.ts'

export interface SessionUser {
  id: string
  email: string
}

export interface SessionResponse {
  user: SessionUser
  csrfToken: string
}

export interface LoginRequest {
  email: string
  password: string
  // Exactly one of the two, the server rejects anything else.
  totpCode?: string
  recoveryCode?: string
}

export interface RegisterRequest {
  email: string
  password: string
  setupToken: string
}

export interface RegisterResponse {
  secret: string
  otpauthUri: string
  qrCodeDataUrl: string
}

export interface ConfirmTotpRequest {
  email: string
  password: string
  totpCode: string
}

export const authApi = api.injectEndpoints({
  endpoints: (build) => ({
    getSession: build.query<SessionResponse, void>({
      query: () => '/auth/session',
      // After a page reload the store starts empty, and this answer is the only
      // place the CSRF token can come from. Without copying it into the auth
      // slice, every write after a reload would be refused with 403.
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          const { data } = await queryFulfilled
          dispatch(setSession({ user: data.user, csrfToken: data.csrfToken }))
        } catch {
          // RequireAuth shows the error (or sends the visitor to /login).
        }
      },
    }),

    login: build.mutation<
      SessionResponse & { recoveryCodesRemaining?: number },
      LoginRequest
    >({
      query: (body) => ({ url: '/auth/login', method: 'POST', body }),
      onQueryStarted: signedIn,
    }),

    register: build.mutation<RegisterResponse, RegisterRequest>({
      query: (body) => ({ url: '/auth/register', method: 'POST', body }),
    }),

    confirmTotp: build.mutation<
      SessionResponse & { recoveryCodes: string[] },
      ConfirmTotpRequest
    >({
      query: (body) => ({ url: '/auth/totp/confirm', method: 'POST', body }),
      onQueryStarted: signedIn,
    }),

    logout: build.mutation<void, void>({
      query: () => ({ url: '/auth/logout', method: 'POST' }),
      async onQueryStarted(_arg, { dispatch, queryFulfilled }) {
        try {
          await queryFulfilled
        } catch {
          return
        }
        dispatch(clearSession())
        // Drops every cached answer, so nothing of the old user stays in memory.
        dispatch(api.util.resetApiState())
      },
    }),

    regenerateRecoveryCodes: build.mutation<
      { recoveryCodes: string[] },
      { totpCode: string }
    >({
      query: (body) => ({
        url: '/auth/recovery-codes/regenerate',
        method: 'POST',
        body,
      }),
    }),
  }),
})

/**
 * After a login the session answer is put into the cache, so the route guard
 * (which asks for the session) sees "signed in" without another request.
 */
async function signedIn(
  _arg: unknown,
  {
    dispatch,
    queryFulfilled,
  }: {
    dispatch: (action: unknown) => unknown
    queryFulfilled: Promise<{ data: SessionResponse }>
  },
) {
  try {
    const { data } = await queryFulfilled
    const session = { user: data.user, csrfToken: data.csrfToken }
    dispatch(setSession(session))
    dispatch(authApi.util.upsertQueryData('getSession', undefined, session))
  } catch {
    // The error is shown by the form that made the request.
  }
}

export const {
  useGetSessionQuery,
  useLoginMutation,
  useRegisterMutation,
  useConfirmTotpMutation,
  useLogoutMutation,
  useRegenerateRecoveryCodesMutation,
} = authApi
