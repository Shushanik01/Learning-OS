/**
 * File rules shared by the whole files feature. Sources: SRS "File Storage"
 * (PDF, DOC, DOCX; 25 MB), infrastructure-design.md 4.1 (URL expiry) and P6
 * (quota, approved 2026-12-19). The database CHECKs repeat the type and size
 * rules (migration 20261219100000).
 */

/** 25 MB per file (26 214 400 bytes). */
export const MAX_FILE_BYTES = 26_214_400;

/** Uploads are refused once stored files would pass 8 GB: 80% of R2's free 10 GB. */
export const STORAGE_QUOTA_BYTES = 8_000_000_000;

/** How long the browser's presigned PUT URL works. */
export const UPLOAD_URL_TTL_SECONDS = 10 * 60;

/**
 * How long after creation an upload can still be completed. Longer than the URL
 * expiry: a slow upload that started in time may finish after the URL expired.
 */
export const UPLOAD_COMPLETE_WINDOW_SECONDS = 60 * 60;

/**
 * A VERIFYING claim older than this is treated as abandoned (crashed request).
 * Every storage call has its own timeout (head/delete 15 s, copy 30 s, read 60 s, two attempts at most),
 * so a live complete stays far below this.
 */
export const VERIFY_CLAIM_TIMEOUT_SECONDS = 5 * 60;

/** How long a presigned download URL works. Long enough for a PDF viewer's range requests. */
export const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;

export type FileKind = 'pdf' | 'doc' | 'docx';

export interface FileKindInfo {
  extension: `.${FileKind}`;
  mimeType: string;
  /** Opens in the browser (PDF) instead of downloading. */
  inline: boolean;
}

export const FILE_KINDS: Record<FileKind, FileKindInfo> = {
  pdf: { extension: '.pdf', mimeType: 'application/pdf', inline: true },
  doc: { extension: '.doc', mimeType: 'application/msword', inline: false },
  docx: {
    extension: '.docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    inline: false,
  },
};

export const ALLOWED_MIME_TYPES: readonly string[] = Object.values(FILE_KINDS).map(
  (info) => info.mimeType,
);

/** The kind for an allowed MIME type, or null. */
export function kindOfMimeType(mimeType: string): FileKind | null {
  for (const [kind, info] of Object.entries(FILE_KINDS) as [FileKind, FileKindInfo][]) {
    if (info.mimeType === mimeType) return kind;
  }
  return null;
}

/** Object keys. The database CHECKs enforce the same shapes. */
export const pendingKeyFor = (uploadId: string) => `pending/${uploadId}`;
export const storageNameFor = (fileId: string, kind: FileKind) => `${fileId}${FILE_KINDS[kind].extension}`;
export const fileKeyFor = (fileId: string, kind: FileKind) => `files/${storageNameFor(fileId, kind)}`;
