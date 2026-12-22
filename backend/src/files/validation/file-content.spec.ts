import { randomBytes } from 'node:crypto';
import {
  buildCfb,
  buildPdf,
  buildZip,
  docxEntries,
  sampleDoc,
  sampleDocx,
  samplePdf,
} from '../../../test/support/file-fixtures.js';
import type { FileKind } from '../file-types.js';
import { checkFileContent } from './file-content.js';

const expectOk = (kind: FileKind, bytes: Uint8Array) => {
  const result = checkFileContent(kind, bytes);
  if (!result.ok) throw new Error(`expected ok, got: ${result.reason}`);
};

const expectRefused = (kind: FileKind, bytes: Uint8Array, reason?: RegExp) => {
  const result = checkFileContent(kind, bytes);
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.reason).toMatch(/^[A-Z].*\.$/);
    if (reason) expect(result.reason).toMatch(reason);
  }
};

const ascii = (text: string) => new TextEncoder().encode(text);
const concat = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((part) => [...part]));
const viewOf = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

describe('checkFileContent: pdf', () => {
  it('accepts a valid PDF', () => {
    expectOk('pdf', samplePdf());
    expectOk('pdf', buildPdf('Another page'));
  });

  it('refuses a truncated PDF (end marker missing)', () => {
    const pdf = samplePdf();
    expectRefused('pdf', pdf.subarray(0, pdf.length - 40), /incomplete/);
  });

  it('refuses bytes with the wrong header', () => {
    expectRefused('pdf', ascii('%PXF-1.4\n%%EOF'), /not a valid PDF/);
    expectRefused('pdf', ascii('%PDF-x.4\n%%EOF'), /not a valid PDF/);
    expectRefused('pdf', ascii('%PDF-'), /not a valid PDF/);
    expectRefused('pdf', new Uint8Array(), /not a valid PDF/);
  });

  it('accepts the header up to byte 1024 and refuses it beyond', () => {
    const pad = (n: number) => ascii(' '.repeat(n));
    const tail = ascii('\n%%EOF');
    // "%PDF-1" ends exactly at byte 1024.
    expectOk('pdf', concat(pad(1018), ascii('%PDF-1'), tail));
    // The digit falls outside the first 1024 bytes.
    expectRefused('pdf', concat(pad(1019), ascii('%PDF-1'), tail));
    expectRefused('pdf', concat(pad(1100), ascii('%PDF-1.4'), tail));
  });

  it('requires %%EOF within the last 1024 bytes', () => {
    const head = ascii('%PDF-1.4\n');
    expectOk('pdf', concat(head, ascii('%%EOF'), ascii(' '.repeat(1019))));
    expectRefused('pdf', concat(head, ascii('%%EOF'), ascii(' '.repeat(1020))));
    expectRefused('pdf', concat(head, ascii('1 0 obj <<>> endobj\n')));
  });

  it('refuses other formats', () => {
    expectRefused('pdf', sampleDoc());
    expectRefused('pdf', sampleDocx());
  });
});

describe('checkFileContent: doc', () => {
  it('accepts a compound file with a WordDocument stream', () => {
    expectOk('doc', sampleDoc());
    expectOk('doc', buildCfb({ majorVersion: 4 }));
    expectOk(
      'doc',
      buildCfb({ entries: [{ name: 'SummaryInformation' }, { name: '1Table' }, { name: 'WordDocument' }, { name: 'Data' }] }),
    );
  });

  it('finds the stream when the directory has several sectors', () => {
    const entries = Array.from({ length: 12 }, (_, i) => ({ name: `Stream${i}` }));
    expectOk('doc', buildCfb({ entries: [...entries, { name: 'WordDocument' }] }));
    expectOk('doc', buildCfb({ majorVersion: 4, entries: [...Array.from({ length: 40 }, (_, i) => ({ name: `S${i}` })), { name: 'WordDocument' }] }));
  });

  it('refuses a compound file without WordDocument (e.g. an Excel workbook)', () => {
    expectRefused('doc', buildCfb({ entries: [{ name: 'Workbook' }] }), /not a valid Word document \(\.doc\)/);
    expectRefused('doc', buildCfb({ entries: [{ name: 'EncryptedPackage' }, { name: 'EncryptionInfo' }] }));
  });

  it('requires WordDocument to be a stream and the name to match exactly', () => {
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocument', type: 1 }] }));
    expectRefused('doc', buildCfb({ entries: [{ name: 'worddocument' }] }));
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocument2' }] }));
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocumen' }] }));
  });

  it('refuses a name whose length field cuts off or extends the text', () => {
    const doc = buildCfb();
    const entry = 512 * 2 + 128; // sector 1 is the directory; entry 1 follows the root entry
    const view = viewOf(doc);
    expect(view.getUint16(entry + 64, true)).toBe(26);
    view.setUint16(entry + 64, 24, true);
    expectRefused('doc', doc);
    view.setUint16(entry + 64, 28, true);
    expectRefused('doc', doc);
  });

  it('refuses a wrong signature, a too short file and the wrong kind', () => {
    const doc = sampleDoc();
    doc[0] = 0;
    expectRefused('doc', doc);
    expectRefused('doc', sampleDoc().subarray(0, 511));
    expectRefused('doc', new Uint8Array());
    expectRefused('doc', samplePdf());
    expectRefused('doc', sampleDocx());
  });

  it('refuses a bad byte order', () => {
    const doc = sampleDoc();
    viewOf(doc).setUint16(0x1c, 0xfeff, true);
    expectRefused('doc', doc);
  });

  it('refuses a bad sector shift, version or mini sector shift', () => {
    const shift = sampleDoc();
    viewOf(shift).setUint16(0x1e, 10, true);
    expectRefused('doc', shift);

    const inconsistent = sampleDoc(); // the header says 4096-byte sectors but the file has 512-byte ones
    viewOf(inconsistent).setUint16(0x1e, 12, true);
    expectRefused('doc', inconsistent);

    const version = sampleDoc();
    viewOf(version).setUint16(0x1a, 5, true);
    expectRefused('doc', version);

    const mini = sampleDoc();
    viewOf(mini).setUint16(0x20, 7, true);
    expectRefused('doc', mini);
  });

  it('refuses a cyclic directory chain', () => {
    expectRefused('doc', buildCfb({ cyclicDirectory: true, entries: [{ name: 'Workbook' }] }));
    // Even with the stream in the file, the cycle is only reached when the stream is not in the first sector.
    const many = Array.from({ length: 12 }, (_, i) => ({ name: `Stream${i}` }));
    expectRefused('doc', buildCfb({ cyclicDirectory: true, entries: [...many, { name: 'WordDocument' }] }));
  });

  it('refuses a FAT chain that points at a sector outside the file or at a free sector', () => {
    const many = [...Array.from({ length: 12 }, (_, i) => ({ name: `Stream${i}` })), { name: 'WordDocument' }];
    expectOk('doc', buildCfb({ entries: many }));
    const outside = buildCfb({ entries: many });
    // The FAT is sector 0 (offset 512); the directory chain starts at sector 1.
    viewOf(outside).setUint32(512 + 1 * 4, 9999, true);
    expectRefused('doc', outside);

    const free = buildCfb({ entries: many });
    viewOf(free).setUint32(512 + 1 * 4, 0xffffffff, true);
    expectRefused('doc', free);
  });

  it('refuses a first directory sector or FAT sector outside the file', () => {
    const directory = sampleDoc();
    viewOf(directory).setUint32(0x30, 500, true);
    expectRefused('doc', directory);

    const fat = sampleDoc();
    viewOf(fat).setUint32(0x4c, 500, true);
    expectRefused('doc', fat);

    const count = sampleDoc();
    viewOf(count).setUint32(0x2c, 0xffffffff, true);
    expectRefused('doc', count);
  });

  it('refuses a truncated file whose directory sector is cut off', () => {
    const doc = sampleDoc();
    expectRefused('doc', doc.subarray(0, 512 * 3 - 1));
  });

  it('reads the FAT through the DIFAT chain when it has more than 109 FAT sectors', () => {
    // 13 952 padding sectors put the directory behind the FAT sectors the header can list.
    const doc = buildCfb({ paddingSectors: 13_952 });
    const view = viewOf(doc);
    expect(view.getUint32(0x2c, true)).toBeGreaterThan(109);
    expect(view.getUint32(0x48, true)).toBeGreaterThan(0);
    expect(view.getUint32(0x30, true)).toBeGreaterThanOrEqual(109 * 128);
    expectOk('doc', doc);
  });

  it('refuses when the DIFAT chain is missing, broken or loops', () => {
    const noDifat = buildCfb({ paddingSectors: 13_952 });
    viewOf(noDifat).setUint32(0x48, 0, true);
    expectRefused('doc', noDifat);

    const outside = buildCfb({ paddingSectors: 13_952 });
    viewOf(outside).setUint32(0x44, 0xfffffffe, true);
    expectRefused('doc', outside);

    // Two DIFAT sectors are needed here. The first points at itself instead of the second,
    // so the FAT sectors behind it can never be found.
    const loop = buildCfb({ paddingSectors: 30_300 });
    const loopView = viewOf(loop);
    expect(loopView.getUint32(0x48, true)).toBe(2);
    expectOk('doc', buildCfb({ paddingSectors: 30_300 }));
    const difatSector = loopView.getUint32(0x44, true);
    loopView.setUint32((difatSector + 1) * 512 + 127 * 4, difatSector, true);
    expectRefused('doc', loop);

    // The header promises fewer DIFAT sectors than the FAT needs.
    const short = buildCfb({ paddingSectors: 30_300 });
    viewOf(short).setUint32(0x48, 1, true);
    expectRefused('doc', short);
  });

  it('accepts either sector size with either major version', () => {
    expectOk('doc', buildCfb({ majorVersion: 3, sectorShift: 12 }));
    expectOk('doc', buildCfb({ majorVersion: 4, sectorShift: 9 }));
  });

  it('finds WordDocument only directly in the root storage', () => {
    // Nested in another storage (an embedded object): does not count.
    const nested = buildCfb({
      entries: [{ name: 'ObjectPool', type: 1 }, { name: 'WordDocument', parent: 0 }],
    });
    expectRefused('doc', nested, /not a valid Word document \(\.doc\)/);
    // In the directory but not linked into the tree: does not count.
    expectRefused('doc', buildCfb({ entries: [{ name: 'Other' }, { name: 'WordDocument', linked: false }] }));
    // The root-level one counts even when an embedded one exists too.
    expectOk(
      'doc',
      buildCfb({
        entries: [{ name: 'ObjectPool', type: 1 }, { name: 'WordDocument', parent: 0 }, { name: 'WordDocument' }],
      }),
    );
  });

  it('refuses a directory tree that loops or links a node twice', () => {
    const doc = buildCfb({ entries: [{ name: 'A' }, { name: 'B' }, { name: 'WordDocument' }] });
    // Entry ids: 1 = A, 2 = B, 3 = WordDocument. B's right sibling points back at A.
    viewOf(doc).setUint32(1024 + 2 * 128 + 72, 1, true);
    expectRefused('doc', doc);
    const self = buildCfb();
    viewOf(self).setUint32(1024 + 1 * 128 + 68, 1, true); // left sibling is itself
    expectRefused('doc', self);
    const outside = buildCfb();
    viewOf(outside).setUint32(1024 + 1 * 128 + 68, 50_000, true); // left sibling does not exist
    expectRefused('doc', outside);
  });

  it('refuses a root that is not a root storage', () => {
    const doc = buildCfb();
    doc[1024 + 66] = 1;
    expectRefused('doc', doc);
  });

  it('requires the Word FIB signature at the start of the stream', () => {
    expectOk('doc', buildCfb({ fibMagic: 0xa5dc }));
    expectRefused('doc', buildCfb({ fibMagic: 0x0000 }));
    expectRefused('doc', buildCfb({ fibMagic: 0xa5ed }));
    // An Excel-style stream that happens to be named WordDocument is not Word either.
    expectRefused('doc', buildCfb({ fibMagic: 0x0809 }));
  });

  it('refuses a WordDocument stream smaller than 4096 bytes or of a size that cannot be read', () => {
    expectRefused('doc', buildCfb({ wordDocumentSize: 4095 }));
    expectRefused('doc', buildCfb({ wordDocumentSize: 0 }));
    expectOk('doc', buildCfb({ wordDocumentSize: 100_000 }));
    const high = buildCfb();
    viewOf(high).setUint32(1024 + 128 + 124, 1, true); // size above 4 GB
    expectRefused('doc', high);
    const start = buildCfb();
    viewOf(start).setUint32(1024 + 128 + 116, 9999, true); // start sector outside the file
    expectRefused('doc', start);
  });

  it('refuses documents with macros', () => {
    const reason = /macros/;
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocument' }, { name: 'Macros', type: 1 }] }), reason);
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocument' }, { name: 'MACROS', type: 1 }] }), reason);
    expectRefused('doc', buildCfb({ entries: [{ name: 'WordDocument' }, { name: '_VBA_PROJECT_CUR', type: 1 }] }), reason);
    expectRefused('doc', buildCfb({ entries: [{ name: '_vba_project_cur', type: 1 }, { name: 'WordDocument' }] }), reason);
    // A "Macros" that is not part of the root storage is not looked at.
    expectOk('doc', buildCfb({ entries: [{ name: 'ObjectPool', type: 1 }, { name: 'Macros', type: 1, parent: 0 }, { name: 'WordDocument' }] }));
  });

});

describe('checkFileContent: docx', () => {
  it('accepts a minimal Word document', () => {
    expectOk('docx', sampleDocx());
  });

  it('accepts an end record with a comment', () => {
    expectOk('docx', buildZip(docxEntries(), { comment: 'made by a test' }));
    // A comment that itself looks like an end record must not fool the search.
    expectOk('docx', buildZip(docxEntries(), { comment: 'PK\x05\x06 not the real end record' }));
    expectOk('docx', buildZip(docxEntries(), { comment: 'x'.repeat(65_535) }));
  });

  it('refuses a ZIP without the required entries', () => {
    const entries = docxEntries();
    expectRefused('docx', buildZip(entries.filter((e) => e.name !== 'word/document.xml')), /not a valid Word document \(\.docx\)/);
    expectRefused('docx', buildZip(entries.filter((e) => e.name !== '[Content_Types].xml')));
    expectRefused('docx', buildZip([{ name: 'xl/workbook.xml', data: 'x' }, ...entries.slice(0, 1)]));
    expectRefused('docx', buildZip([]));
  });

  it('compares entry names in lower case, with a backslash read as a slash', () => {
    const rename = (from: string, to: string) => docxEntries().map((e) => (e.name === from ? { ...e, name: to } : e));
    expectOk('docx', buildZip(rename('word/document.xml', 'Word/Document.xml')));
    expectOk('docx', buildZip(rename('word/document.xml', 'word\\document.xml')));
    expectOk('docx', buildZip(rename('[Content_Types].xml', '[CONTENT_TYPES].XML')));
    // Anything else is a different name.
    expectRefused('docx', buildZip([...docxEntries().slice(0, 2), { name: 'word/document.xml/', data: '' }]));
    expectRefused('docx', buildZip([...docxEntries().slice(0, 2), { name: 'word/documént.xml', data: '' }]));
    expectRefused('docx', buildZip([...docxEntries().slice(0, 2), { name: 'xword/document.xml', data: '' }]));
  });

  it('refuses documents with macros, whatever the case, folder or slash style', () => {
    for (const name of [
      'word/vbaProject.bin',
      'word/VBAProject.bin',
      'word/macros/vbaProject.bin',
      'vbaProject.bin',
      'word\\vbaProject.bin',
      'word/vbaData.xml',
      'word/VbaData.xml',
      'deep/er/folder/vbadata.xml',
    ]) {
      expectRefused('docx', buildZip([...docxEntries(), { name, data: 'x' }]), /macros/);
    }
    // Only the file name counts, not a part of it.
    expectOk('docx', buildZip([...docxEntries(), { name: 'word/media/notvbaProject.bin.png', data: 'x' }]));
    expectOk('docx', buildZip([...docxEntries(), { name: 'word/vbaProject.bin.txt', data: 'x' }]));
  });

  it('accepts entries with a data descriptor (flag bit 3) and extra fields', () => {
    const extra = Uint8Array.from([0x55, 0x54, 0x05, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00]); // "UT" timestamp field
    const entries = docxEntries().map((e, i) => ({
      ...e,
      dataDescriptor: i !== 1,
      extra: i !== 0 ? extra : undefined,
    }));
    expectOk('docx', buildZip(entries));
    expectOk('docx', buildZip(entries, { comment: 'with comment' }));
  });

  it('refuses ZIP64 markers', () => {
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 10, value: 0xffff, size: 2 }] }), /ZIP64/);
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 8, value: 0xffff, size: 2 }] }), /ZIP64/);
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 12, value: 0xffffffff, size: 4 }] }), /ZIP64/);
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 16, value: 0xffffffff, size: 4 }] }), /ZIP64/);
    expectRefused('docx', buildZip(docxEntries(), { zip64Locator: true }), /ZIP64/);
  });

  it('refuses a central directory offset or size outside the file', () => {
    const size = sampleDocx().length;
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 16, value: size, size: 4 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 16, value: 0xfffffff0, size: 4 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 12, value: 0xfffffff0, size: 4 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 12, value: size, size: 4 }] }));
  });

  it('refuses an offset that lands inside the file but not on a central directory entry', () => {
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 16, value: 10, size: 4 }] }));
  });

  it('refuses an entry whose name or extra fields run past the central directory', () => {
    const zip = sampleDocx();
    const directory = viewOf(zip).getUint32(zip.length - 22 + 16, true);
    viewOf(zip).setUint16(directory + 28, 0xffff, true);
    expectRefused('docx', zip);
  });

  it('refuses an entry whose local header offset is wrong', () => {
    const zip = sampleDocx();
    const directory = viewOf(zip).getUint32(zip.length - 22 + 16, true);
    viewOf(zip).setUint32(directory + 42, 0xfffffff0, true);
    expectRefused('docx', zip);
  });

  it('refuses more entries than allowed and entry counts that do not match', () => {
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 8, value: 20_000, size: 2 }, { offset: 10, value: 20_000, size: 2 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 8, value: 4, size: 2 }, { offset: 10, value: 4, size: 2 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 10, value: 2, size: 2 }] }));
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 4, value: 1, size: 2 }] }));
  });

  it('refuses a ZIP whose end record is missing or cut off', () => {
    const zip = sampleDocx();
    expectRefused('docx', zip.subarray(0, zip.length - 1));
    expectRefused('docx', zip.subarray(0, zip.length - 22));
    expectRefused('docx', zip.subarray(0, 30));
    expectRefused('docx', zip.subarray(0, 4));
    expectRefused('docx', new Uint8Array());
  });

  it('refuses a comment length that does not reach the end of the file', () => {
    expectRefused('docx', buildZip(docxEntries(), { patchEnd: [{ offset: 20, value: 5, size: 2 }] }));
  });

  it('refuses a file that does not start with a local file header', () => {
    const zip = sampleDocx();
    zip[0] = 0x4d;
    expectRefused('docx', zip);
  });

  it('handles a large number of entries within the limit', () => {
    const many = [...docxEntries(), ...Array.from({ length: 3000 }, (_, i) => ({ name: `word/media/image${i}.png`, data: 'x' }))];
    expectOk('docx', buildZip(many));
  });

  it('refuses other formats', () => {
    expectRefused('docx', samplePdf());
    expectRefused('docx', sampleDoc());
  });
});

describe('checkFileContent: general', () => {
  it('refuses an unknown kind without throwing', () => {
    expectRefused('exe' as unknown as FileKind, samplePdf());
  });
});

describe('checkFileContent: fuzz (never throws)', () => {
  /** A small deterministic generator, so a failure can be reproduced. */
  const seeded = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };

  const seeds: Record<FileKind, () => Uint8Array[]> = {
    pdf: () => [samplePdf()],
    doc: () => [sampleDoc(), buildCfb({ majorVersion: 4 }), buildCfb({ entries: Array.from({ length: 12 }, (_, i) => ({ name: i === 11 ? 'WordDocument' : `S${i}` })) })],
    docx: () => [sampleDocx(), buildZip(docxEntries(), { comment: 'comment' })],
  };

  for (const kind of ['pdf', 'doc', 'docx'] as const) {
    it(`${kind}: 2000 random and mutated buffers`, () => {
      const random = seeded(kind.length * 7919);
      const bases = seeds[kind]();
      for (let i = 0; i < 2000; i++) {
        let bytes: Uint8Array;
        const mode = i % 4;
        if (mode === 0) {
          bytes = randomBytes(Math.floor(random() * 2000));
        } else {
          const base = bases[Math.floor(random() * bases.length)]!;
          bytes = Uint8Array.from(base);
          if (mode === 1) {
            // Flip a few bytes anywhere.
            for (let n = 0; n < 1 + Math.floor(random() * 6); n++) {
              bytes[Math.floor(random() * bytes.length)] = Math.floor(random() * 256);
            }
          } else if (mode === 2) {
            // Write 0x00 / 0xFF / small numbers into the header and the end of the file, where the offsets live.
            for (let n = 0; n < 1 + Math.floor(random() * 6); n++) {
              const inEnd = random() < 0.5;
              const index = inEnd ? bytes.length - 1 - Math.floor(random() * Math.min(60, bytes.length)) : Math.floor(random() * Math.min(0x120, bytes.length));
              bytes[index] = [0x00, 0xff, 0x01, 0x7f, 0x80][Math.floor(random() * 5)]!;
            }
          } else {
            // Truncate, or truncate and append garbage.
            bytes = bytes.subarray(0, Math.floor(random() * bytes.length));
            if (random() < 0.5) bytes = concat(bytes, randomBytes(Math.floor(random() * 50)));
          }
        }
        expect(() => checkFileContent(kind, bytes), `${kind} #${i}`).not.toThrow();
        const result = checkFileContent(kind, bytes);
        expect(typeof result.ok).toBe('boolean');
      }
    });

    it(`${kind}: empty, tiny and all-0xFF buffers`, () => {
      for (const bytes of [new Uint8Array(), new Uint8Array(1), new Uint8Array(22), new Uint8Array(600).fill(0xff), new Uint8Array(5000).fill(0xff), new Uint8Array(5000)]) {
        expect(() => checkFileContent(kind, bytes)).not.toThrow();
        expect(checkFileContent(kind, bytes).ok).toBe(false);
      }
    });
  }
});
