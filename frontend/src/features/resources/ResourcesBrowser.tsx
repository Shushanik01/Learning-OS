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
import { ResourceForm } from './ResourceForm.tsx'
import { ResourceItem } from './ResourceItem.tsx'
import { RESOURCE_TYPES, type ResourceType, useGetResourcesQuery } from './resourcesApi.ts'
import '../library/lib.css'
import './res.css'

const TYPE_OPTIONS = RESOURCE_TYPES.map((type) => ({ value: type, label: humanize(type) }))

interface ResourcesBrowserProps {
  /** Locks the list to one direction and links new resources to it. */
  directionId?: string
}

/** Search, filters, list, pagination and the "New resource" form; used by the panel and the page. */
export function ResourcesBrowser({ directionId }: ResourcesBrowserProps) {
  const controls = useListFilters()
  const { setPage } = controls
  const [creating, setCreating] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const newButtonRef = useRef<HTMLButtonElement>(null)
  useRestoreFocus(creating, newButtonRef)

  const { data, isLoading, isFetching, error, refetch } = useGetResourcesQuery({
    ...toListParams(controls, directionId),
    resourceType: (controls.filters.type || undefined) as ResourceType | undefined,
  })

  // After deleting the last resource of the last page, move back to the page that still exists.
  const lastPage = data ? totalPagesOf(data.total, data.pageSize) : 1
  useEffect(() => {
    if (data && data.page > lastPage && controls.page !== lastPage) setPage(lastPage)
  }, [data, lastPage, controls.page, setPage])

  return (
    <div className="res-browser">
      <div className="lib-panel-header">
        {directionId !== undefined && <Link to="/resources">All resources</Link>}
        {!creating && (
          <button ref={newButtonRef} type="button" onClick={() => setCreating(true)}>
            New resource
          </button>
        )}
      </div>

      {creating && (
        <ResourceForm
          initialDirectionIds={directionId ? [directionId] : []}
          onDone={() => setCreating(false)}
          onCancel={() => setCreating(false)}
        />
      )}

      <ListToolbar
        controls={controls}
        searchLabel="Search resources"
        typeLabel="Resource type"
        typeOptions={TYPE_OPTIONS}
        fixedDirectionId={directionId}
        showDirectionFilter={directionId === undefined}
      />

      {error && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}

      <ResultStatus isLoading={isLoading} total={data?.total} singular="resource" plural="resources" />

      {notice && (
        <p role="status" className="lib-note">
          {notice}
        </p>
      )}

      {data && (
        <div aria-busy={isFetching}>
          {data.items.length === 0 ? (
            data.total > 0 && <p className="lib-empty">No resources on this page.</p>
          ) : (
            data.items.map((resource) => (
              <ResourceItem
                key={resource.id}
                resource={resource}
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
