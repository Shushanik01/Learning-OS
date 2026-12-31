import { useEffect, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { focusAfterRemoval, useRestoreFocus } from '../library/focus.ts'
import { useCreateDsaPatternMutation, useGetDsaPatternsQuery } from './dsaApi.ts'
import { PatternForm, type PatternFormValues } from './PatternForm.tsx'
import { PatternRow } from './PatternRow.tsx'
import '../library/lib.css'
import './dsa.css'

/** The Patterns tab: one row per pattern, in the order the user chose. */
export function PatternsTab({ directionId }: { directionId: string }) {
  const { data: patterns, error, isLoading, isFetching, fulfilledTimeStamp, refetch } = useGetDsaPatternsQuery()
  const [createPattern] = useCreateDsaPatternMutation()
  const [adding, setAdding] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const container = useRef<HTMLDivElement>(null)
  const addButton = useRef<HTMLButtonElement>(null)
  useRestoreFocus(adding, addButton)

  // Where keyboard focus goes once the refreshed list is on screen (see PatternRow.move). A row that
  // moved is a different element after the refresh, so the button that was pressed lost its focus.
  const pendingFocus = useRef<string | null>(null)
  useEffect(() => {
    const key = pendingFocus.current
    if (key === null || isFetching) return
    pendingFocus.current = null
    const find = (wanted: string) => container.current?.querySelector<HTMLElement>(`[data-focus-key="${wanted}"]`) ?? null
    let target = find(key)
    // "<id>:up" is disabled when the pattern reached the top (":down" at the bottom): use the other button.
    if (!target || (target as HTMLButtonElement).disabled) {
      target = find(key.endsWith(':up') ? key.replace(/:up$/, ':down') : key.replace(/:down$/, ':up'))
    }
    target?.focus()
    // fulfilledTimeStamp changes on every finished fetch, also when the data came back unchanged.
  }, [patterns, isFetching, fulfilledTimeStamp])

  async function add(values: PatternFormValues) {
    const result = await createPattern({ name: values.name, description: values.description || undefined })
    if (result.error) return result.error
    setAdding(false)
    setNotice(`Added pattern "${result.data.name}".`)
  }

  return (
    <div className="dsa-patterns" ref={container}>
      <div className="lib-panel-header">
        <h3>Patterns</h3>
        {!adding && (
          <button
            ref={addButton}
            type="button"
            onClick={() => {
              setNotice(null)
              setAdding(true)
            }}
          >
            Add pattern
          </button>
        )}
      </div>
      {adding && (
        <PatternForm label="Add pattern" submitLabel="Add pattern" onSubmit={add} onCancel={() => setAdding(false)} />
      )}
      {notice && (
        <p role="status" className="lib-note">
          {notice}
        </p>
      )}

      {isLoading && <p role="status">Loading patterns…</p>}
      {/* A failed refresh keeps showing the patterns we already have. */}
      {error && !patterns && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}
      {patterns && patterns.length === 0 && <p className="lib-empty">No patterns yet. Add the first one.</p>}
      {patterns && patterns.length > 0 && (
        <ul className="dsa-pattern-list">
          {patterns.map((pattern, index) => (
            <PatternRow
              key={pattern.id}
              pattern={pattern}
              directionId={directionId}
              index={index}
              count={patterns.length}
              requestFocus={(key) => {
                pendingFocus.current = key
              }}
              onRemoved={(element) => focusAfterRemoval(element, addButton.current)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}
