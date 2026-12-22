import {
  BadRequestException,
  Logger,
  ConflictException,
  GoneException,
  HttpException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import {
  ObjectChangedError,
  StorageNotConfiguredError,
  StorageUnavailableError,
} from '../storage/object-storage.js';

/**
 * The errors of the files API. The `code` values are part of the contract
 * (docs/architecture/files-api.md, 3.3 - 3.6); the frontend switches on them.
 * The global exception filter copies `code` into the response body.
 */
export const filesError = {
  fileNameInvalid: (reason: string) => new BadRequestException({ code: 'FILE_NAME_INVALID', message: reason }),
  fileTypeNotAllowed: (reason: string) =>
    new BadRequestException({ code: 'FILE_TYPE_NOT_ALLOWED', message: reason }),
  quotaExceeded: () =>
    new ConflictException({
      code: 'STORAGE_QUOTA_EXCEEDED',
      message: 'File storage is almost full (8 GB limit). Delete files you no longer need.',
    }),
  notReceived: () =>
    new ConflictException({
      code: 'UPLOAD_NOT_RECEIVED',
      message: 'The file has not arrived in storage yet. Upload it, then try again.',
    }),
  changed: () =>
    new ConflictException({
      code: 'UPLOAD_CHANGED',
      message: 'The uploaded file changed while it was being checked. Try again.',
    }),
  inProgress: () =>
    new ConflictException({
      code: 'UPLOAD_IN_PROGRESS',
      message: 'This upload is being checked right now. Try again in a moment.',
    }),
  cancelled: () => new ConflictException({ code: 'UPLOAD_CANCELLED', message: 'This upload was cancelled.' }),
  expired: () =>
    new GoneException({ code: 'UPLOAD_EXPIRED', message: 'The upload took too long. Start it again.' }),
  rejected: (reason: string) => new UnprocessableEntityException({ code: 'FILE_REJECTED', message: reason }),
  completeUploadUseDelete: () =>
    new ConflictException('The upload is complete; delete the file instead'),
  storageUnavailable: () =>
    new ServiceUnavailableException({
      code: 'STORAGE_UNAVAILABLE',
      message: 'File storage is not reachable. Try again in a moment.',
    }),
  storageNotConfigured: () =>
    new ServiceUnavailableException({
      code: 'STORAGE_NOT_CONFIGURED',
      message: 'File storage is not configured.',
    }),
};

const logger = new Logger('FilesStorage');

/**
 * What goes into the log for a storage failure: the operation, the name of the underlying error and the
 * HTTP status. Never the cause's message or the cause itself: SDK errors can contain URLs.
 */
function describeStorageFailure(error: StorageUnavailableError): string {
  const cause = error.cause as { name?: unknown; $metadata?: { httpStatusCode?: unknown } } | undefined;
  const name = typeof cause?.name === 'string' ? cause.name.slice(0, 80) : 'unknown';
  const status = cause?.$metadata?.httpStatusCode;
  return `Storage ${error.operation} failed (${name}, HTTP ${typeof status === 'number' ? status : 'n/a'})`;
}

/**
 * A transaction that timed out or lost a conflict (Prisma P2028, P2034) is a busy upload, not a server
 * error: answering 409 lets the client call again. Other errors come back unchanged.
 */
export function mapTransactionError(error: unknown): unknown {
  if (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    (error.code === 'P2028' || error.code === 'P2034')
  ) {
    return filesError.inProgress();
  }
  return error;
}

/**
 * Turns a storage error into the API error. Other errors come back unchanged,
 * so the caller can `throw mapStorageError(error)` for every failure.
 */
export function mapStorageError(error: unknown): unknown {
  if (error instanceof HttpException) return error;
  if (error instanceof StorageNotConfiguredError) return filesError.storageNotConfigured();
  if (error instanceof StorageUnavailableError) {
    logger.warn(describeStorageFailure(error));
    return filesError.storageUnavailable();
  }
  if (error instanceof ObjectChangedError) return filesError.changed();
  return error;
}
