import { type FormEvent, useState } from 'react'
import { humanize } from '../library/format.ts'
import { LinkPicker, type LinkValue } from '../library/LinkPicker.tsx'
import { MutationError } from '../library/MutationError.tsx'
import { TagPicker } from '../tags/TagPicker.tsx'
import {
  CONTENT_FORMATS,
  type ContentFormat,
  type CreateNoteRequest,
  type Note,
  NOTE_TYPES,
  type NoteType,
  useCreateNoteMutation,
  useUpdateNoteMutation,
} from './notesApi.ts'
import '../library/lib.css'

interface NoteFormProps {
  /** The note being edited; leave out to create one. */
  note?: Note
  /** Directions a new note starts linked to. */
  initialDirectionIds?: string[]
  onDone: () => void
  onCancel: () => void
}

export function NoteForm({ note, initialDirectionIds = [], onDone, onCancel }: NoteFormProps) {
  const [createNote, createState] = useCreateNoteMutation()
  const [updateNote, updateState] = useUpdateNoteMutation()
  const [title, setTitle] = useState(note?.title ?? '')
  const [noteType, setNoteType] = useState<NoteType>(note?.noteType ?? 'GENERAL')
  const [contentFormat, setContentFormat] = useState<ContentFormat>(note?.contentFormat ?? 'MARKDOWN')
  const [content, setContent] = useState(note?.content ?? '')
  const [links, setLinks] = useState<LinkValue>({
    directionIds: note ? note.directions.map(({ id }) => id) : initialDirectionIds,
    topicIds: note ? note.topics.map(({ id }) => id) : [],
  })
  const [tagIds, setTagIds] = useState(note ? note.tags.map(({ id }) => id) : [])
  const [titleError, setTitleError] = useState<string | null>(null)

  const { isLoading, error } = note ? updateState : createState

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      setTitleError('Title is required.')
      return
    }
    setTitleError(null)

    // On edit every set is sent in full: a present array replaces the stored set.
    const body: CreateNoteRequest = {
      title: trimmed,
      content,
      noteType,
      // On edit it is sent only when changed, so saving never rewrites a format the user did not touch.
      ...(!note || contentFormat !== note.contentFormat ? { contentFormat } : {}),
      directionIds: links.directionIds,
      topicIds: links.topicIds,
      tagIds,
    }
    const result = note ? await updateNote({ id: note.id, ...body }) : await createNote(body)
    if (!result.error) onDone()
  }

  return (
    <form className="lib-form" onSubmit={(event) => void onSubmit(event)} aria-label={note ? 'Edit note' : 'New note'}>
      <label>
        Title
        <input
          type="text"
          required
          autoFocus
          maxLength={250}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-invalid={titleError !== null}
        />
      </label>
      {titleError && (
        <p role="alert" className="form-error">
          {titleError}
        </p>
      )}
      <label>
        Note type
        <select value={noteType} onChange={(e) => setNoteType(e.target.value as NoteType)}>
          {NOTE_TYPES.map((type) => (
            <option key={type} value={type}>
              {humanize(type)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Format
        <select value={contentFormat} onChange={(e) => setContentFormat(e.target.value as ContentFormat)}>
          {CONTENT_FORMATS.map((format) => (
            <option key={format} value={format}>
              {humanize(format)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Content
        <textarea rows={8} maxLength={200000} value={content} onChange={(e) => setContent(e.target.value)} />
      </label>
      <LinkPicker value={links} onChange={setLinks} />
      <TagPicker value={tagIds} onChange={setTagIds} />
      {error && (
        <MutationError
          error={error}
          notFound="This note, or one of its directions, topics or tags, no longer exists. The lists are being refreshed; check your choices and try again."
        />
      )}
      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : note ? 'Save note' : 'Create note'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
