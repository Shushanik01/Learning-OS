import { useEffect, useRef, useState } from 'react'
import { normalizeApiError } from '../../services/api-error.ts'
import { MutationError } from './MutationError.tsx'
import { useRestoreFocus } from './focus.ts'
import './lib.css'

interface DeleteControlProps {
  /** Used in button labels, e.g. the note title. */
  name: string
  /** Shown in the confirmation step. */
  warning: string
  /** Shown instead of the server text when the server refuses with 409. */
  conflictMessage: string
  /** Shown when the server answers 404: someone already deleted it. */
  notFoundMessage: string
  /** Called on a 404: the item is already gone, so the list refreshes and this component disappears. */
  onNotFound?: () => void
  /** Must throw when the delete fails. */
  onDelete: () => Promise<unknown>
}

/** A delete button that asks "are you sure" first and shows why the server refused. */
export function DeleteControl({
  name,
  warning,
  conflictMessage,
  notFoundMessage,
  onNotFound,
  onDelete,
}: DeleteControlProps) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const groupRef = useRef<HTMLDivElement>(null)

  useRestoreFocus(confirming, triggerRef)
  useEffect(() => {
    // The trigger button is replaced by the confirmation; focus must follow it.
    if (confirming) groupRef.current?.querySelector('button')?.focus()
  }, [confirming])

  async function confirm() {
    setBusy(true)
    setError(null)
    try {
      await onDelete()
    } catch (failure) {
      setError(failure)
      setBusy(false)
      if (normalizeApiError(failure).status === 404) onNotFound?.()
    }
    // On success the parent removes this component, so there is nothing to reset.
  }

  if (!confirming) {
    return (
      <button ref={triggerRef} type="button" onClick={() => setConfirming(true)} aria-label={`Delete ${name}`}>
        Delete
      </button>
    )
  }

  return (
    <div ref={groupRef} className="lib-confirm" role="group" aria-label={`Confirm deleting ${name}`}>
      <p>{warning}</p>
      {error !== null && <MutationError error={error} conflict={conflictMessage} notFound={notFoundMessage} />}
      <div className="lib-actions">
        <button type="button" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Deleting…' : 'Yes, delete'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setConfirming(false)
            setError(null)
          }}
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
