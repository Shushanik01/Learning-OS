import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  ObjectChangedError,
  ObjectStorage,
  StorageNotConfiguredError,
  StorageUnavailableError,
} from '../storage/object-storage.js';
import {
  fileKeyFor,
  kindOfMimeType,
  UPLOAD_URL_TTL_SECONDS,
  VERIFY_CLAIM_TIMEOUT_SECONDS,
} from './file-types.js';
import type { Db } from './files.parents.js';

/** Why an object was queued for deletion (storage_deletions.reason, at most 40 characters). */
export type DeletionReason =
  | 'FILE_DELETED'
  | 'UPLOAD_COMPLETED'
  | 'UPLOAD_REJECTED'
  | 'UPLOAD_EXPIRED'
  | 'UPLOAD_CANCELLED'
  | 'PARENT_DELETED'
  | 'ORPHANED_COPY';

export interface QueuedKey {
  key: string;
  reason: DeletionReason;
}

/** A row taken (leased) from the outbox. */
interface LeasedRow {
  object_key: string;
  attempts: number;
}

export interface ProcessResult {
  /** Objects deleted from storage and rows removed. */
  deleted: number;
  /** Rows removed without touching storage because something still references the key (a bug somewhere else). */
  dropped: number;
  /** Rows kept for a later retry. */
  failed: number;
}

export interface SweepResult extends ProcessResult {
  /** Uploads that were marked EXPIRED in this sweep. */
  expired: number;
}

/** A row is leased for this long while it is being processed (contract 6). */
export const LEASE_SECONDS = 5 * 60;
/** The throttled sweep runs at most this often per process. */
export const SWEEP_INTERVAL_MS = 60_000;
/** A batch must finish inside the lease (5 minutes), also when storage is slow. */
export const DEFAULT_SWEEP_LIMIT = 10;
/**
 * A browser may replay a presigned PUT until its URL expires, which would re-create a deleted pending
 * object. After deleting one, the row stays until the URL is dead (plus a margin) and the delete is repeated.
 */
export const PENDING_REPLAY_SECONDS = UPLOAD_URL_TTL_SECONDS + 60;
const MAX_BACKOFF_MS = 24 * 60 * 60 * 1000;
const MAX_ERROR_LENGTH = 500;

/**
 * Wait before the next try, after `attempts` failures in total (this one
 * included): min(2^attempts minutes, 24 hours).
 */
export function backoffMs(attempts: number): number {
  const minutes = 2 ** Math.min(Math.max(attempts, 0), 20);
  return Math.min(minutes * 60_000, MAX_BACKOFF_MS);
}

/**
 * Text for storage_deletions.last_error: the error's name and, only for our
 * own storage errors, its message (which never contains credentials or URLs).
 * Messages of other errors (an SDK error may contain a URL) are left out.
 */
export function describeError(error: unknown): string {
  const name = error instanceof Error ? error.name : 'Error';
  const ours =
    error instanceof StorageUnavailableError ||
    error instanceof ObjectChangedError ||
    error instanceof StorageNotConfiguredError;
  const text = ours ? `${name}: ${(error as Error).message}` : name;
  return text.slice(0, MAX_ERROR_LENGTH);
}

/**
 * The outbox of objects to delete from storage (SRS 3.6, contract section 6).
 * A key is queued in the same transaction that stops referencing the object;
 * this service deletes the object afterwards and removes the row. Nothing
 * here may fail the request that triggered it: errors leave the row for the
 * next try.
 */
@Injectable()
export class StorageDeletionService {
  private readonly logger = new Logger(StorageDeletionService.name);

  /** The clock of the sweep throttle. Tests replace it. */
  clock: () => number = () => Date.now();
  /** When the throttled sweep last started (clock value), or null. Tests set it to skip the automatic sweep. */
  lastSweepAt: number | null = null;
  /** The sweep started by the throttle, so tests can wait for it. */
  lastAutoSweep: Promise<unknown> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
  ) {}

  /**
   * Adds the keys to the outbox (use the transaction client of the change that
   * stops referencing them). A key that is already queued keeps its row.
   */
  async queue(items: QueuedKey[], db: Db = this.prisma): Promise<string[]> {
    // One lock order for everybody (parent, upload rows, then outbox keys in key order): two transactions
    // that queue the same keys cannot wait for each other.
    const sorted = [...items].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    for (const { key, reason } of sorted) {
      await db.$executeRaw`
        INSERT INTO storage_deletions (object_key, reason)
        VALUES (${key}, ${reason})
        ON CONFLICT (object_key) DO NOTHING`;
    }
    return sorted.map((item) => item.key);
  }

  /**
   * The objects of an upload that ends without becoming a file: its pending object and the permanent copy
   * `files/<id>.<ext>` that a crashed or half-failed complete may have made. Deleting what is not there is
   * a no-op, and the guard keeps a key that is still alive.
   */
  endedUploadKeys(upload: { id: string; pending_key: string; mime_type: string }, reason: DeletionReason): QueuedKey[] {
    const items: QueuedKey[] = [{ key: upload.pending_key, reason }];
    const kind = kindOfMimeType(upload.mime_type);
    if (kind) items.push({ key: fileKeyFor(upload.id, kind), reason: 'ORPHANED_COPY' });
    return items;
  }

  /**
   * Queues the objects of the parent's unfinished uploads (contract 3.8), before the parent and, through
   * CASCADE, those upload rows are deleted. Returns the keys, to be passed to processKeys after the commit.
   *
   * The upload rows are locked first (in id order, after the parent lock the caller holds), so the lock
   * order is the same as everywhere else. An upload that the sweep expired meanwhile fails the status
   * re-check after the lock wait and is skipped: the sweep queued its keys.
   */
  async queueUnfinishedUploads(
    db: Db,
    uploadColumn: 'note_id' | 'resource_id',
    parentId: string,
  ): Promise<string[]> {
    const uploads = await db.$queryRaw<{ id: string; pending_key: string; mime_type: string }[]>(Prisma.sql`
      SELECT id::text AS id, pending_key, mime_type FROM file_uploads
      WHERE ${Prisma.raw(uploadColumn)} = ${parentId}::uuid AND status IN ('PENDING', 'VERIFYING')
      ORDER BY id
      FOR UPDATE`);
    return this.queue(
      uploads.flatMap((upload) => this.endedUploadKeys(upload, 'PARENT_DELETED')),
      db,
    );
  }

  /**
   * Tries to delete these keys right now (after the transaction that queued
   * them committed). Never throws: whatever fails stays queued.
   */
  async processKeys(keys: string[]): Promise<ProcessResult> {
    const result: ProcessResult = { deleted: 0, dropped: 0, failed: 0 };
    if (keys.length === 0 || !this.storage.configured) return result;
    try {
      const rows = await this.prisma.$queryRaw<LeasedRow[]>`
        UPDATE storage_deletions
        SET next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS}::double precision)
        WHERE object_key = ANY(${keys}::text[]) AND next_attempt_at <= now()
        RETURNING object_key, attempts`;
      return await this.processRows(rows);
    } catch (error) {
      this.logger.warn(`Could not process the storage deletions: ${describeError(error)}`);
      return result;
    }
  }

  /**
   * One pass of the background work: expire old uploads, then delete due
   * objects. Safe to run from several processes at once (leases). Callable
   * from a scheduled job later (Phase 9).
   */
  async sweep(options: { limit?: number } = {}): Promise<SweepResult> {
    const limit = options.limit ?? DEFAULT_SWEEP_LIMIT;
    const { expired } = await this.expireUploads({ limit });
    const result: ProcessResult = { deleted: 0, dropped: 0, failed: 0 };
    // Without storage the rows simply wait.
    if (this.storage.configured) {
      const rows = await this.prisma.$queryRaw<LeasedRow[]>`
        UPDATE storage_deletions
        SET next_attempt_at = now() + make_interval(secs => ${LEASE_SECONDS}::double precision)
        WHERE object_key IN (
          SELECT object_key FROM storage_deletions
          WHERE next_attempt_at <= now()
          ORDER BY next_attempt_at, requested_at
          LIMIT ${limit}::int
          FOR UPDATE SKIP LOCKED)
        RETURNING object_key, attempts`;
      Object.assign(result, await this.processRows(rows));
    }
    return { expired, ...result };
  }

  /**
   * The sweep as the API triggers it: at most once per SWEEP_INTERVAL_MS per
   * process, in the background, and it never throws. Returns whether it started.
   */
  sweepIfDue(): boolean {
    const now = this.clock();
    if (this.lastSweepAt !== null && now - this.lastSweepAt < SWEEP_INTERVAL_MS) return false;
    this.lastSweepAt = now;
    this.lastAutoSweep = this.sweep().catch((error: unknown) => {
      this.logger.warn(`Sweep failed: ${describeError(error)}`);
    });
    return true;
  }

  /**
   * Marks uploads past their deadline EXPIRED (PENDING, or VERIFYING with an
   * abandoned claim) and queues their objects. `uploadId` restricts it to one
   * upload (used by complete). Returns the queued keys.
   *
   * The permanent copy `files/<id>.<ext>` is queued too, for every expired upload: a crashed or
   * half-failed complete may have made it. Nothing can reference it once the upload has ended.
   */
  async expireUploads(options: { limit?: number; uploadId?: string } = {}): Promise<{ expired: number; keys: string[] }> {
    const limit = options.limit ?? DEFAULT_SWEEP_LIMIT;
    const only = options.uploadId ? Prisma.sql`AND id = ${options.uploadId}::uuid` : Prisma.empty;
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string; pending_key: string; mime_type: string }[]>`
        WITH due AS (
          SELECT id
          FROM file_uploads
          WHERE expires_at <= now()
            AND (status = 'PENDING'
                 OR (status = 'VERIFYING'
                     AND claimed_at < now() - make_interval(secs => ${VERIFY_CLAIM_TIMEOUT_SECONDS}::double precision)))
            ${only}
          ORDER BY expires_at
          LIMIT ${limit}::int
          FOR UPDATE SKIP LOCKED)
        UPDATE file_uploads AS upload
        SET status = 'EXPIRED', claimed_at = NULL
        FROM due
        WHERE upload.id = due.id
        RETURNING upload.id::text AS id, upload.pending_key, upload.mime_type`;
      const items = rows.flatMap((row) => this.endedUploadKeys(row, 'UPLOAD_EXPIRED'));
      return { expired: rows.length, keys: await this.queue(items, tx) };
    });
  }

  private async processRows(rows: LeasedRow[]): Promise<ProcessResult> {
    const result: ProcessResult = { deleted: 0, dropped: 0, failed: 0 };
    for (const row of rows) {
      try {
        const alive = await this.aliveReason(row.object_key);
        if (alive) {
          // A key of an upload that can still complete is expected here (the request that queued it saw
          // the upload end, then lost a race); anything else must not happen (contract 2).
          const message = `Not deleting ${row.object_key}: ${alive.replace('_', ' ')}. Dropping the deletion request.`;
          if (alive === 'upload_can_complete') this.logger.debug(message);
          else this.logger.warn(message);
          await this.prisma.$executeRaw`DELETE FROM storage_deletions WHERE object_key = ${row.object_key}`;
          result.dropped++;
          continue;
        }
        await this.storage.delete(row.object_key);
        result.deleted++;
        await this.finishRow(row.object_key);
      } catch (error) {
        result.failed++;
        await this.recordFailure(row, error);
      }
    }
    return result;
  }

  /**
   * Is the key still alive? One statement, so one snapshot: with separate statements a concurrent complete
   * could be seen as "no file row yet" and then as "COMPLETED".
   *
   * - `files/<id>.<ext>` is alive when a file row has that path, or when the upload with that id is PENDING
   *   or VERIFYING (it can still complete and write a row for exactly this key).
   * - `pending/<id>` is alive when its upload is PENDING or VERIFYING.
   *
   * Why this is race-free: once one snapshot shows none of these, the key can never become alive again.
   * REJECTED, CANCELLED and EXPIRED are final, a row is only ever created from a PENDING or VERIFYING upload,
   * a cascade-deleted upload cannot complete, and COMPLETED without a row means the file was deleted.
   */
  private async aliveReason(key: string): Promise<'file_row' | 'upload_pending_key' | 'upload_can_complete' | null> {
    const [row] = await this.prisma.$queryRaw<{ file_row: boolean; pending_key: boolean; can_complete: boolean }[]>`
      SELECT
        (EXISTS (SELECT 1 FROM note_files WHERE file_path = ${key})
         OR EXISTS (SELECT 1 FROM resource_files WHERE file_path = ${key})) AS file_row,
        EXISTS (SELECT 1 FROM file_uploads
                WHERE pending_key = ${key} AND status IN ('PENDING', 'VERIFYING')) AS pending_key,
        EXISTS (SELECT 1 FROM file_uploads
                WHERE id::text = substring(${key} FROM '^files/([0-9a-f-]{36})\\.')
                  AND status IN ('PENDING', 'VERIFYING')) AS can_complete`;
    if (row?.file_row) return 'file_row';
    if (row?.pending_key) return 'upload_pending_key';
    if (row?.can_complete) return 'upload_can_complete';
    return null;
  }

  /**
   * After the object was deleted. A pending object can come back until its presigned PUT URL is dead (a
   * replayed PUT), so the row stays, due again when the URL has expired, and the delete is repeated then.
   * Everything else is finished: the row goes.
   */
  private async finishRow(key: string): Promise<void> {
    if (key.startsWith('pending/')) {
      const kept = await this.prisma.$queryRaw<{ object_key: string }[]>`
        UPDATE storage_deletions AS deletion
        SET next_attempt_at = upload.created_at + make_interval(secs => ${PENDING_REPLAY_SECONDS}::double precision)
        FROM file_uploads AS upload
        WHERE deletion.object_key = ${key}
          AND upload.pending_key = deletion.object_key
          AND now() < upload.created_at + make_interval(secs => ${PENDING_REPLAY_SECONDS}::double precision)
        RETURNING deletion.object_key`;
      if (kept.length > 0) return;
    }
    await this.prisma.$executeRaw`DELETE FROM storage_deletions WHERE object_key = ${key}`;
  }

  private async recordFailure(row: LeasedRow, error: unknown): Promise<void> {
    const message = describeError(error);
    this.logger.warn(`Could not delete ${row.object_key}: ${message}`);
    try {
      const wait = backoffMs(row.attempts + 1);
      await this.prisma.$executeRaw`
        UPDATE storage_deletions
        SET attempts = attempts + 1,
            last_error = ${message},
            next_attempt_at = now() + make_interval(secs => ${wait / 1000}::double precision)
        WHERE object_key = ${row.object_key}`;
    } catch (inner) {
      // The lease still holds the row back for a few minutes; then it is tried again.
      this.logger.warn(`Could not record the failure for ${row.object_key}: ${describeError(inner)}`);
    }
  }
}
