import { Navigate, Outlet, useLocation } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { useGetSessionQuery } from './authApi.ts'

/** Everything inside shows only to a signed-in user; others go to /login. */
export function RequireAuth() {
  const location = useLocation()
  const { isLoading, isError, error, refetch } = useGetSessionQuery()

  if (isLoading) return <p role="status">Loading…</p>

  if (isError) {
    const apiError = normalizeApiError(error)
    if (apiError.status === 401) {
      return <Navigate to="/login" replace state={{ from: location.pathname }} />
    }
    // Network or server trouble is not "signed out": show it, do not bounce to /login.
    return <ApiErrorMessage error={apiError} onRetry={() => void refetch()} />
  }

  return <Outlet />
}
