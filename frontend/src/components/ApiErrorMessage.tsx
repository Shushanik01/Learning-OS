import { normalizeApiError } from '../services/api-error.ts'

interface ApiErrorMessageProps {
  error: unknown
  onRetry?: () => void
}

export function ApiErrorMessage({ error, onRetry }: ApiErrorMessageProps) {
  const apiError = normalizeApiError(error)

  return (
    <div role="alert" className="api-error">
      <p>{apiError.message}</p>
      {apiError.errors.length > 0 && (
        <ul>
          {apiError.errors.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}
      {apiError.requestId && (
        <p className="api-error-reference">Reference: {apiError.requestId}</p>
      )}
      {onRetry && apiError.retryable && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  )
}
