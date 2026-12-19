import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'

interface MutationErrorProps {
  error: unknown
  /** Shown for 404: the item (or something it links to) was deleted elsewhere. */
  notFound?: string
  /** Shown for 409 instead of the server text. */
  conflict?: string
}

/** A failed write: friendly text for 404 and 409, the generic message with details for the rest. */
export function MutationError({ error, notFound, conflict }: MutationErrorProps) {
  const { status } = normalizeApiError(error)
  const text = status === 404 ? notFound : status === 409 ? conflict : undefined
  if (text) {
    return (
      <p role="alert" className="form-error">
        {text}
      </p>
    )
  }
  return <ApiErrorMessage error={error} />
}
