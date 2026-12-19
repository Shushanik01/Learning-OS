import { type FormEvent, useRef, useState } from 'react'
import { MutationError } from '../library/MutationError.tsx'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { useRestoreFocus } from '../library/focus.ts'
import { NEUTRAL_COLOR, isHexColor } from '../tags/tag-color.ts'
import { TagChip } from '../tags/TagChip.tsx'
import { type Tag, useDeleteTagMutation, useUpdateTagMutation } from '../tags/tagsApi.ts'

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

interface TagRowProps {
  tag: Tag
  /** Called with this row's element after a successful delete, so the list can move focus. */
  onRemoved?: (element: HTMLElement | null) => void
  /** Called when a delete finds the tag already gone; the list keeps a notice, because this row vanishes. */
  onMissing?: (name: string) => void
}

export function TagRow({ tag, onRemoved, onMissing }: TagRowProps) {
  const [updateTag, { isLoading, error, reset }] = useUpdateTagMutation()
  const [deleteTag] = useDeleteTagMutation()
  const [renaming, setRenaming] = useState(false)
  const [name, setName] = useState(tag.name)
  const [nameError, setNameError] = useState<string | null>(null)
  // The colour input fires on every drag; the change is only sent when "Save colour" is pressed.
  const [colorDraft, setColorDraft] = useState<string | null>(null)
  const rowRef = useRef<HTMLLIElement>(null)
  const renameButtonRef = useRef<HTMLButtonElement>(null)
  useRestoreFocus(renaming, renameButtonRef)

  async function rename(event: FormEvent) {
    event.preventDefault()
    const trimmed = name.trim()
    if (!trimmed) {
      setNameError('Name is required.')
      return
    }
    setNameError(null)
    const result = await updateTag({ id: tag.id, name: trimmed })
    if (!result.error) setRenaming(false)
  }

  function stopRenaming() {
    setRenaming(false)
    setName(tag.name)
    setNameError(null)
    reset()
  }

  async function saveColor(color: string | null) {
    const result = await updateTag({ id: tag.id, color })
    if (!result.error) setColorDraft(null)
  }

  const shownColor = colorDraft ?? (isHexColor(tag.color) ? tag.color : NEUTRAL_COLOR)
  const colorChanged = colorDraft !== null && colorDraft.toLowerCase() !== (tag.color ?? '').toLowerCase()

  return (
    <li ref={rowRef} className="settings-tag">
      <div className="settings-tag-main">
        {renaming ? (
          <form className="settings-inline-form" onSubmit={(event) => void rename(event)}>
            <label>
              <span className="settings-visually-hidden">Name of tag {tag.name}</span>
              <input
                type="text"
                required
                autoFocus
                maxLength={100}
                value={name}
                onChange={(e) => setName(e.target.value)}
                aria-invalid={nameError !== null}
              />
            </label>
            {/* The accessible names start with the visible text (WCAG 2.5.3) and add which tag. */}
            <button type="submit" disabled={isLoading} aria-label={`Save name for ${tag.name}`}>
              {isLoading ? 'Saving…' : 'Save name'}
            </button>
            <button type="button" onClick={stopRenaming}>
              Cancel
            </button>
          </form>
        ) : (
          <TagChip name={tag.name} color={tag.color} />
        )}
        <span className="settings-counts">
          {plural(tag.noteCount, 'note')}, {plural(tag.resourceCount, 'resource')}
        </span>
      </div>

      <div className="settings-tag-actions">
        {!renaming && (
          <button ref={renameButtonRef} type="button" aria-label={`Rename tag ${tag.name}`} onClick={() => setRenaming(true)}>
            Rename
          </button>
        )}
        <input
          type="color"
          aria-label={`Colour of tag ${tag.name}`}
          value={shownColor}
          onChange={(e) => setColorDraft(e.target.value)}
        />
        {colorChanged && (
          <button
            type="button"
            disabled={isLoading}
            aria-label={`Save colour for ${tag.name}`}
            onClick={() => void saveColor(colorDraft)}
          >
            Save colour
          </button>
        )}
        {tag.color && (
          <button
            type="button"
            disabled={isLoading}
            aria-label={`Clear colour for ${tag.name}`}
            onClick={() => void saveColor(null)}
          >
            Clear colour
          </button>
        )}
        <DeleteControl
          name={`tag ${tag.name}`}
          warning={`Delete the tag "${tag.name}"? It is removed from all notes and resources, but the notes and resources themselves stay.`}
          conflictMessage="This tag cannot be deleted right now."
          notFoundMessage="This tag no longer exists. The list is being refreshed."
          onNotFound={() => onMissing?.(tag.name)}
          onDelete={async () => {
            await deleteTag(tag.id).unwrap()
            onRemoved?.(rowRef.current)
          }}
        />
      </div>

      {nameError && (
        <p role="alert" className="form-error">
          {nameError}
        </p>
      )}
      {error && (
        <MutationError
          error={error}
          conflict="A tag with this name already exists."
          notFound="This tag no longer exists. The list is being refreshed."
        />
      )}
    </li>
  )
}
