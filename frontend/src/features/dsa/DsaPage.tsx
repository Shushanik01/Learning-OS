import { type KeyboardEvent, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { useGetDirectionBySlugQuery } from '../directions/directionsApi.ts'
import { NotesPanel } from '../notes/NotesPanel.tsx'
import { ResourcesPanel } from '../resources/ResourcesPanel.tsx'
import { StartSessionButton } from '../sessions/StartSessionButton.tsx'
import { DsaSummaryPanel } from './DsaSummary.tsx'
import { PatternsTab } from './PatternsTab.tsx'
import { ProblemsTab } from './ProblemsTab.tsx'
import '../directions/directions.css'
import './dsa.css'

/** The fixed direction this page belongs to (created by the DSA migration). */
export const DSA_SLUG = 'dsa'
export const DSA_TITLE = 'Data Structures & Algorithms'

const TABS = [
  { id: 'problems', label: 'Problems' },
  { id: 'patterns', label: 'Patterns' },
  { id: 'notes', label: 'Notes' },
  { id: 'resources', label: 'Resources' },
] as const

type TabId = (typeof TABS)[number]['id']

const DEFAULT_TAB: TabId = 'problems'

interface DsaTabsProps {
  /** Notes, resources and "Start" need it; undefined while the direction loads (or when it failed). */
  directionId: string | undefined
}

function DsaTabs({ directionId }: DsaTabsProps) {
  // The active tab is part of the URL (?tab=patterns), so a reload or a shared link opens the same tab.
  const [params, setParams] = useSearchParams()
  const tabParam = params.get('tab')
  const active: TabId = TABS.find((tab) => tab.id === tabParam)?.id ?? DEFAULT_TAB
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])
  const location = useLocation()
  const navigate = useNavigate()

  // A link that switches tabs from inside a panel (the pattern row's "Problems") unmounts the
  // element that had focus. It sends { focusTab } in the navigation state, and focus moves to
  // that tab, so keyboard and screen reader users stay in place. location.key changes on every
  // navigation, so the same link works again later.
  useEffect(() => {
    const focusTab = (location.state as { focusTab?: string } | null)?.focusTab
    if (focusTab === undefined || focusTab !== active) return
    tabRefs.current[TABS.findIndex((tab) => tab.id === active)]?.focus()
    // Used once: the browser keeps history state across a reload, and focus must not jump then.
    void navigate({ search: location.search }, { replace: true, state: null })
  }, [location.key, location.state, location.search, active, navigate])

  function select(id: TabId) {
    // A normal navigation (not replace): Back returns to the previous tab. The other keys, the
    // problem filters, stay in the URL so coming back to Problems shows the same list.
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (id === DEFAULT_TAB) next.delete('tab')
      else next.set('tab', id)
      return next
    })
  }

  // Arrow keys move between tabs (WAI-ARIA tabs pattern); only the active tab is in the Tab order.
  function onKeyDown(event: KeyboardEvent, index: number) {
    const target =
      event.key === 'ArrowRight' ? (index + 1) % TABS.length
      : event.key === 'ArrowLeft' ? (index + TABS.length - 1) % TABS.length
      : event.key === 'Home' ? 0
      : event.key === 'End' ? TABS.length - 1
      : null
    if (target === null) return
    event.preventDefault()
    select(TABS[target].id)
    tabRefs.current[target]?.focus()
  }

  return (
    <div className="dir-tabs">
      <div role="tablist" aria-label="Data Structures & Algorithms sections" className="dir-tablist">
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => {
              tabRefs.current[index] = element
            }}
            type="button"
            role="tab"
            id={`dsa-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`dsa-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            className="dir-tab"
            onClick={() => select(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/* Every panel exists (aria-controls needs a target), but only the active one is mounted,
          so nothing is requested before its tab is opened. */}
      {TABS.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`dsa-panel-${tab.id}`}
          aria-labelledby={`dsa-tab-${tab.id}`}
          hidden={active !== tab.id}
          className="dir-tabpanel"
        >
          {active === tab.id && tab.id === 'problems' && <ProblemsTab />}
          {active === tab.id && tab.id !== 'problems' && !directionId && (
            <p role="status">Loading…</p>
          )}
          {active === tab.id && directionId && tab.id === 'patterns' && <PatternsTab directionId={directionId} />}
          {active === tab.id && directionId && tab.id === 'notes' && <NotesPanel directionId={directionId} />}
          {active === tab.id && directionId && tab.id === 'resources' && <ResourcesPanel directionId={directionId} />}
        </div>
      ))}
    </div>
  )
}

/** Pattern-first DSA practice: progress summary, problems, patterns, and the direction's notes and resources. */
export function DsaPage() {
  // currentData (not data), so no other direction is ever shown while this one loads.
  const { currentData: direction, error, refetch } = useGetDirectionBySlugQuery(DSA_SLUG)

  return (
    <section data-direction-slug={DSA_SLUG} className="dir-page dsa-page">
      <div className="lib-panel-header">
        <h2>{DSA_TITLE}</h2>
        {direction && <StartSessionButton directionId={direction.id} label="Start session" showReason />}
      </div>
      {error &&
        (normalizeApiError(error).status === 404 ? (
          <div role="alert" className="api-error">
            <p>
              The Data Structures &amp; Algorithms direction was not found. The fixed directions are created by
              the database migrations, so apply them and reload the page.
            </p>
          </div>
        ) : (
          <ApiErrorMessage error={error} onRetry={() => void refetch()} />
        ))}
      <DsaSummaryPanel />
      <DsaTabs directionId={direction?.id} />
    </section>
  )
}
