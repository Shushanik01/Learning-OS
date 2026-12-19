import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { normalizeApiError } from '../../services/api-error.ts'
import { TagChip } from './TagChip.tsx'
import { type Tag, useCreateTagMutation, useGetTagsQuery } from './tagsApi.ts'
import './tag.css'

interface TagPickerProps {
  /** Ids of the selected tags. */
  value: string[]
  onChange: (tagIds: string[]) => void
}

/** Multi-select over the existing tags, with inline creation of a new one. */
export function TagPicker({ value, onChange }: TagPickerProps) {
  const inputId = useId()
  const { data: tags = [], isLoading, isSuccess, error: loadError } = useGetTagsQuery()
  const [createTag, { isLoading: isCreating, error: createError, reset }] = useCreateTagMutation()
  const [query, setQuery] = useState('')
  // A tag created a moment ago may not be in the refetched list yet, but must already show as selected.
  const [justCreated, setJustCreated] = useState<Tag[]>([])

  const allTags = [...tags, ...justCreated.filter((made) => !tags.some((tag) => tag.id === made.id))]
  const needle = query.trim().toLowerCase()
  const matches = allTags.filter((tag) => tag.name.toLowerCase().includes(needle))
  const exact = allTags.find((tag) => tag.name.toLowerCase() === needle)
  const selected = value.flatMap((id) => allTags.find((tag) => tag.id === id) ?? [])
  // Selected ids the loaded list does not know were deleted elsewhere; the server would answer
  // 404 on save, so they are shown (and removable) instead of staying hidden.
  const unknown = isSuccess ? value.filter((id) => !allTags.some((tag) => tag.id === id)) : []

  // create() finishes after an await; by then the user may have ticked other tags,
  // so it must append to the newest selection, not the one it started with.
  const latest = useRef(value)
  useEffect(() => {
    latest.current = value
  }, [value])

  function toggle(id: string) {
    onChange(value.includes(id) ? value.filter((current) => current !== id) : [...value, id])
  }

  async function create() {
    const name = query.trim()
    if (!name || isCreating) return
    try {
      const tag = await createTag({ name }).unwrap()
      setJustCreated((current) => [...current, tag])
      onChange([...latest.current, tag.id])
      setQuery('')
    } catch {
      // The error is shown from the mutation state below.
    }
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return
    // Enter must not submit the note form this picker sits in.
    event.preventDefault()
    if (exact) {
      if (!value.includes(exact.id)) toggle(exact.id)
      setQuery('')
    } else if (needle) {
      void create()
    }
  }

  const conflict = createError && normalizeApiError(createError).status === 409

  return (
    <fieldset className="tag-picker">
      <legend>Tags</legend>

      {selected.length > 0 && (
        <ul className="tag-picker-selected" aria-label="Selected tags">
          {selected.map((tag) => (
            <li key={tag.id}>
              <TagChip name={tag.name} color={tag.color} />
              <button type="button" className="tag-remove" aria-label={`Remove tag ${tag.name}`} onClick={() => toggle(tag.id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      {unknown.length > 0 && (
        <ul className="tag-picker-selected" aria-label="Unknown tags">
          {unknown.map((id) => (
            <li key={id}>
              <span className="tag-chip">Unknown tag (deleted)</span>
              <button type="button" className="tag-remove" aria-label="Remove unknown tag" onClick={() => toggle(id)}>
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <label htmlFor={inputId} className="tag-picker-label">
        Search or create a tag
      </label>
      <input
        id={inputId}
        type="text"
        value={query}
        maxLength={100}
        onChange={(event) => {
          setQuery(event.target.value)
          if (createError) reset()
        }}
        onKeyDown={onKeyDown}
      />

      {isLoading && (
        <p role="status" className="tag-picker-note">
          Loading tags…
        </p>
      )}
      {loadError && <ApiErrorMessage error={loadError} />}

      {matches.length > 0 && (
        <ul className="tag-picker-options">
          {matches.map((tag) => (
            <li key={tag.id}>
              <label className="tag-option">
                <input type="checkbox" checked={value.includes(tag.id)} onChange={() => toggle(tag.id)} />
                <TagChip name={tag.name} color={tag.color} />
              </label>
            </li>
          ))}
        </ul>
      )}
      {needle && !exact && (
        <button type="button" className="tag-create" disabled={isCreating} onClick={() => void create()}>
          {isCreating ? 'Creating…' : `Create tag "${query.trim()}"`}
        </button>
      )}

      {conflict ? (
        <p role="alert" className="form-error">
          A tag with this name already exists. Search for it in the list above.
        </p>
      ) : (
        createError && <ApiErrorMessage error={createError} />
      )}
    </fieldset>
  )
}
