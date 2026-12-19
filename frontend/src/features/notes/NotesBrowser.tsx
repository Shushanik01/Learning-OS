import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { focusAfterRemoval, useRestoreFocus } from '../library/focus.ts'
import { humanize } from '../library/format.ts'
import { ListToolbar } from '../library/ListToolbar.tsx'
import { ResultStatus } from '../library/ResultStatus.tsx'
import { totalPagesOf } from '../library/list-params.ts'
import { Pagination } from '../library/Pagination.tsx'
import { toListParams, useListFilters } from '../library/useListFilters.ts'
import { NoteForm } from './NoteForm.tsx'
import { NoteItem } from './NoteItem.tsx'
import { NOTE_TYPES, type NoteType, useGetNotesQuery } from './notesApi.ts'
import '../library/lib.css'
import './note.css'

const TYPE_OPTIONS = NOTE_TYPES.map((type) => ({ value: type, label: humanize(type) }))

interface NotesBrowserProps {
  /** Locks the list to one direction and links new notes to it. */
  directionId?: string
}

/** Search, filters, list, pagination and the "New note" form; used by the panel and the page. */
export function NotesBrowser({ directionId }: NotesBrowserProps) {
  const controls = useListFilters()
  const { setPage } = controls
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const newButtonRef = useRef<HTMLButtonElement>(null)
  useRestoreFocus(creating, newButtonRef)

  const { data, isLoading, isFetching, error, refetch } = useGetNotesQuery({
    ...toListParams(controls, directionId),
    noteType: (controls.filters.type || undefined) as NoteType | undefined,
  })

  // After deleting the last note of the last page, move back to the page that still exists.
  const lastPage = data ? totalPagesOf(data.total, data.pageSize) : 1
  useEffect(() => {
    if (data && data.page > lastPage && controls.page !== lastPage) setPage(lastPage)
  }, [data, lastPage, controls.page, setPage])

  return (
    <div className="note-browser">
      <div className="lib-panel-header">
        {directionId !== undefined && <Link to="/notes">All notes</Link>}
        {!creating && (
          <button ref={newButtonRef} type="button" onClick={() => setCreating(true)}>
            New note
          </button>
        )}
      </div>

      {creating && (
        <NoteForm
          initialDirectionIds={directionId ? [directionId] : []}
          onDone={() => setCreating(false)}
          onCancel={() => setCreating(false)}
        />
      )}

      <ListToolbar
        controls={controls}
        searchLabel="Search notes"
        typeLabel="Note type"
        typeOptions={TYPE_OPTIONS}
        fixedDirectionId={directionId}
        showDirectionFilter={directionId === undefined}
      />

      {error && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}

      <ResultStatus isLoading={isLoading} total={data?.total} singular="note" plural="notes" />

      {notice && (
        <p role="status" className="lib-note">
          {notice}
        </p>
      )}

      {data && (
        <div aria-busy={isFetching}>
          {data.items.length === 0 ? (
            data.total > 0 && <p className="lib-empty">No notes on this page.</p>
          ) : (
            data.items.map((note) => (
              <NoteItem
                key={note.id}
                summary={note}
                onRemoved={(element) => focusAfterRemoval(element, newButtonRef.current)}
                onMissing={(title) => setNotice(`“${title}” no longer exists, so it was removed from the list.`)}
              />
            ))
          )}
          <Pagination page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} />
        </div>
      )}
    </div>
  )
}
