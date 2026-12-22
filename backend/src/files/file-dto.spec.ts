import { kindOfRow, toFileItem, type FileRow } from './file-dto.js';

const row: FileRow = {
  id: '11111111-1111-4111-8111-111111111111',
  fileName: 'Notes.DOCX',
  storageName: '11111111-1111-4111-8111-111111111111.docx',
  filePath: 'files/11111111-1111-4111-8111-111111111111.docx',
  mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  fileSize: 12345n,
  checksum: 'a'.repeat(64),
  uploadedAt: new Date('2026-12-19T10:00:00.000Z'),
};

describe('toFileItem', () => {
  it('maps a row to the API shape with plain numbers and ISO dates', () => {
    expect(toFileItem(row)).toEqual({
      id: row.id,
      fileName: 'Notes.DOCX',
      kind: 'docx',
      mimeType: row.mimeType,
      fileSize: 12345,
      checksum: 'a'.repeat(64),
      uploadedAt: '2026-12-19T10:00:00.000Z',
    });
  });

  it('falls back to the storage name extension when the type is unknown', () => {
    expect(kindOfRow({ mimeType: 'x/y', storageName: 'id.pdf' })).toBe('pdf');
    expect(() => kindOfRow({ mimeType: 'x/y', storageName: 'id.exe' })).toThrow();
  });
});
