import { type ChangeEvent, useCallback, useEffect, useId, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import { focusAfterRemoval } from '../library/focus.ts'
import { FileRow } from './FileRow.tsx'
import { FILE_INPUT_ACCEPT, type FileParent, useGetFilesQuery } from './filesApi.ts'
import { useFileUpload } from './useFileUpload.ts'
import './files.css'

interface FilesSectionProps {
  parent: FileParent
  parentId: string
  /** Names the section for screen readers when several notes or resources are open. */
  parentTitle: string
  /** DOM id of the section, so a button can point at it with aria-controls. */
  id?: string
}

/** How long a "file no longer exists" notice stays, and how long a new file waits to be focused. */
const NOTICE_MS = 8000
const FOCUS_NEW_FILE_MS = 5000

/** The files attached to one note or resource: the list, and the control to attach another. */
export function FilesSection({ parent, parentId, parentTitle, id }: FilesSectionProps) {
  const fileRef = { parent, parentId }
  const { data: files, error, isLoading, refetch } = useGetFilesQuery(fileRef)
  const inputId = useId()
  const sectionRef = useRef<HTMLElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  // A freshly attached file shows up when the list refetches; focus moves to it once, then.
  const [focusFileId, setFocusFileId] = useState<string | null>(null)
  const [missingNotice, setMissingNotice] = useState<string | null>(null)
  const previousPhase = useRef<'idle' | 'busy'>('idle')

  const upload = useFileUpload(fileRef, (stored) => setFocusFileId(stored.id))
  const { phase } = upload
  const busy = phase !== 'idle'

  /**
   * Focus is "parked" when it is where this component left it (the chooser, the Cancel button) or
   * nowhere (a removed control). Only then may the component move it; it never takes it from
   * something the user went to meanwhile.
   */
  const focusIsParked = useCallback(() => {
    const active = document.activeElement
    return !active || active === document.body || active === inputRef.current || active === cancelRef.current
  }, [])

  useEffect(() => {
    if (!focusFileId || !files) return
    const name = [...(sectionRef.current?.querySelectorAll<HTMLElement>('[data-file-id]') ?? [])].find(
      (element) => element.dataset.fileId === focusFileId,
    )
    if (!name) return
    setFocusFileId(null) // used once
    if (focusIsParked()) name.focus()
  }, [files, focusFileId, focusIsParked])

  useEffect(() => {
    if (!focusFileId) return
    // If the list never shows the file (the refetch failed), stop waiting for it.
    const timer = setTimeout(() => setFocusFileId(null), FOCUS_NEW_FILE_MS)
    return () => clearTimeout(timer)
  }, [focusFileId])

  useEffect(() => {
    if (!missingNotice) return
    const timer = setTimeout(() => setMissingNotice(null), NOTICE_MS)
    return () => clearTimeout(timer)
  }, [missingNotice])

  useEffect(() => {
    const was = previousPhase.current
    previousPhase.current = phase === 'idle' ? 'idle' : 'busy'
    if (phase !== 'idle') {
      if (was === 'idle') {
        setFocusFileId(null)
        setMissingNotice(null)
      }
      // The chooser is disabled from now on. Focus goes to Cancel, which stays in the page until
      // the upload ends, so focus is never dropped on <body> while it runs. It is also taken back
      // at every phase change if something (e.g. the closing file dialog) dropped it meanwhile.
      if (was === 'idle' || focusIsParked()) cancelRef.current?.focus()
    } else if (was === 'busy') {
      // Back to the chooser, unless a new file already took focus or the user moved on.
      if (focusIsParked()) inputRef.current?.focus()
    }
  }, [phase, focusIsParked])

  function onChoose(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    // Reset right away so choosing the same file again (after a failure) fires another change.
    input.value = ''
    if (file) void upload.start(file)
  }

  const statusText =
    phase === 'finishing'
      ? `Checking ${upload.fileName}…`
      : busy
        ? `Uploading ${upload.fileName}…`
        : (upload.notice?.text ?? '')
  // A new key makes the text a new node: the same result twice in a row is announced twice.
  const statusKey = busy ? (phase === 'finishing' ? 'checking' : 'uploading') : (upload.notice?.id ?? 'none')

  return (
    <section ref={sectionRef} id={id} className="files" aria-label={`Files of ${parentTitle}`}>
      <h4>Files</h4>

      {isLoading && (
        <p role="status" className="lib-note">
          Loading files…
        </p>
      )}
      {error && !files && <ApiErrorMessage error={error} onRetry={() => void refetch()} />}
      {files && files.length === 0 && <p className="lib-note">No files yet.</p>}
      {files && files.length > 0 && (
        <ul className="files-list">
          {files.map((file) => (
            <FileRow
              key={file.id}
              fileRef={fileRef}
              file={file}
              onRemoved={(row) => focusAfterRemoval(row, inputRef.current)}
              onMissing={(row) => {
                // The row disappears when the list refetches, so the message is kept here.
                setMissingNotice(`“${file.fileName}” no longer exists. The list is being refreshed.`)
                focusAfterRemoval(row, inputRef.current)
              }}
            />
          ))}
        </ul>
      )}
      {missingNotice && (
        <p role="status" className="lib-note">
          {missingNotice}
        </p>
      )}

      <div className="files-attach">
        <label htmlFor={inputId}>Attach file</label>
        <input
          ref={inputRef}
          id={inputId}
          type="file"
          accept={FILE_INPUT_ACCEPT}
          disabled={busy}
          aria-describedby={`${inputId}-help`}
          onChange={onChoose}
        />
        <p id={`${inputId}-help`} className="lib-note">
          PDF, DOC or DOCX, up to 25 MB.
        </p>
      </div>

      {busy && (
        <div className="files-progress-row">
          <div
            className="files-progress"
            role="progressbar"
            aria-label={`Upload progress of ${upload.fileName}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={upload.percent}
          >
            <div className="files-progress-fill" style={{ width: `${upload.percent}%` }} />
          </div>
          <span aria-hidden="true">{upload.percent}%</span>
          {/* aria-disabled, not disabled: while the file is being checked it cannot be cancelled any more, but focus stays here. */}
          <button
            ref={cancelRef}
            type="button"
            aria-disabled={phase === 'finishing' ? true : undefined}
            onClick={upload.cancel}
            aria-label={`Cancel upload of ${upload.fileName}`}
          >
            Cancel
          </button>
        </div>
      )}

      {/* Always in the page, so that text put into it is announced. Percentages are not announced. */}
      <p role="status" aria-live="polite" className="files-status">
        <span key={statusKey}>{statusText}</span>
      </p>
      {upload.failure &&
        ('text' in upload.failure ? (
          <p key={upload.failure.id} role="alert" className="form-error">
            {upload.failure.text}
          </p>
        ) : (
          <ApiErrorMessage key={upload.failure.id} error={upload.failure.api} />
        ))}
    </section>
  )
}
