import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import {
  type LearningSession,
  useDeleteSessionMutation,
  useGetActiveSessionQuery,
  usePauseSessionMutation,
  useResumeSessionMutation,
  useStopSessionMutation,
} from './sessionsApi.ts'
import { StartSessionForm } from './StartSessionForm.tsx'
import { StopEarlierForm } from './StopEarlierForm.tsx'
import { activeMs, formatClock } from './time.ts'
import { useRestoreFocusIfLost } from './useRestoreFocusIfLost.ts'
import { serverOffsetMs, useRefetchOnReturn, useServerNowMs } from './useServerClock.ts'
import { useStickyOffset } from './useStickyOffset.ts'
import './sessions.css'

const FORGOTTEN_AFTER_MS = 12 * 60 * 60 * 1000

/**
 * The study timer at the top of every page. It shows the one open session (if any) and lets you
 * start, pause, resume and stop it from wherever you are. The state lives on the server, so a
 * reload, another tab or another device shows the same timer.
 */
export function TimerBar() {
  // refetchOnMountOrArgChange: the bar is mounted once per page load, and a stale cached answer
  // would show a timer that was stopped on another device.
  const { data, error, isLoading, isFetching, startedTimeStamp, fulfilledTimeStamp, refetch } = useGetActiveSessionQuery(
    undefined,
    { refetchOnMountOrArgChange: true },
  )
  useRefetchOnReturn(refetch, isFetching)
  const barRef = useRef<HTMLElement>(null)
  // Where the focus should go when the other half of the bar replaces the one that had it: after
  // Stop or Discard the Start button, after a start the Pause button. Set BEFORE the request, because
  // the bar can switch halves before the request's promise resolves.
  const focusRef = useRef<'start' | 'pause' | null>(null)
  // A refused start (e.g. 409: another tab already started one) outlives the start form.
  const [startError, setStartError] = useState<unknown>(null)
  // A panel (start form, stopped earlier, discard confirm) can make the bar taller than a small
  // screen is high, so the bar only sticks to the top while none is open.
  const [panelOpen, setPanelOpen] = useState(false)
  useStickyOffset(barRef, !panelOpen)

  const session = data?.session ?? null
  const offsetMs = serverOffsetMs(data?.serverTime, startedTimeStamp, fulfilledTimeStamp)

  return (
    <section
      ref={barRef}
      className={panelOpen ? 'timer-bar' : 'timer-bar timer-bar--sticky'}
      aria-label="Study timer"
    >
      {isLoading ? (
        <p className="timer-status">Loading timer…</p>
      ) : !data ? (
        // A failed refresh keeps showing the timer we already have; only a first failure shows this.
        <ApiErrorMessage error={error} onRetry={() => void refetch()} />
      ) : session ? (
        <OpenSession
          key={session.id}
          session={session}
          offsetMs={offsetMs}
          refreshing={isFetching}
          focusRef={focusRef}
          onActed={() => setStartError(null)}
          onPanelChange={setPanelOpen}
        />
      ) : (
        <IdleBar
          focusRef={focusRef}
          onStartError={(failure) => {
            setStartError(failure)
            if (failure !== null) focusRef.current = null // the start failed: nothing to move the focus to
          }}
          onPanelChange={setPanelOpen}
        />
      )}
      {startError !== null && <ApiErrorMessage error={startError} />}
    </section>
  )
}

interface PartProps {
  focusRef: { current: 'start' | 'pause' | null }
  onPanelChange: (open: boolean) => void
}

/** Tells the bar that a panel is open, and that it is closed again when this part goes away. */
function usePanelReport(open: boolean, onPanelChange: (open: boolean) => void) {
  useEffect(() => {
    onPanelChange(open)
    return () => onPanelChange(false)
  }, [open, onPanelChange])
}

function IdleBar({ focusRef, onStartError, onPanelChange }: PartProps & { onStartError: (error: unknown) => void }) {
  const [starting, setStarting] = useState(false)
  const startButton = useRef<HTMLButtonElement>(null)
  useRestoreFocusIfLost(starting, startButton)
  usePanelReport(starting, onPanelChange)

  useEffect(() => {
    if (focusRef.current === 'start') {
      focusRef.current = null
      startButton.current?.focus()
    }
  }, [focusRef])

  return (
    <>
      <div className="timer-row">
        <p className="timer-status">No session running</p>
        <div className="timer-actions">
          {!starting && (
            <button ref={startButton} type="button" onClick={() => setStarting(true)}>
              Start session
            </button>
          )}
          <Link to="/sessions">History</Link>
        </div>
      </div>
      {starting && (
        <StartSessionForm
          onBeforeStart={() => {
            focusRef.current = 'pause'
          }}
          onDone={() => setStarting(false)}
          onCancel={() => {
            onStartError(null)
            setStarting(false)
          }}
          onError={onStartError}
        />
      )}
    </>
  )
}

interface OpenSessionProps extends PartProps {
  session: LearningSession
  offsetMs: number
  /** The open session is being re-read: a click now would act on a state that may be out of date. */
  refreshing: boolean
  /** The user did something with the session: an old start error is out of date. */
  onActed: () => void
}

function OpenSession({ session, offsetMs, refreshing, focusRef, onActed, onPanelChange }: OpenSessionProps) {
  const [pause, pausing] = usePauseSessionMutation()
  const [resume, resuming] = useResumeSessionMutation()
  const [stop, stopping] = useStopSessionMutation()
  const [discard, discarding] = useDeleteSessionMutation()
  // While a write or the re-read that follows it is under way the buttons do nothing. They are
  // aria-disabled, not disabled: a disabled button that has the focus drops it to <body>.
  const busy = pausing.isLoading || resuming.isLoading || stopping.isLoading || discarding.isLoading || refreshing

  const [panel, setPanel] = useState<'none' | 'earlier' | 'discard'>('none')
  const [actionError, setActionError] = useState<unknown>(null)
  const pauseButton = useRef<HTMLButtonElement>(null)
  const earlierButton = useRef<HTMLButtonElement>(null)
  const discardButton = useRef<HTMLButtonElement>(null)
  useRestoreFocusIfLost(panel === 'earlier', earlierButton)
  useRestoreFocusIfLost(panel === 'discard', discardButton)
  usePanelReport(panel !== 'none', onPanelChange)

  useEffect(() => {
    if (focusRef.current === 'pause') {
      focusRef.current = null
      pauseButton.current?.focus()
    }
  }, [focusRef])

  // An error belongs to the state it was raised in, so it is dropped when the state changes (set
  // while rendering, which is React's way to adjust state when an input changes). A 409 is the
  // exception: it means "the state is not what you thought", its message explains why the bar just
  // changed, and it goes away with the next action.
  const stateKey = `${session.id}:${session.state}`
  const [seenKey, setSeenKey] = useState(stateKey)
  if (seenKey !== stateKey) {
    setSeenKey(stateKey)
    if (actionError !== null && normalizeApiError(actionError).status !== 409) setActionError(null)
  }

  const paused = session.state === 'PAUSED'
  // Only a running timer needs the one-second tick: a paused value does not change.
  const nowMs = useServerNowMs(offsetMs, !paused)
  const clock = formatClock(activeMs(session, nowMs))
  const forgotten = nowMs - Date.parse(session.startedAt) > FORGOTTEN_AFTER_MS

  /**
   * Runs a write; on failure shows the message (the active session is refetched after a 409).
   * `finishes`: the write closes the session, so the focus is sent to the idle bar's Start button.
   */
  async function run(action: () => Promise<{ error?: unknown }>, finishes = false) {
    if (busy) return false
    setActionError(null)
    onActed()
    if (finishes) focusRef.current = 'start'
    const result = await action()
    if (result.error) {
      if (finishes) focusRef.current = null
      setActionError(result.error)
      return false
    }
    return true
  }

  const closeOnEscape = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setPanel('none')
  }

  const { direction, topic, title } = session
  const guarded = busy ? true : undefined

  return (
    <>
      <div className="timer-row">
        <div className="timer-what">
          <span className="timer-where">
            <span className="timer-dot" style={{ backgroundColor: direction.color ?? undefined }} aria-hidden="true" />
            {direction.name}
            {topic && <> · {topic.name}</>}
          </span>
          {title && <strong className="timer-title">{title}</strong>}
        </div>

        <span role="timer" aria-label="Elapsed study time" className="timer-clock">
          {clock}
        </span>
        {paused && <span className="timer-badge">Paused</span>}

        <div className="timer-actions">
          <button
            ref={pauseButton}
            type="button"
            aria-disabled={guarded}
            onClick={() => void run(() => (paused ? resume(session.id) : pause(session.id)))}
          >
            {paused ? 'Resume' : 'Pause'}
          </button>
          <button type="button" aria-disabled={guarded} onClick={() => void run(() => stop({ id: session.id }), true)}>
            Stop
          </button>
          <button
            ref={earlierButton}
            type="button"
            aria-disabled={guarded}
            aria-expanded={panel === 'earlier'}
            onClick={() => {
              if (!busy) setPanel(panel === 'earlier' ? 'none' : 'earlier')
            }}
          >
            Stopped earlier…
          </button>
          <button
            ref={discardButton}
            type="button"
            aria-disabled={guarded}
            aria-expanded={panel === 'discard'}
            onClick={() => {
              if (!busy) setPanel(panel === 'discard' ? 'none' : 'discard')
            }}
          >
            Discard
          </button>
          <Link to="/sessions">History</Link>
        </div>
      </div>

      {forgotten && (
        <p className="timer-hint">Running for more than 12 hours. Forgot to stop? Use Stopped earlier…</p>
      )}

      {panel === 'earlier' && (
        <StopEarlierForm
          startedAt={session.startedAt}
          getNowMs={() => Date.now() + offsetMs}
          onCancel={() => setPanel('none')}
          onSubmit={async (endedAt) => {
            // On success this component is replaced by the idle bar, so nothing is closed here.
            await run(() => stop({ id: session.id, endedAt }), true)
          }}
        />
      )}

      {panel === 'discard' && (
        // Escape is a shortcut for the Cancel button, which is always there for everyone else.
        <div
          className="timer-confirm"
          role="group"
          aria-label="Confirm discarding the session"
          onKeyDown={closeOnEscape}
        >
          <p>Discard this session? Its time will not be saved.</p>
          <div className="lib-actions">
            <button type="button" aria-disabled={guarded} onClick={() => void run(() => discard(session.id), true)}>
              {discarding.isLoading ? 'Discarding…' : 'Yes, discard'}
            </button>
            {/* Focus lands on the safe choice, not on the destructive one. */}
            <button type="button" autoFocus onClick={() => setPanel('none')}>
              Cancel
            </button>
          </div>
        </div>
      )}

      {actionError !== null && <ApiErrorMessage error={actionError} />}
    </>
  )
}
