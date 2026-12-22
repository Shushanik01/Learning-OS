import { FILE_KINDS, type FileKind, MAX_FILE_BYTES } from './filesApi.ts'

/** The backend allows 1–255 characters in a file name. */
export const MAX_FILE_NAME_LENGTH = 255

/** `1536` -> `1.5 KB`. Binary units, so the 25 MB limit reads as "25 MB". */
export function formatFileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB']
  const last = units.length - 1
  let value = bytes
  let unit = 0
  while (unit < last && value >= 1024) {
    value /= 1024
    unit += 1
  }
  // The unit is chosen after rounding: 1 048 575 B is 1023.999 KB, which must read "1 MB", not "1024 KB".
  if (unit > 0 && unit < last && Number(value.toFixed(1)) >= 1024) {
    value /= 1024
    unit += 1
  }
  // Whole bytes have no decimals; larger units get one, dropped when it is ".0".
  const text = unit === 0 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '')
  return `${text} ${units[unit]}`
}

export type FileCheck =
  | { ok: true; kind: FileKind; contentType: string }
  | { ok: false; message: string }

const refuse = (message: string): FileCheck => ({ ok: false, message })

/**
 * Checks a chosen file before anything is sent. The kind and content type come from the
 * extension, never from `File.type`, which differs between systems (and is often empty
 * for .doc and .docx). The server repeats every check.
 */
export function checkFile(file: Pick<File, 'name' | 'size'>): FileCheck {
  // Like the server: NFC, then trim. The length counts characters (code points), not UTF-16 units.
  const name = file.name.normalize('NFC').trim()
  const dot = name.lastIndexOf('.')
  const extension = dot >= 0 ? name.slice(dot).toLowerCase() : ''
  const kind = (Object.keys(FILE_KINDS) as FileKind[]).find((key) => FILE_KINDS[key].extension === extension)

  if (!kind) return refuse('Only PDF, DOC and DOCX files can be attached.')
  if (dot === 0) return refuse('The file name needs a name before the extension.')
  if ([...name].length > MAX_FILE_NAME_LENGTH) {
    return refuse(`The file name is too long (${MAX_FILE_NAME_LENGTH} characters at most).`)
  }
  if (file.size < 1) return refuse('This file is empty.')
  if (file.size > MAX_FILE_BYTES) {
    return refuse(`This file is too large. The limit is ${formatFileSize(MAX_FILE_BYTES)} per file.`)
  }
  return { ok: true, kind, contentType: FILE_KINDS[kind].mimeType }
}
