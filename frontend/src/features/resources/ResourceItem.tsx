import { useId, useRef, useState } from 'react'
import { FilesSection } from '../files/FilesSection.tsx'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { formatDate, humanize } from '../library/format.ts'
import { LinkChips } from '../library/LinkChips.tsx'
import { TagChip } from '../tags/TagChip.tsx'
import { safeHref } from './resource-url.ts'
import { ResourceForm } from './ResourceForm.tsx'
import { type Resource, useDeleteResourceMutation } from './resourcesApi.ts'
import '../library/lib.css'
import '../tags/tag.css'
import './res.css'

const FILES_FIRST_HINT = 'Delete its files first.'

/** One resource in the list, with edit and delete. */
interface ResourceItemProps {
  resource: Resource
  /** Called with this item's element after a successful delete, so the list can move focus. */
  onRemoved?: (element: HTMLElement | null) => void
  /** Called when a delete finds the resource already gone; the list keeps a notice, because this item vanishes. */
  onMissing?: (title: string) => void
}

export function ResourceItem({ resource, onRemoved, onMissing }: ResourceItemProps) {
  const [editing, setEditing] = useState(false)
  const [showFiles, setShowFiles] = useState(false)
  const filesId = useId()
  const [deleteResource] = useDeleteResourceMutation()
  const href = safeHref(resource.url)
  const articleRef = useRef<HTMLElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  useRestoreFocus(editing, editButtonRef)

  return (
    <article ref={articleRef} className="lib-card res-item">
      <h3>{resource.title}</h3>
      <p className="lib-card-meta">
        <span>{humanize(resource.resourceType)}</span>
        <span>
          Updated <time dateTime={resource.updatedAt}>{formatDate(resource.updatedAt)}</time>
        </span>
      </p>

      {resource.url &&
        (href ? (
          // Only http(s) addresses become links; noopener keeps the opened page from reaching back to this one.
          <p className="res-url">
            <a href={href} target="_blank" rel="noopener noreferrer">
              {resource.url}
            </a>
          </p>
        ) : (
          // A stored address that is not http(s) is shown as plain text and is not clickable.
          <p className="res-url">
            <span>{resource.url}</span> <em>(not a web link)</em>
          </p>
        ))}

      {resource.description && <p className="lib-card-text lib-pre">{resource.description}</p>}

      {resource.tags.length > 0 && (
        <ul className="tag-list" aria-label="Tags">
          {resource.tags.map((tag) => (
            <li key={tag.id}>
              <TagChip name={tag.name} color={tag.color} />
            </li>
          ))}
        </ul>
      )}
      <LinkChips directions={resource.directions} topics={resource.topics} />

      {editing ? (
        <ResourceForm resource={resource} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      ) : (
        <div className="lib-card-actions">
          <button ref={editButtonRef} type="button" onClick={() => setEditing(true)}>
            Edit
          </button>
          <button
            type="button"
            aria-expanded={showFiles}
            aria-controls={showFiles ? filesId : undefined}
            aria-label={`Files (${resource.fileCount}) of ${resource.title}`}
            onClick={() => setShowFiles(!showFiles)}
          >
            {`Files (${resource.fileCount})`}
          </button>
          <DeleteControl
            name={resource.title}
            warning="Delete this resource? Its tags and links are removed. This cannot be undone."
            conflictMessage="This resource still has files attached, so it cannot be deleted. Remove its files first."
            notFoundMessage="This resource no longer exists. The list is being refreshed."
            blockedHint={resource.fileCount > 0 ? FILES_FIRST_HINT : undefined}
            onNotFound={() => onMissing?.(resource.title)}
            onDelete={async () => {
              await deleteResource(resource.id).unwrap()
              onRemoved?.(articleRef.current)
            }}
          />
        </div>
      )}

      {showFiles && <FilesSection id={filesId} parent="resources" parentId={resource.id} parentTitle={resource.title} />}
    </article>
  )
}
