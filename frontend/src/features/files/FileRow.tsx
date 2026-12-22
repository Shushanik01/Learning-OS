import { useRef, useState } from 'react'
import { DeleteControl } from '../library/DeleteControl.tsx'
import { formatDate } from '../library/format.ts'
import { formatFileSize } from './file-checks.ts'
import { FILE_KINDS, type FileItem, type ParentRef, fileDownloadUrl, useDeleteFileMutation } from './filesApi.ts'

interface FileRowProps {
  fileRef: ParentRef
  file: FileItem
  /** Called with this row after a successful delete, so the list can move focus. */
  onRemoved: (row: HTMLElement | null) => void
  /** Called with this row when the server says the file is already gone (404). */
  onMissing: (row: HTMLElement | null) => void
}

/** One attached file: name, kind, size, date, and Open (PDF only), Download and Delete. */
export function FileRow({ fileRef, file, onRemoved, onMissing }: FileRowProps) {
  const [deleteFile] = useDeleteFileMutation()
  const rowRef = useRef<HTMLLIElement>(null)
  const kind = FILE_KINDS[file.kind]
  // The server confirmed the delete. The row goes at once, so a failing list refresh cannot leave it behind.
  const [deleted, setDeleted] = useState(false)

  if (deleted) return <li ref={rowRef} hidden />

  return (
    <li ref={rowRef} className="file-row">
      <div className="file-info">
        {/* tabIndex -1: focusable by script, so a new file can be announced and focused after an upload. */}
        <span className="file-name" dir="auto" tabIndex={-1} data-file-id={file.id}>
          {file.fileName}
        </span>
        <span className="file-meta">
          <span>{kind.label}</span>
          <span>{formatFileSize(file.fileSize)}</span>
          <span>
            Added <time dateTime={file.uploadedAt}>{formatDate(file.uploadedAt)}</time>
          </span>
        </span>
      </div>

      <div className="file-actions">
        {kind.inline && (
          // The API redirects to a short-lived storage URL; the new tab must not reach back to this page.
          <a
            className="file-link"
            href={fileDownloadUrl(fileRef, file.id, 'inline')}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`Open ${file.fileName}`}
          >
            Open
          </a>
        )}
        <a
          className="file-link"
          href={fileDownloadUrl(fileRef, file.id, 'attachment')}
          // A new tab, so an API error page can never replace the app.
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Download ${file.fileName}`}
        >
          Download
        </a>
        <DeleteControl
          name={file.fileName}
          warning={`Delete “${file.fileName}”? The file is removed for good. This cannot be undone.`}
          conflictMessage="This file cannot be deleted right now. Try again in a moment."
          notFoundMessage="This file no longer exists. The list is being refreshed."
          onNotFound={() => onMissing(rowRef.current)}
          onDelete={async () => {
            await deleteFile({ ...fileRef, fileId: file.id }).unwrap()
            setDeleted(true)
            onRemoved(rowRef.current)
          }}
        />
      </div>
    </li>
  )
}
