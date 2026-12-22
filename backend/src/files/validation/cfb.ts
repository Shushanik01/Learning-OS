/**
 * Reader for the part of an OLE2 Compound File (MS-CFB) needed to find out
 * whether it holds a Word document: the header, the FAT (through the header
 * DIFAT entries and the DIFAT chain), the directory tree of the root storage,
 * and the first two bytes of the WordDocument stream (the FIB signature).
 *
 * The bytes are untrusted. Every offset is bounds-checked, nothing is
 * allocated from a size field in the file, and every walk is bounded: chains
 * by one step per sector of the file, the directory tree by a visited set.
 */

const SIGNATURE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const HEADER_DIFAT_ENTRIES = 109;
const DIRECTORY_ENTRY_SIZE = 128;
const ENDOFCHAIN = 0xfffffffe;
const STORAGE_OBJECT = 1;
const STREAM_OBJECT = 2;
const ROOT_OBJECT = 5;
const NOSTREAM = 0xffffffff;
/** A Word stream is always at least 4096 bytes, so it lives in the regular FAT (not the mini stream). */
const MIN_WORD_STREAM_SIZE = 4096;
/** FIB signature (wIdent) of Word 97 and later (0xA5EC) and Word 6/95 (0xA5DC). */
const FIB_SIGNATURES: ReadonlySet<number> = new Set([0xa5ec, 0xa5dc]);
/** Root-level entries (upper case: CFB names compare case-insensitively) that hold VBA macros. */
const MACRO_ENTRIES: ReadonlySet<string> = new Set(['MACROS', '_VBA_PROJECT_CUR']);

/** Why the file was refused (for tests and logs; users get a generic sentence). */
export type CfbProblem =
  | 'too-short'
  | 'signature'
  | 'header'
  | 'sectors'
  | 'fat'
  | 'difat'
  | 'directory'
  | 'no-word-document'
  | 'macros';

export type CfbResult = { ok: true } | { ok: false; problem: CfbProblem };

const bad = (problem: CfbProblem): CfbResult => ({ ok: false, problem });

/** Is there an OLE2 file with a "WordDocument" stream in these bytes? Never throws on bad input. */
export function checkWordCompoundFile(bytes: Uint8Array): CfbResult {
  if (bytes.length < 512) return bad('too-short');
  for (let i = 0; i < SIGNATURE.length; i++) {
    if (bytes[i] !== SIGNATURE[i]) return bad('signature');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  const majorVersion = view.getUint16(0x1a, true);
  const byteOrder = view.getUint16(0x1c, true);
  const sectorShift = view.getUint16(0x1e, true);
  const miniSectorShift = view.getUint16(0x20, true);
  if (byteOrder !== 0xfffe || miniSectorShift !== 6) return bad('header');
  // Version 3 files normally use 512-byte sectors and version 4 files 4096-byte ones,
  // but writers exist that mix them, so either size is accepted with either version.
  if ((majorVersion !== 3 && majorVersion !== 4) || (sectorShift !== 9 && sectorShift !== 12)) {
    return bad('header');
  }

  const sectorSize = 1 << sectorShift;
  // The header occupies the first sector, whatever its size.
  if (bytes.length < sectorSize) return bad('too-short');
  const sectorCount = Math.floor(bytes.length / sectorSize) - 1;
  if (sectorCount < 1) return bad('sectors');
  const idsPerSector = sectorSize / 4;

  /** Offset of the sector's first byte, or -1 when the sector is not entirely inside the file. */
  const sectorOffset = (sector: number): number => {
    if (!Number.isInteger(sector) || sector < 0 || sector >= sectorCount) return -1;
    return (sector + 1) * sectorSize;
  };

  const fatSectorCount = view.getUint32(0x2c, true);
  const firstDirectorySector = view.getUint32(0x30, true);
  const firstDifatSector = view.getUint32(0x44, true);
  const difatSectorCount = view.getUint32(0x48, true);

  // Every FAT sector and every DIFAT sector is a sector of this file.
  if (fatSectorCount < 1 || fatSectorCount > sectorCount) return bad('fat');
  if (difatSectorCount > sectorCount) return bad('difat');

  // 1. The list of FAT sectors: header entries first, then the DIFAT chain.
  const fatSectors: number[] = [];
  const seenFatSectors = new Set<number>();
  /** Adds a FAT sector id; false when it is not a sector of the file or was listed before. */
  const addFatSector = (sector: number): boolean => {
    if (sectorOffset(sector) === -1 || seenFatSectors.has(sector)) return false;
    seenFatSectors.add(sector);
    fatSectors.push(sector);
    return true;
  };
  for (let i = 0; i < HEADER_DIFAT_ENTRIES && fatSectors.length < fatSectorCount; i++) {
    const sector = view.getUint32(0x4c + i * 4, true);
    if (!addFatSector(sector)) return bad('fat');
  }
  if (fatSectors.length < fatSectorCount) {
    let difatSector = firstDifatSector;
    const seenDifatSectors = new Set<number>();
    for (let visited = 0; visited < difatSectorCount && fatSectors.length < fatSectorCount; visited++) {
      const offset = sectorOffset(difatSector);
      if (offset === -1 || seenDifatSectors.has(difatSector)) return bad('difat');
      seenDifatSectors.add(difatSector);
      // The last entry of a DIFAT sector points to the next DIFAT sector.
      for (let i = 0; i < idsPerSector - 1 && fatSectors.length < fatSectorCount; i++) {
        const sector = view.getUint32(offset + i * 4, true);
        if (!addFatSector(sector)) return bad('fat');
      }
      difatSector = view.getUint32(offset + (idsPerSector - 1) * 4, true);
    }
    if (fatSectors.length < fatSectorCount) return bad('difat');
  }

  /** The FAT entry of a sector (the next sector of its chain), or null when the FAT has no such entry. */
  const nextSector = (sector: number): number | null => {
    const fatSector = fatSectors[Math.floor(sector / idsPerSector)];
    if (fatSector === undefined) return null;
    return view.getUint32(sectorOffset(fatSector) + (sector % idsPerSector) * 4, true);
  };

  // 2. The directory: a chain of sectors, at most one visit per sector of the file.
  const directoryOffsets: number[] = [];
  let sector = firstDirectorySector;
  for (let visited = 0; sector !== ENDOFCHAIN; visited++) {
    if (visited >= sectorCount) return bad('directory'); // cycle, or longer than the file
    const offset = sectorOffset(sector);
    if (offset === -1) return bad('directory');
    directoryOffsets.push(offset);
    const next = nextSector(sector);
    if (next === null) return bad('directory');
    sector = next;
  }
  const entriesPerSector = sectorSize / DIRECTORY_ENTRY_SIZE;
  const entryCount = directoryOffsets.length * entriesPerSector;
  /** Offset of directory entry `id`, or -1 when there is no such entry. */
  const entryOffset = (id: number): number => {
    if (id >= entryCount) return -1;
    return directoryOffsets[Math.floor(id / entriesPerSector)]! + (id % entriesPerSector) * DIRECTORY_ENTRY_SIZE;
  };

  const root = entryOffset(0);
  if (root === -1 || bytes[root + 66] !== ROOT_OBJECT) return bad('directory');

  // 3. The entries directly inside the root storage: the tree reached from the
  // root's child through left and right siblings only. Entries below another
  // storage (`child`) or not linked at all do not count.
  const visited = new Set<number>();
  const pending: number[] = [view.getUint32(root + 76, true)];
  let wordDocument = -1;
  let hasMacros = false;
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (id === NOSTREAM) continue;
    if (visited.has(id)) return bad('directory'); // a loop, or a node linked twice
    visited.add(id);
    const offset = entryOffset(id);
    if (offset === -1) return bad('directory');
    const name = entryName(view, offset);
    const type = bytes[offset + 66];
    if (name !== null) {
      if (type === STREAM_OBJECT && name === WORD_DOCUMENT) wordDocument = offset;
      if ((type === STORAGE_OBJECT || type === STREAM_OBJECT) && MACRO_ENTRIES.has(name.toUpperCase())) {
        hasMacros = true;
      }
    }
    pending.push(view.getUint32(offset + 68, true), view.getUint32(offset + 72, true));
  }
  if (wordDocument === -1) return bad('no-word-document');

  // 4. The WordDocument stream starts with the FIB; its first field says it is Word.
  const streamSize = view.getUint32(wordDocument + 120, true);
  const streamSizeHigh = view.getUint32(wordDocument + 124, true);
  if (streamSizeHigh !== 0 || streamSize < MIN_WORD_STREAM_SIZE) return bad('no-word-document');
  const streamStart = sectorOffset(view.getUint32(wordDocument + 116, true));
  if (streamStart === -1) return bad('no-word-document');
  if (!FIB_SIGNATURES.has(view.getUint16(streamStart, true))) return bad('no-word-document');

  return hasMacros ? bad('macros') : { ok: true };
}

const WORD_DOCUMENT = 'WordDocument';

/** The entry's name (UTF-16LE, the length field counts the terminating null), or null when the field is invalid. */
function entryName(view: DataView, offset: number): string | null {
  const nameLength = view.getUint16(offset + 64, true);
  if (nameLength < 2 || nameLength > 64 || nameLength % 2 !== 0) return null;
  let name = '';
  for (let i = 0; i < nameLength / 2 - 1; i++) name += String.fromCharCode(view.getUint16(offset + i * 2, true));
  return name;
}
