import { FILE_KINDS, type FileKind, kindOfMimeType } from './file-types.js';

/** A stored file as the API returns it (contract 3.1). */
export interface FileItem {
  id: string;
  fileName: string;
  kind: FileKind;
  mimeType: string;
  fileSize: number;
  checksum: string;
  uploadedAt: string;
}

/** The columns of note_files and resource_files that the API needs. */
export interface FileRow {
  id: string;
  fileName: string;
  storageName: string;
  filePath: string;
  mimeType: string;
  fileSize: bigint;
  checksum: string | null;
  uploadedAt: Date;
}

/** The kind of a stored row. The database CHECKs guarantee a known type; the extension is the fallback. */
export function kindOfRow(row: Pick<FileRow, 'mimeType' | 'storageName'>): FileKind {
  const fromMime = kindOfMimeType(row.mimeType);
  if (fromMime) return fromMime;
  for (const [kind, info] of Object.entries(FILE_KINDS) as [FileKind, (typeof FILE_KINDS)[FileKind]][]) {
    if (row.storageName.endsWith(info.extension)) return kind;
  }
  throw new Error(`File ${row.storageName} has an unknown type`);
}

export function toFileItem(row: FileRow): FileItem {
  return {
    id: row.id,
    fileName: row.fileName,
    kind: kindOfRow(row),
    mimeType: row.mimeType,
    fileSize: Number(row.fileSize), // at most 25 MB, safe as a number
    checksum: row.checksum ?? '',
    uploadedAt: row.uploadedAt.toISOString(),
  };
}
