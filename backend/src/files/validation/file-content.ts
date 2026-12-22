import type { FileKind } from '../file-types.js';
import { checkWordCompoundFile } from './cfb.js';
import { readZipEntryNames } from './zip.js';

export type ContentCheck = { ok: true } | { ok: false; reason: string };

const PDF_WINDOW = 1024;

const MACROS_REASON = 'Word documents with macros are not accepted.';

/** Files that hold VBA macros, in any folder of a .docx (lower case). */
const MACRO_FILES: ReadonlySet<string> = new Set(['vbaproject.bin', 'vbadata.xml']);

const fail = (reason: string): ContentCheck => ({ ok: false, reason });

/**
 * Checks that the bytes really are a file of this kind ("file signature",
 * SRS security requirements). The bytes come from the browser, so this code
 * reads untrusted input: every offset and length read from the file must be
 * bounds-checked, and every loop must have a fixed maximum.
 *
 * Rules (owner: BE-A; contract: docs/architecture/files-api.md "Content checks"):
 * - pdf: "%PDF-" followed by a digit within the first 1024 bytes, and "%%EOF"
 *   within the last 1024 bytes (a cut-off upload fails here).
 * - doc: an OLE2 Compound File (header D0 CF 11 E0 A1 B1 1A E1, valid header
 *   fields, sector size 512 or 4096) whose root storage directly contains a
 *   stream named "WordDocument" (not one nested in another storage, not an
 *   unlinked entry) of at least 4096 bytes that starts with the Word FIB
 *   signature 0xA5EC or 0xA5DC. A password-protected .docx is also an OLE2
 *   file but has no WordDocument stream, so it fails here too. A root storage
 *   named Macros or _VBA_PROJECT_CUR (macros) is refused.
 * - docx: a ZIP file (starts with "PK\x03\x04") whose central directory
 *   (found through the End Of Central Directory record) lists
 *   "[Content_Types].xml" and "word/document.xml", and lists no
 *   vbaProject.bin or vbaData.xml in any folder (macros). Names are compared
 *   in lower case with "\" read as "/". ZIP64 is not needed for 25 MB files: refuse
 *   it with a clear reason.
 * - `reason` is a short English sentence for the user, e.g.
 *   "The file is not a valid PDF document".
 *
 * Never throws: any unexpected failure while reading counts as "not valid".
 */
export function checkFileContent(kind: FileKind, bytes: Uint8Array): ContentCheck {
  try {
    switch (kind) {
      case 'pdf':
        return checkPdf(bytes);
      case 'doc':
        return checkDoc(bytes);
      case 'docx':
        return checkDocx(bytes);
      default:
        return fail('This file type is not supported.');
    }
  } catch {
    return fail(`The file is not a valid ${kindLabel(kind)} document.`);
  }
}

function kindLabel(kind: unknown): string {
  return kind === 'pdf' ? 'PDF' : kind === 'doc' ? 'Word (.doc)' : kind === 'docx' ? 'Word (.docx)' : 'supported';
}

/** Index of the ASCII text in bytes[from, to), or -1. At most `to - from` steps. */
function indexOfAscii(bytes: Uint8Array, text: string, from: number, to: number): number {
  for (let start = from; start + text.length <= to; start++) {
    let matches = true;
    for (let i = 0; i < text.length; i++) {
      if (bytes[start + i] !== text.charCodeAt(i)) {
        matches = false;
        break;
      }
    }
    if (matches) return start;
  }
  return -1;
}

function checkPdf(bytes: Uint8Array): ContentCheck {
  const headerEnd = Math.min(bytes.length, PDF_WINDOW);
  const header = indexOfAscii(bytes, '%PDF-', 0, headerEnd);
  const versionDigit = header === -1 ? undefined : bytes[header + 5];
  if (versionDigit === undefined || header + 5 >= headerEnd || versionDigit < 0x30 || versionDigit > 0x39) {
    return fail('The file is not a valid PDF document.');
  }
  if (indexOfAscii(bytes, '%%EOF', Math.max(0, bytes.length - PDF_WINDOW), bytes.length) === -1) {
    return fail('The PDF file is incomplete or damaged (the end marker is missing).');
  }
  return { ok: true };
}

function checkDoc(bytes: Uint8Array): ContentCheck {
  const result = checkWordCompoundFile(bytes);
  if (result.ok) return { ok: true };
  if (result.problem === 'macros') return fail(MACROS_REASON);
  return fail(
    result.problem === 'no-word-document'
      ? 'The file is not a valid Word document (.doc): it has no Word document content.'
      : 'The file is not a valid Word document (.doc).',
  );
}

function checkDocx(bytes: Uint8Array): ContentCheck {
  const zip = readZipEntryNames(bytes);
  if (!zip.ok) {
    return fail(
      zip.problem === 'zip64'
        ? 'ZIP64 files are not supported. The file is too unusual to be a normal Word document (.docx).'
        : 'The file is not a valid Word document (.docx).',
    );
  }
  // Compare the way Word and most readers do: case-insensitive, "\\" as "/".
  const names = new Set<string>();
  let hasMacros = false;
  for (const stored of zip.names) {
    const name = stored.toLowerCase().replaceAll('\\', '/');
    names.add(name);
    if (MACRO_FILES.has(name.slice(name.lastIndexOf('/') + 1))) hasMacros = true;
  }
  if (!names.has('[content_types].xml') || !names.has('word/document.xml')) {
    return fail('The file is not a valid Word document (.docx).');
  }
  if (hasMacros) return fail(MACROS_REASON);
  return { ok: true };
}
