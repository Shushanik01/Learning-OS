import { crc32 } from 'node:zlib';

/**
 * Small, valid-by-construction files for tests: no binary fixtures in the
 * repository. `samplePdf`, `sampleDoc` and `sampleDocx` pass `checkFileContent`
 * and are meant for other specs too. The builders (`buildPdf`, `buildCfb`,
 * `buildZip`) exist so the validation tests can make broken variants.
 */

const encoder = new TextEncoder();

// --- PDF ------------------------------------------------------------------

/** A one-page PDF with a correct cross-reference table. `text` appears on the page. */
export function buildPdf(text = 'Learning OS test file'): Uint8Array {
  const stream = `BT /F1 18 Tf 72 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return encoder.encode(body);
}

export const samplePdf = (): Uint8Array => buildPdf();

// --- ZIP (stored entries only) -------------------------------------------

export interface ZipEntry {
  name: string;
  data?: Uint8Array | string;
  /** Set general-purpose flag bit 3: sizes and CRC follow the data in a data descriptor. */
  dataDescriptor?: boolean;
  /** Extra field bytes in the local and central headers. */
  extra?: Uint8Array;
}

export interface ZipOptions {
  /** Bytes of the archive comment after the end record. */
  comment?: string;
  /** Raw end-record patches, applied after building (offset is relative to the end record). */
  patchEnd?: { offset: number; value: number; size: 2 | 4 }[];
  /** Append a ZIP64 end-of-central-directory locator before the end record. */
  zip64Locator?: boolean;
}

const u16 = (value: number) => [value & 0xff, (value >>> 8) & 0xff];
const u32 = (value: number) => [value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff];

/** A ZIP archive with stored (uncompressed) entries, CRC-32 from zlib. */
export function buildZip(entries: ZipEntry[], options: ZipOptions = {}): Uint8Array {
  const chunks: number[][] = [];
  const central: number[][] = [];
  let offset = 0;
  const push = (bytes: number[] | Uint8Array) => {
    const array = Array.from(bytes);
    chunks.push(array);
    offset += array.length;
  };

  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const data = typeof entry.data === 'string' ? encoder.encode(entry.data) : (entry.data ?? new Uint8Array());
    const extra = entry.extra ?? new Uint8Array();
    const checksum = crc32(data);
    const localOffset = offset;
    // Bit 11 (UTF-8 names), plus bit 3 when sizes follow the data.
    const flags = 0x0800 | (entry.dataDescriptor ? 0x0008 : 0);
    const localSizes = entry.dataDescriptor ? [0, 0, 0] : [checksum, data.length, data.length];
    push([...u32(0x04034b50), ...u16(20), ...u16(flags), ...u16(0), ...u16(0), ...u16(0x21)]);
    push([...u32(localSizes[0]!), ...u32(localSizes[1]!), ...u32(localSizes[2]!), ...u16(name.length), ...u16(extra.length)]);
    push(name);
    push(extra);
    push(data);
    if (entry.dataDescriptor) {
      push([...u32(0x08074b50), ...u32(checksum), ...u32(data.length), ...u32(data.length)]);
    }
    central.push([
      ...u32(0x02014b50), ...u16(20), ...u16(20), ...u16(flags), ...u16(0), ...u16(0), ...u16(0x21),
      ...u32(checksum), ...u32(data.length), ...u32(data.length), ...u16(name.length),
      ...u16(extra.length), ...u16(0), ...u16(0), ...u16(0), ...u32(0), ...u32(localOffset), ...name, ...extra,
    ]);
  }

  const directoryOffset = offset;
  for (const record of central) push(record);
  const directorySize = offset - directoryOffset;
  if (options.zip64Locator) {
    push([...u32(0x07064b50), ...u32(0), ...u32(0), ...u32(0), ...u32(1)]);
  }
  const comment = encoder.encode(options.comment ?? '');
  const endStart = offset;
  push([
    ...u32(0x06054b50), ...u16(0), ...u16(0), ...u16(entries.length), ...u16(entries.length),
    ...u32(directorySize), ...u32(directoryOffset), ...u16(comment.length),
  ]);
  push(comment);

  const bytes = Uint8Array.from(chunks.flat());
  const view = new DataView(bytes.buffer);
  for (const patch of options.patchEnd ?? []) {
    if (patch.size === 2) view.setUint16(endStart + patch.offset, patch.value, true);
    else view.setUint32(endStart + patch.offset, patch.value, true);
  }
  return bytes;
}

const CONTENT_TYPES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
  '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
  '<Default Extension="xml" ContentType="application/xml"/>' +
  '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
  '</Types>';

const RELATIONSHIPS =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
  '</Relationships>';

const DOCUMENT =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Learning OS test file</w:t></w:r></w:p></w:body></w:document>';

/** The entries of a minimal Word document; tests drop or add some to break it. */
export const docxEntries = (): ZipEntry[] => [
  { name: '[Content_Types].xml', data: CONTENT_TYPES },
  { name: '_rels/.rels', data: RELATIONSHIPS },
  { name: 'word/document.xml', data: DOCUMENT },
];

export const sampleDocx = (): Uint8Array => buildZip(docxEntries());

// --- OLE2 Compound File ----------------------------------------------------

export interface CfbEntry {
  name: string;
  /** 1 storage, 2 stream, 5 root. Default 2. */
  type?: number;
  /** Index (in `entries`) of the storage this entry sits in. Default: the root storage. */
  parent?: number;
  /** Set to false to leave the entry in the directory without linking it into any tree. */
  linked?: boolean;
}

export interface CfbOptions {
  /** Default 3. */
  majorVersion?: 3 | 4;
  /** Sector size as a power of two: 9 (512 bytes) or 12 (4096). Default: 9 for version 3, 12 for version 4. */
  sectorShift?: 9 | 12;
  /**
   * Directory entries after the root entry, in the root storage unless `parent`
   * says otherwise. Default: one stream "WordDocument".
   */
  entries?: CfbEntry[];
  /** First two bytes of every "WordDocument" stream (the FIB). Default 0xA5EC. */
  fibMagic?: number;
  /** Size written into the directory entry of "WordDocument" streams. Default 4096 (the real data size). */
  wordDocumentSize?: number;
  /**
   * Unused sectors placed before the directory. About 13 952 of them push the
   * directory's FAT entry into the 110th FAT sector, which is only reachable
   * through the DIFAT chain.
   */
  paddingSectors?: number;
  /** Make the directory chain point at itself. */
  cyclicDirectory?: boolean;
}

const ENDOFCHAIN = 0xfffffffe;
const FREESECT = 0xffffffff;
const FATSECT = 0xfffffffd;
const DIFSECT = 0xfffffffc;
const WORD_STREAM_BYTES = 4096;

function writeDirectoryEntry(view: DataView, offset: number, name: string, type: number): void {
  for (let i = 0; i < name.length; i++) view.setUint16(offset + i * 2, name.charCodeAt(i), true);
  view.setUint16(offset + 64, (name.length + 1) * 2, true);
  view.setUint8(offset + 66, type);
  view.setUint8(offset + 67, 1); // black
  view.setUint32(offset + 68, FREESECT, true); // left sibling
  view.setUint32(offset + 72, FREESECT, true); // right sibling
  view.setUint32(offset + 76, FREESECT, true); // child
  view.setUint32(offset + 116, ENDOFCHAIN, true); // first sector of the stream (no data)
}

/**
 * A compound file with a FAT, optional DIFAT sectors, a directory tree and
 * real data for "WordDocument" streams (4096 bytes starting with the FIB
 * signature). Other streams are empty. Siblings are linked as a chain through
 * the right-sibling field, which is a valid (if unbalanced) tree.
 */
export function buildCfb(options: CfbOptions = {}): Uint8Array {
  const majorVersion = options.majorVersion ?? 3;
  const sectorShift = options.sectorShift ?? (majorVersion === 3 ? 9 : 12);
  const sectorSize = 1 << sectorShift;
  const idsPerSector = sectorSize / 4;
  const listed = options.entries ?? [{ name: 'WordDocument' }];
  const entries: CfbEntry[] = [{ name: 'Root Entry', type: 5 }, ...listed];
  const directorySectors = Math.ceil(entries.length / (sectorSize / 128));
  const padding = options.paddingSectors ?? 0;

  // Streams named WordDocument get real data sectors.
  const dataSectorsPerStream = Math.ceil(WORD_STREAM_BYTES / sectorSize);
  const wordStreams = entries.map((entry, index) => ({ entry, index })).filter(({ entry }) => (entry.type ?? 2) === 2 && entry.name === 'WordDocument');
  const dataSectors = wordStreams.length * dataSectorsPerStream;

  // Find the number of FAT and DIFAT sectors that can describe all sectors.
  let fatCount = 1;
  let difatCount = 0;
  for (;;) {
    difatCount = fatCount > 109 ? Math.ceil((fatCount - 109) / (idsPerSector - 1)) : 0;
    if (fatCount * idsPerSector >= fatCount + difatCount + padding + directorySectors + dataSectors) break;
    fatCount++;
  }
  const total = fatCount + difatCount + padding + directorySectors + dataSectors;
  const firstDirectory = fatCount + difatCount + padding;
  const firstData = firstDirectory + directorySectors;

  const bytes = new Uint8Array((total + 1) * sectorSize);
  const view = new DataView(bytes.buffer);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 0);
  view.setUint16(0x18, 0x003e, true); // minor version
  view.setUint16(0x1a, majorVersion, true);
  view.setUint16(0x1c, 0xfffe, true);
  view.setUint16(0x1e, sectorShift, true);
  view.setUint16(0x20, 6, true);
  view.setUint32(0x28, majorVersion === 4 ? directorySectors : 0, true);
  view.setUint32(0x2c, fatCount, true);
  view.setUint32(0x30, firstDirectory, true);
  view.setUint32(0x38, 0x1000, true); // mini stream cutoff
  view.setUint32(0x3c, ENDOFCHAIN, true); // no mini FAT
  view.setUint32(0x40, 0, true);
  view.setUint32(0x44, difatCount > 0 ? fatCount : ENDOFCHAIN, true);
  view.setUint32(0x48, difatCount, true);
  for (let i = 0; i < 109; i++) view.setUint32(0x4c + i * 4, i < fatCount ? i : FREESECT, true);

  const sectorStart = (sector: number) => (sector + 1) * sectorSize;
  // FAT entries. Sectors beyond `total` stay FREESECT.
  const fatEntry = (sector: number, value: number) => {
    const fatSector = Math.floor(sector / idsPerSector);
    view.setUint32(sectorStart(fatSector) + (sector % idsPerSector) * 4, value, true);
  };
  for (let fatSector = 0; fatSector < fatCount; fatSector++) {
    for (let i = 0; i < idsPerSector; i++) view.setUint32(sectorStart(fatSector) + i * 4, FREESECT, true);
  }
  for (let i = 0; i < fatCount; i++) fatEntry(i, FATSECT);
  for (let i = 0; i < difatCount; i++) fatEntry(fatCount + i, DIFSECT);
  for (let i = 0; i < padding; i++) fatEntry(fatCount + difatCount + i, ENDOFCHAIN);
  for (let i = 0; i < directorySectors; i++) {
    const sector = firstDirectory + i;
    fatEntry(sector, options.cyclicDirectory ? sector : i === directorySectors - 1 ? ENDOFCHAIN : sector + 1);
  }
  for (let i = 0; i < dataSectors; i++) {
    const last = i % dataSectorsPerStream === dataSectorsPerStream - 1;
    fatEntry(firstData + i, last ? ENDOFCHAIN : firstData + i + 1);
  }

  // DIFAT sectors: FAT sectors 109 and up, last entry links to the next DIFAT sector.
  for (let d = 0; d < difatCount; d++) {
    const start = sectorStart(fatCount + d);
    for (let i = 0; i < idsPerSector - 1; i++) {
      const fatSector = 109 + d * (idsPerSector - 1) + i;
      view.setUint32(start + i * 4, fatSector < fatCount ? fatSector : FREESECT, true);
    }
    view.setUint32(start + (idsPerSector - 1) * 4, d === difatCount - 1 ? ENDOFCHAIN : fatCount + d + 1, true);
  }

  // Directory sectors: entry id = position in `entries` (the root is 0).
  const entryOffset = (id: number) => sectorStart(firstDirectory) + id * 128;
  entries.forEach((entry, id) => writeDirectoryEntry(view, entryOffset(id), entry.name, entry.type ?? 2));
  // Link the entries of each storage as a chain: child -> sibling -> sibling (right pointers).
  const lastSibling = new Map<number, number>();
  listed.forEach((entry, listIndex) => {
    if (entry.linked === false) return;
    const id = listIndex + 1;
    const parentId = entry.parent === undefined ? 0 : entry.parent + 1;
    const previous = lastSibling.get(parentId);
    if (previous === undefined) view.setUint32(entryOffset(parentId) + 76, id, true);
    else view.setUint32(entryOffset(previous) + 72, id, true);
    lastSibling.set(parentId, id);
  });

  // Data of the Word streams.
  wordStreams.forEach(({ index }, streamNumber) => {
    const firstSector = firstData + streamNumber * dataSectorsPerStream;
    view.setUint32(entryOffset(index) + 116, firstSector, true);
    view.setUint32(entryOffset(index) + 120, options.wordDocumentSize ?? WORD_STREAM_BYTES, true);
    view.setUint16(sectorStart(firstSector), options.fibMagic ?? 0xa5ec, true);
  });
  return bytes;
}

export const sampleDoc = (): Uint8Array => buildCfb();
