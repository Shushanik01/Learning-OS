import { HttpException, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  ObjectChangedError,
  StorageNotConfiguredError,
  StorageUnavailableError,
} from '../storage/object-storage.js';
import { DEFAULT_SWEEP_LIMIT } from './storage-deletion.service.js';
import { VERIFY_CLAIM_TIMEOUT_SECONDS } from './file-types.js';
import { mapStorageError, mapTransactionError } from './files.errors.js';

const bodyOf = (error: unknown) => (error as HttpException).getResponse();

describe('mapStorageError', () => {
  afterEach(() => vi.restoreAllMocks());

  it('maps the storage errors to the contract codes', () => {
    expect(bodyOf(mapStorageError(new StorageNotConfiguredError()))).toMatchObject({ code: 'STORAGE_NOT_CONFIGURED' });
    expect(bodyOf(mapStorageError(new StorageUnavailableError('head')))).toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(bodyOf(mapStorageError(new ObjectChangedError('pending/x')))).toMatchObject({ code: 'UPLOAD_CHANGED' });
  });

  it('leaves other errors alone', () => {
    const error = new Error('boom');
    expect(mapStorageError(error)).toBe(error);
  });

  it('logs the operation, the cause name and the HTTP status, but never the cause message or a URL', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const cause = Object.assign(new Error('PUT https://bucket.example.com/key?X-Amz-Signature=secret failed'), {
      name: 'TimeoutError',
      $metadata: { httpStatusCode: 503 },
    });
    mapStorageError(new StorageUnavailableError('copy', { cause }));

    expect(warn).toHaveBeenCalledTimes(1);
    const line = String(warn.mock.calls[0]?.[0]);
    expect(line).toBe('Storage copy failed (TimeoutError, HTTP 503)');
    expect(line).not.toMatch(/secret|https|Signature/);
  });

  it('logs a failure without a cause too', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    mapStorageError(new StorageUnavailableError('head'));
    expect(String(warn.mock.calls[0]?.[0])).toBe('Storage head failed (unknown, HTTP n/a)');
  });
});

describe('mapTransactionError', () => {
  const prismaError = (code: string) => new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: 'test' });

  it.each(['P2028', 'P2034'])('maps %s (transaction timeout / conflict) to 409 UPLOAD_IN_PROGRESS', (code) => {
    const mapped = mapTransactionError(prismaError(code)) as HttpException;
    expect(mapped.getStatus()).toBe(409);
    expect(mapped.getResponse()).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
  });

  it('leaves other errors as they are (they stay 500)', () => {
    const other = prismaError('P2002');
    expect(mapTransactionError(other)).toBe(other);
    const plain = new Error('boom');
    expect(mapTransactionError(plain)).toBe(plain);
  });
});

describe('timing constants', () => {
  it('a claim is abandoned after 5 minutes, and a sweep batch is small enough for the 5-minute lease', () => {
    expect(VERIFY_CLAIM_TIMEOUT_SECONDS).toBe(300);
    expect(DEFAULT_SWEEP_LIMIT).toBe(10);
  });
});
