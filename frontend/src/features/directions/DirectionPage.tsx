import { type KeyboardEvent, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { NotesPanel } from '../notes/NotesPanel.tsx'
import { ResourcesPanel } from '../resources/ResourcesPanel.tsx'
import { DirectionHeader } from './DirectionHeader.tsx'
import { type Direction, useGetDirectionBySlugQuery } from './directionsApi.ts'
import { TopicsPanel } from './TopicsPanel.tsx'
import './directions.css'

const TABS = [
  { id: 'topics', label: 'Topics' },
  { id: 'notes', label: 'Notes' },
  { id: 'resources', label: 'Resources' },
] as const

type TabId = (typeof TABS)[number]['id']

function DirectionTabs({ direction }: { direction: Direction }) {
  const [active, setActive] = useState<TabId>('topics')
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([])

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
    setActive(TABS[target].id)
    tabRefs.current[target]?.focus()
  }

  return (
    <div className="dir-tabs">
      <div role="tablist" aria-label="Direction sections" className="dir-tablist">
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            ref={(element) => {
              tabRefs.current[index] = element
            }}
            type="button"
            role="tab"
            id={`dir-tab-${tab.id}`}
            aria-selected={active === tab.id}
            aria-controls={`dir-panel-${tab.id}`}
            tabIndex={active === tab.id ? 0 : -1}
            className="dir-tab"
            onClick={() => setActive(tab.id)}
            onKeyDown={(event) => onKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>
      {/* Every panel exists (aria-controls needs a target), but only the active one is mounted,
          so the notes and resources are not requested until their tab is opened. */}
      {TABS.map((tab) => (
        <div
          key={tab.id}
          role="tabpanel"
          id={`dir-panel-${tab.id}`}
          aria-labelledby={`dir-tab-${tab.id}`}
          hidden={active !== tab.id}
          className="dir-tabpanel"
        >
          {active === tab.id && tab.id === 'topics' && <TopicsPanel directionId={direction.id} />}
          {active === tab.id && tab.id === 'notes' && <NotesPanel directionId={direction.id} />}
          {active === tab.id && tab.id === 'resources' && <ResourcesPanel directionId={direction.id} />}
        </div>
      ))}
    </div>
  )
}

interface DirectionPageProps {
  /** Slug of the fixed direction this sidebar section shows. */
  slug: string
  /** Sidebar label; shown as the heading at once, before the data arrives. */
  title: string
}

export function DirectionPage({ slug, title }: DirectionPageProps) {
  // currentData (not data) so another section's direction is never shown while this one loads.
  const { currentData: direction, error, isLoading, refetch } = useGetDirectionBySlugQuery(slug)

  return (
    <section data-direction-slug={slug} className="dir-page">
      <h2>{title}</h2>
      {isLoading && <p role="status">Loading…</p>}
      {error &&
        (normalizeApiError(error).status === 404 ? (
          <div role="alert" className="api-error">
            <p>
              The direction for this section was not found. The fixed directions are created by the
              database migrations, so apply them and reload the page.
            </p>
          </div>
        ) : (
          <ApiErrorMessage error={error} onRetry={() => void refetch()} />
        ))}
      {direction && (
        <>
          {/* Keyed by the direction so local state (open forms, chosen tab) starts
              fresh for another direction. Siblings need different keys. */}
          <DirectionHeader key={`header-${direction.id}`} direction={direction} />
          <DirectionTabs key={`tabs-${direction.id}`} direction={direction} />
        </>
      )}
    </section>
  )
}
