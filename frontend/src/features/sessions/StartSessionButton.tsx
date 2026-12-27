import { useId, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { START_KEY, useGetActiveSessionQuery, useStartSessionMutation } from './sessionsApi.ts'
import './sessions.css'

export const ALREADY_RUNNING = 'A session is already running'

interface StartSessionButtonProps {
  directionId: string
  /** Starts the session on this topic of the direction. */
  topicId?: string
  label: string
  /** For screen readers, when several buttons share the same visible label (one per topic row). */
  ariaLabel?: string
  /** Shows the reason in the page (the header button); otherwise it is only read out. */
  showReason?: boolean
}

/**
 * Starts a session straight from a direction page. Only one session may be open, so while one is,
 * the button is unavailable and says why.
 */
export function StartSessionButton({ directionId, topicId, label, ariaLabel, showReason = false }: StartSessionButtonProps) {
  const { data } = useGetActiveSessionQuery()
  // One shared key: while ANY start button (or the bar's form) has a request in flight, all of them
  // wait, so a second click elsewhere cannot produce a 409.
  const [startSession, { isLoading: anyStarting }] = useStartSessionMutation({ fixedCacheKey: START_KEY })
  const [mine, setMine] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const reasonId = useId()

  const blocked = Boolean(data?.session)

  async function onClick() {
    // aria-disabled (not disabled) keeps the button focusable so its reason can be read,
    // which means the click has to be ignored here.
    if (blocked || anyStarting) return
    setError(null)
    setMine(true)
    const result = await startSession({ directionId, topicId })
    setMine(false)
    if (result.error) setError(result.error)
  }

  return (
    <>
      <button
        type="button"
        className="sess-start"
        aria-label={ariaLabel}
        aria-disabled={blocked || anyStarting ? true : undefined}
        aria-describedby={blocked ? reasonId : undefined}
        title={blocked ? ALREADY_RUNNING : undefined}
        onClick={() => void onClick()}
      >
        {mine && anyStarting ? 'Starting…' : label}
      </button>
      {blocked && (
        <span id={reasonId} className={showReason ? 'sess-reason' : 'sess-visually-hidden'}>
          {ALREADY_RUNNING}
        </span>
      )}
      {error !== null && (
        <div className="sess-start-error">
          <ApiErrorMessage error={error} />
        </div>
      )}
    </>
  )
}
