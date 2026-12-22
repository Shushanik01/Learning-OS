import { env } from '../../config/env'
import { api } from '../../services/api'
import { tagsAfterWrite } from '../library/list-params.ts'

// Types and endpoints for file attachments. They mirror docs/architecture/files-api.md.
// The file bytes never go through these endpoints: the browser PUTs them
// directly to storage with the presigned URL from startUpload (see the
// uploader in this folder), then calls completeUpload.

export type FileParent = 'notes' | 'resources'
export type FileKind = 'pdf' | 'doc' | 'docx'

export interface FileItem {
  id: string
  fileName: string
  kind: FileKind
  mimeType: string
  fileSize: number
  /** Lowercase hex SHA-256, computed by the backend. */
  checksum: string
  uploadedAt: string
}

export interface UploadTicket {
  uploadId: string
  upload: {
    /** On the storage host, not on /api. */
    url: string
    method: 'PUT'
    /** Send exactly these headers: Content-Type is part of the signature. */
    headers: Record<string, string>
  }
  urlExpiresAt: string
  completeBy: string
}

export interface ParentRef {
  parent: FileParent
  parentId: string
}

export interface StartUploadArgs extends ParentRef {
  fileName: string
  fileSize: number
  contentType: string
}

/** 25 MB, the same limit as the backend (SRS). */
export const MAX_FILE_BYTES = 26_214_400

export const FILE_KINDS: Record<FileKind, { extension: string; mimeType: string; label: string; inline: boolean }> = {
  pdf: { extension: '.pdf', mimeType: 'application/pdf', label: 'PDF', inline: true },
  doc: { extension: '.doc', mimeType: 'application/msword', label: 'DOC', inline: false },
  docx: {
    extension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'DOCX',
    inline: false,
  },
}

/** For `<input type="file" accept>`. */
export const FILE_INPUT_ACCEPT = [
  ...Object.values(FILE_KINDS).map((kind) => kind.extension),
  ...Object.values(FILE_KINDS).map((kind) => kind.mimeType),
].join(',')

/** Error codes the files API sends in `code` (besides the generic ones). */
export type FileErrorCode =
  | 'FILE_NAME_INVALID'
  | 'FILE_TYPE_NOT_ALLOWED'
  | 'STORAGE_QUOTA_EXCEEDED'
  | 'STORAGE_NOT_CONFIGURED'
  | 'STORAGE_UNAVAILABLE'
  | 'UPLOAD_NOT_RECEIVED'
  | 'UPLOAD_CHANGED'
  | 'UPLOAD_IN_PROGRESS'
  | 'UPLOAD_CANCELLED'
  | 'UPLOAD_EXPIRED'
  | 'FILE_REJECTED'

/** Ids come from the server, but they still go through encodeURIComponent before they enter a URL. */
const seg = encodeURIComponent

const base = ({ parent, parentId }: ParentRef) => `/${parent}/${seg(parentId)}/files`

/**
 * `complete` reads, hashes and copies up to 25 MB on the server, so it gets its own, longer
 * timeout than the 15 s default of the other requests.
 */
export const COMPLETE_TIMEOUT_MS = 90_000

/** Cache tag for one parent's file list. */
export const filesTag = ({ parent, parentId }: ParentRef) => ({ type: 'File' as const, id: `${parent}:${parentId}` })

/**
 * The parent's list: its `fileCount` changes when files are added or removed. Only the LIST tag is
 * used on purpose: it refetches the list that shows `fileCount`, while the parent's own tag would
 * also reload an open note's detail, which does not use the count.
 */
export function parentTags({ parent }: ParentRef) {
  return [{ type: parent === 'notes' ? ('Note' as const) : ('Resource' as const), id: 'LIST' }]
}

/** Refreshes the file list and the parent's `fileCount`, e.g. after a `complete` whose answer was lost. */
export const refreshFileTags = (ref: ParentRef) => api.util.invalidateTags([filesTag(ref), ...parentTags(ref)])

/**
 * Link for Open (inline, PDF only) or Download. The API answers with a redirect
 * to a short-lived storage URL; the session cookie goes with the navigation.
 */
export function fileDownloadUrl(ref: ParentRef, fileId: string, disposition: 'inline' | 'attachment'): string {
  return `${env.VITE_API_BASE_URL}${base(ref)}/${seg(fileId)}/download?disposition=${disposition}`
}

export const filesApi = api.injectEndpoints({
  endpoints: (build) => ({
    getFiles: build.query<FileItem[], ParentRef>({
      query: (ref) => base(ref),
      providesTags: (_result, _error, ref) => [filesTag(ref)],
    }),

    startUpload: build.mutation<UploadTicket, StartUploadArgs>({
      query: ({ fileName, fileSize, contentType, ...ref }) => ({
        url: `${base(ref)}/uploads`,
        method: 'POST',
        body: { fileName, fileSize, contentType },
      }),
    }),

    completeUpload: build.mutation<FileItem, ParentRef & { uploadId: string }>({
      query: ({ uploadId, ...ref }) => ({
        url: `${base(ref)}/uploads/${seg(uploadId)}/complete`,
        method: 'POST',
        timeout: COMPLETE_TIMEOUT_MS,
      }),
      invalidatesTags: (_result, error, ref) => tagsAfterWrite(error, [filesTag(ref), ...parentTags(ref)]),
    }),

    cancelUpload: build.mutation<void, ParentRef & { uploadId: string }>({
      query: ({ uploadId, ...ref }) => ({ url: `${base(ref)}/uploads/${seg(uploadId)}`, method: 'DELETE' }),
    }),

    deleteFile: build.mutation<void, ParentRef & { fileId: string }>({
      query: ({ fileId, ...ref }) => ({ url: `${base(ref)}/${seg(fileId)}`, method: 'DELETE' }),
      invalidatesTags: (_result, error, ref) => tagsAfterWrite(error, [filesTag(ref), ...parentTags(ref)]),
    }),
  }),
})

export const {
  useGetFilesQuery,
  useStartUploadMutation,
  useCompleteUploadMutation,
  useCancelUploadMutation,
  useDeleteFileMutation,
} = filesApi
