import { ObjectChangedError, StorageUnavailableError } from '../storage/object-storage.js';
import {
  backoffMs,
  describeError,
  SWEEP_INTERVAL_MS,
  StorageDeletionService,
} from './storage-deletion.service.js';

const MINUTE = 60_000;

describe('backoffMs', () => {
  it('doubles from 2 minutes and stops at 24 hours', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([2 * MINUTE, 4 * MINUTE, 8 * MINUTE, 16 * MINUTE]);
    expect(backoffMs(10)).toBe(1024 * MINUTE);
    expect(backoffMs(11)).toBe(24 * 60 * MINUTE);
    expect(backoffMs(500)).toBe(24 * 60 * MINUTE);
  });

  it('never goes below one minute for odd input', () => {
    expect(backoffMs(0)).toBe(MINUTE);
    expect(backoffMs(-3)).toBe(MINUTE);
  });
});

describe('describeError', () => {
  it('keeps name and message of our own storage errors', () => {
    expect(describeError(new StorageUnavailableError('delete'))).toBe(
      'StorageUnavailableError: Storage is unavailable (delete)',
    );
    expect(describeError(new ObjectChangedError('pending/x'))).toBe(
      'ObjectChangedError: Object pending/x changed since it was checked',
    );
  });

  it('keeps only the name of other errors: their messages may contain URLs or credentials', () => {
    const error = new Error('GET https://host/bucket/key?X-Amz-Signature=abc failed');
    error.name = 'S3ServiceException';
    expect(describeError(error)).toBe('S3ServiceException');
    expect(describeError('a string')).toBe('Error');
  });

  it('is at most 500 characters', () => {
    const error = new StorageUnavailableError('x'.repeat(2000));
    expect(describeError(error)).toHaveLength(500);
  });
});

describe('StorageDeletionService.sweepIfDue', () => {
  it('starts a sweep at most once per interval and counts time with its own clock', () => {
    const service = new StorageDeletionService({} as never, { configured: true } as never);
    const sweep = vi.spyOn(service, 'sweep').mockResolvedValue({ expired: 0, deleted: 0, dropped: 0, failed: 0 });
    let now = 10 * MINUTE;
    service.clock = () => now;

    expect(service.sweepIfDue()).toBe(true);
    expect(service.sweepIfDue()).toBe(false);
    now += SWEEP_INTERVAL_MS - 1;
    expect(service.sweepIfDue()).toBe(false);
    now += 1;
    expect(service.sweepIfDue()).toBe(true);
    expect(sweep).toHaveBeenCalledTimes(2);
  });
});

describe('StorageDeletionService.queue', () => {
  it('inserts the keys in key order, so concurrent transactions lock them in the same order', async () => {
    const service = new StorageDeletionService({} as never, { configured: true } as never);
    const inserted: string[] = [];
    // $executeRaw is a tagged template: the first value is the object key.
    const db = { $executeRaw: vi.fn(async (_strings: TemplateStringsArray, key: string) => void inserted.push(key)) };

    const keys = await service.queue(
      [
        { key: 'pending/b', reason: 'UPLOAD_EXPIRED' },
        { key: 'files/z.pdf', reason: 'ORPHANED_COPY' },
        { key: 'files/a.pdf', reason: 'ORPHANED_COPY' },
      ],
      db as never,
    );
    expect(inserted).toEqual(['files/a.pdf', 'files/z.pdf', 'pending/b']);
    expect(keys).toEqual(inserted);
  });
});

describe('StorageDeletionService.endedUploadKeys', () => {
  it('names the pending object and the permanent copy of the same upload', () => {
    const service = new StorageDeletionService({} as never, { configured: true } as never);
    const id = '11111111-1111-4111-8111-111111111111';
    expect(
      service.endedUploadKeys({ id, pending_key: `pending/${id}`, mime_type: 'application/msword' }, 'UPLOAD_CANCELLED'),
    ).toEqual([
      { key: `pending/${id}`, reason: 'UPLOAD_CANCELLED' },
      { key: `files/${id}.doc`, reason: 'ORPHANED_COPY' },
    ]);
  });
});
