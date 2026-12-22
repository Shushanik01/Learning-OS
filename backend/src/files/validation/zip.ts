/**
 * Reader for the part of a ZIP file needed to see which entries a Word
 * document contains: the End Of Central Directory record and the central
 * directory. Nothing is decompressed.
 *
 * The bytes are untrusted. Every offset is bounds-checked, nothing is
 * allocated from a size field, and the loops are capped (65 557 bytes back to
 * the end record, MAX_ENTRIES central directory entries).
 */

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;

const END_RECORD_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
/** The end record is followed by a comment of at most 65 535 bytes. */
const MAX_END_SEARCH = END_RECORD_SIZE + 0xffff;
/** More entries than any real Word document has; the field itself allows 65 535. */
export const MAX_ZIP_ENTRIES = 10_000;

export type ZipProblem =
  | 'signature'
  | 'end-record'
  | 'zip64'
  | 'multi-disk'
  | 'central-directory'
  | 'too-many-entries'
  | 'entry';

export type ZipResult = { ok: true; names: ReadonlySet<string> } | { ok: false; problem: ZipProblem };

const bad = (problem: ZipProblem): ZipResult => ({ ok: false, problem });

/** The names listed in the central directory, exactly as stored (bytes as latin1 characters). */
export function readZipEntryNames(bytes: Uint8Array): ZipResult {
  if (bytes.length < END_RECORD_SIZE || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) {
    return bad('signature');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Search backwards for the end record. A real one is followed by exactly its
  // comment, so a stray "PK\5\6" inside a comment is skipped.
  let end = -1;
  const lowest = Math.max(0, bytes.length - MAX_END_SEARCH);
  for (let position = bytes.length - END_RECORD_SIZE; position >= lowest; position--) {
    if (view.getUint32(position, true) !== END_SIGNATURE) continue;
    if (position + END_RECORD_SIZE + view.getUint16(position + 20, true) === bytes.length) {
      end = position;
      break;
    }
  }
  if (end === -1) return bad('end-record');

  const diskNumber = view.getUint16(end + 4, true);
  const centralDirectoryDisk = view.getUint16(end + 6, true);
  const entriesOnDisk = view.getUint16(end + 8, true);
  const entryCount = view.getUint16(end + 10, true);
  const centralDirectorySize = view.getUint32(end + 12, true);
  const centralDirectoryOffset = view.getUint32(end + 16, true);

  const hasLocator =
    end >= ZIP64_LOCATOR_SIZE && view.getUint32(end - ZIP64_LOCATOR_SIZE, true) === ZIP64_LOCATOR_SIGNATURE;
  if (
    hasLocator ||
    entriesOnDisk === 0xffff ||
    entryCount === 0xffff ||
    centralDirectorySize === 0xffffffff ||
    centralDirectoryOffset === 0xffffffff
  ) {
    return bad('zip64');
  }
  if (diskNumber !== 0 || centralDirectoryDisk !== 0 || entriesOnDisk !== entryCount) return bad('multi-disk');
  if (entryCount === 0) return bad('central-directory');
  if (entryCount > MAX_ZIP_ENTRIES) return bad('too-many-entries');
  // The central directory lies inside the file, before the end record.
  if (centralDirectoryOffset + centralDirectorySize > end) return bad('central-directory');

  const directoryEnd = centralDirectoryOffset + centralDirectorySize;
  const names = new Set<string>();
  let position = centralDirectoryOffset;
  for (let entry = 0; entry < entryCount; entry++) {
    if (position + CENTRAL_HEADER_SIZE > directoryEnd) return bad('entry');
    if (view.getUint32(position, true) !== CENTRAL_HEADER_SIGNATURE) return bad('entry');
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const localHeaderOffset = view.getUint32(position + 42, true);
    const next = position + CENTRAL_HEADER_SIZE + nameLength + extraLength + commentLength;
    if (next > directoryEnd) return bad('entry');
    // The entry's local header must exist, before the central directory.
    if (
      localHeaderOffset + LOCAL_HEADER_SIZE > centralDirectoryOffset ||
      view.getUint32(localHeaderOffset, true) !== LOCAL_HEADER_SIGNATURE
    ) {
      return bad('entry');
    }
    // Names are compared as stored: latin1 maps each byte to one character, so
    // ASCII names compare exactly and any other byte sequence cannot collide.
    const nameStart = position + CENTRAL_HEADER_SIZE;
    names.add(Buffer.from(bytes.buffer, bytes.byteOffset + nameStart, nameLength).toString('latin1'));
    position = next;
  }
  return { ok: true, names };
}
