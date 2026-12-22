import { useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { FilesSection } from '../files/FilesSection.tsx'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { formatDate, humanize } from '../library/format.ts'
import { LinkChips } from '../library/LinkChips.tsx'
import { TagChip } from '../tags/TagChip.tsx'
import { NoteForm } from './NoteForm.tsx'
import { type NoteSummary, useDeleteNoteMutation, useGetNoteQuery } from './notesApi.ts'
import '../library/lib.css'
import '../tags/tag.css'

type Mode = 'closed' | 'view' | 'edit'

const FILES_FIRST_HINT = 'Delete its files first.'

interface NoteItemProps {
  summary: NoteSummary
  /** Called with this item's element after a successful delete, so the list can move focus. */
  onRemoved?: (element: HTMLElement | null) => void
  /** Called when a delete finds the note already gone; the list keeps a notice, because this item vanishes. */
  onMissing?: (title: string) => void
}

/** One note in the list. Opening it loads the full note (the list only has an excerpt). */
export function NoteItem({ summary, onRemoved, onMissing }: NoteItemProps) {
  const [mode, setMode] = useState<Mode>('closed')
  const [deleteNote] = useDeleteNoteMutation()
  const { data: note, isFetching, error } = useGetNoteQuery(summary.id, { skip: mode === 'closed' })
  const articleRef = useRef<HTMLElement>(null)
  const editButtonRef = useRef<HTMLButtonElement>(null)
  useRestoreFocus(mode === 'edit', editButtonRef)

  return (
    <article ref={articleRef} className="lib-card note-item">
      <h3>
        <button
          type="button"
          className="lib-card-title"
          aria-expanded={mode !== 'closed'}
          // Closing while editing would unmount the form and throw away what was typed.
          disabled={mode === 'edit'}
          onClick={() => setMode(mode === 'closed' ? 'view' : 'closed')}
        >
          {summary.title}
        </button>
      </h3>
      <p className="lib-card-meta">
        <span>{humanize(summary.noteType)}</span>
        <span>
          Updated <time dateTime={summary.updatedAt}>{formatDate(summary.updatedAt)}</time>
        </span>
      </p>

      {mode === 'closed' && summary.excerpt && <p className="lib-card-text">{summary.excerpt}</p>}

      {summary.tags.length > 0 && (
        <ul className="tag-list" aria-label="Tags">
          {summary.tags.map((tag) => (
            <li key={tag.id}>
              <TagChip name={tag.name} color={tag.color} />
            </li>
          ))}
        </ul>
      )}
      <LinkChips directions={summary.directions} topics={summary.topics} />

      {mode !== 'closed' && error && <ApiErrorMessage error={error} />}
      {mode !== 'closed' && !note && isFetching && (
        <p role="status" className="lib-note">
          Loading note…
        </p>
      )}

      {mode === 'view' && note && (
        <>
          {/* Content is user text: shown as text only, never as HTML. Markdown rendering comes later. */}
          <p className="lib-card-text lib-pre note-content">{note.content ?? 'This note has no content.'}</p>
          <div className="lib-card-actions">
            <button ref={editButtonRef} type="button" onClick={() => setMode('edit')}>
              Edit
            </button>
            <DeleteControl
              name={summary.title}
              warning="Delete this note? Its tags and links are removed. This cannot be undone."
              conflictMessage="This note still has files attached, so it cannot be deleted. Remove its files first."
              notFoundMessage="This note no longer exists. The list is being refreshed."
              blockedHint={summary.fileCount > 0 ? FILES_FIRST_HINT : undefined}
              onNotFound={() => onMissing?.(summary.title)}
              onDelete={async () => {
                await deleteNote(summary.id).unwrap()
                onRemoved?.(articleRef.current)
              }}
            />
          </div>
        </>
      )}

      {mode === 'edit' && note && (
        <NoteForm note={note} onDone={() => setMode('view')} onCancel={() => setMode('view')} />
      )}

      {/* Kept while editing too, so collapsing the note is the only thing that cancels a running upload. */}
      {mode !== 'closed' && note && <FilesSection parent="notes" parentId={summary.id} parentTitle={summary.title} />}
    </article>
  )
}
