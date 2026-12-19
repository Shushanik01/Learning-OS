import { type FormEvent, useState } from 'react'
import { humanize } from '../library/format.ts'
import { LinkPicker, type LinkValue } from '../library/LinkPicker.tsx'
import { MutationError } from '../library/MutationError.tsx'
import { TagPicker } from '../tags/TagPicker.tsx'
import { validateResourceUrl } from './resource-url.ts'
import {
  type CreateResourceRequest,
  RESOURCE_TYPES,
  type Resource,
  type ResourceType,
  useCreateResourceMutation,
  useUpdateResourceMutation,
} from './resourcesApi.ts'
import '../library/lib.css'

interface ResourceFormProps {
  /** The resource being edited; leave out to create one. */
  resource?: Resource
  /** Directions a new resource starts linked to. */
  initialDirectionIds?: string[]
  onDone: () => void
  onCancel: () => void
}

export function ResourceForm({ resource, initialDirectionIds = [], onDone, onCancel }: ResourceFormProps) {
  const [createResource, createState] = useCreateResourceMutation()
  const [updateResource, updateState] = useUpdateResourceMutation()
  const [title, setTitle] = useState(resource?.title ?? '')
  const [url, setUrl] = useState(resource?.url ?? '')
  const [resourceType, setResourceType] = useState<ResourceType>(resource?.resourceType ?? 'ARTICLE')
  const [description, setDescription] = useState(resource?.description ?? '')
  const [links, setLinks] = useState<LinkValue>({
    directionIds: resource ? resource.directions.map(({ id }) => id) : initialDirectionIds,
    topicIds: resource ? resource.topics.map(({ id }) => id) : [],
  })
  const [tagIds, setTagIds] = useState(resource ? resource.tags.map(({ id }) => id) : [])
  const [titleError, setTitleError] = useState<string | null>(null)
  const [urlError, setUrlError] = useState<string | null>(null)

  const { isLoading, error } = resource ? updateState : createState

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    const trimmed = title.trim()
    const nextTitleError = trimmed ? null : 'Title is required.'
    const nextUrlError = validateResourceUrl(url)
    setTitleError(nextTitleError)
    setUrlError(nextUrlError)
    if (nextTitleError || nextUrlError) return

    // On edit every set is sent in full: a present array replaces the stored set.
    const body: CreateResourceRequest = {
      title: trimmed,
      url: url.trim() || null,
      resourceType,
      description,
      directionIds: links.directionIds,
      topicIds: links.topicIds,
      tagIds,
    }
    const result = resource ? await updateResource({ id: resource.id, ...body }) : await createResource(body)
    if (!result.error) onDone()
  }

  return (
    <form
      className="lib-form"
      noValidate
      onSubmit={(event) => void onSubmit(event)}
      aria-label={resource ? 'Edit resource' : 'New resource'}
    >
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
        URL
        <input
          type="text"
          inputMode="url"
          autoComplete="off"
          maxLength={2048}
          placeholder="https://"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          aria-invalid={urlError !== null}
        />
      </label>
      {urlError && (
        <p role="alert" className="form-error">
          {urlError}
        </p>
      )}
      <label>
        Resource type
        <select value={resourceType} onChange={(e) => setResourceType(e.target.value as ResourceType)}>
          {RESOURCE_TYPES.map((type) => (
            <option key={type} value={type}>
              {humanize(type)}
            </option>
          ))}
        </select>
      </label>
      <label>
        Description
        <textarea rows={4} maxLength={5000} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <LinkPicker value={links} onChange={setLinks} />
      <TagPicker value={tagIds} onChange={setTagIds} />
      {error && (
        <MutationError
          error={error}
          notFound="This resource, or one of its directions, topics or tags, no longer exists. The lists are being refreshed; check your choices and try again."
        />
      )}
      <div className="lib-actions">
        <button type="submit" disabled={isLoading}>
          {isLoading ? 'Saving…' : resource ? 'Save resource' : 'Create resource'}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
