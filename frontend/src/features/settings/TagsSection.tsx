import { useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { focusAfterRemoval } from '../library/focus.ts'
import { useGetTagsQuery } from '../tags/tagsApi.ts'
import { TagRow } from './TagRow.tsx'
import './settings.css'

/** Tag management: counts, rename, colour and delete. */
export function TagsSection() {
  const { data: tags, isLoading, error, refetch } = useGetTagsQuery()
  const [notice, setNotice] = useState<string | null>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)

  return (
    <section className="settings-section" aria-labelledby="settings-tags-heading">
      {/* tabIndex -1: focusable by code only, the place focus goes when the last tag is deleted. */}
      <h3 id="settings-tags-heading" ref={headingRef} tabIndex={-1}>
        Tags
      </h3>
      <p className="settings-help">
        Tags are created while writing a note or resource. Here you can rename them, give them a colour or delete
        them.
      </p>
      <p role="status">{isLoading ? 'Loading tags…' : tags && tags.length === 0 ? 'No tags yet.' : ''}</p>
      {notice && <p role="status">{notice}</p>}
      {error && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}
      {tags && tags.length > 0 && (
        <ul className="settings-tags">
          {tags.map((tag) => (
            <TagRow
              key={tag.id}
              tag={tag}
              onRemoved={(element) => focusAfterRemoval(element, headingRef.current)}
              onMissing={(name) => setNotice(`The tag “${name}” no longer exists, so it was removed from the list.`)}
            />
          ))}
        </ul>
      )}
    </section>
  )
}
