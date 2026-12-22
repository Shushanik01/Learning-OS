import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import { ActivityService } from '../activity/activity.service.js';
import { type FileUploadStatus, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { ObjectStorage } from '../storage/object-storage.js';
import { type FileItem, kindOfRow, toFileItem } from './file-dto.js';
import {
  DOWNLOAD_URL_TTL_SECONDS,
  FILE_KINDS,
  type FileKind,
  fileKeyFor,
  kindOfMimeType,
  MAX_FILE_BYTES,
  pendingKeyFor,
  STORAGE_QUOTA_BYTES,
  storageNameFor,
  UPLOAD_COMPLETE_WINDOW_SECONDS,
  UPLOAD_URL_TTL_SECONDS,
  VERIFY_CLAIM_TIMEOUT_SECONDS,
} from './file-types.js';
import { filesError, mapStorageError, mapTransactionError } from './files.errors.js';
import { PARENTS, type ParentKind, type ParentOps } from './files.parents.js';
import type { DownloadQuery, StartUploadDto } from './files.schemas.js';
import { type QueuedKey, StorageDeletionService } from './storage-deletion.service.js';
import { contentDisposition } from './validation/content-disposition.js';
import { checkFileContent } from './validation/file-content.js';
import { normalizeFileName } from './validation/file-name.js';

/** The answer to POST .../uploads (contract 3.1). */
export interface UploadTicket {
  uploadId: string;
  upload: { url: string; method: 'PUT'; headers: Record<string, string> };
  urlExpiresAt: string;
  completeBy: string;
}

export interface CompleteResult {
  file: FileItem;
  /** True when this call made the file (201); false when it already existed (200). */
  created: boolean;
}

/** One key for every start-upload transaction, so two starts cannot both pass the quota check. */
const QUOTA_LOCK_KEY = 4_240_017;

const REJECTION_MAX = 300;

/** The upload row as the complete/cancel steps need it. */
interface UploadRow {
  id: string;
  file_name: string;
  mime_type: string;
  declared_size: number;
  pending_key: string;
  status: FileUploadStatus;
  rejection_reason: string | null;
  /** Exact text of claimed_at (microseconds), to release only our own claim. */
  claimed_at_text: string | null;
  /** expires_at <= now() in the database. */
  expired: boolean;
  /** claimed_at is older than the claim timeout. */
  claim_stale: boolean;
}

interface Claim {
  upload: UploadRow;
  kind: FileKind;
  /** Exact text of the claimed_at value this request set. */
  claimedAt: string;
}

type Step = { kind: 'done'; result: CompleteResult } | { kind: 'claimable' } | { kind: 'retry' };

type FinalOutcome =
  | { kind: 'completed'; result: CompleteResult }
  | { kind: 'gone' }
  | { kind: 'terminal'; upload: UploadRow }
  /** Another request holds the claim now (or released it): this request's work is no longer wanted. */
  | { kind: 'superseded'; upload: UploadRow };

const UPLOAD_COLUMNS = Prisma.sql`
  id::text AS id, file_name, mime_type, declared_size::int AS declared_size, pending_key, status,
  rejection_reason, claimed_at::text AS claimed_at_text,
  (expires_at <= now()) AS expired,
  (claimed_at IS NOT NULL
    AND claimed_at < now() - make_interval(secs => ${VERIFY_CLAIM_TIMEOUT_SECONDS}::double precision)) AS claim_stale`;

/** Thrown inside the verification steps to end the upload as REJECTED with a reason for the user. */
class RejectSignal extends Error {
  constructor(readonly reason: string) {
    super(reason);
    this.name = 'RejectSignal';
  }
}

const sha256Hex = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/**
 * Files of notes and resources (contract: docs/architecture/files-api.md).
 * One implementation for both parents; ParentOps holds what differs.
 *
 * Locking order everywhere: the parent row, then the upload rows, then the outbox keys (in key order).
 * The storage calls of "complete" never run inside a transaction: the upload is claimed with one
 * conditional UPDATE, and the final transaction is short and only writes for the request that holds the claim.
 */
@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: ObjectStorage,
    private readonly deletions: StorageDeletionService,
    private readonly activity: ActivityService,
  ) {}

  // ------------------------------------------------------------------ list

  async list(parent: ParentKind, parentId: string): Promise<FileItem[]> {
    const ops = PARENTS[parent];
    this.deletions.sweepIfDue();
    if (!(await ops.lockParent(this.prisma, parentId, 'none'))) throw ops.notFound();
    const rows = await ops.listFiles(this.prisma, parentId);
    return rows.map(toFileItem);
  }

  // ----------------------------------------------------------------- start

  async startUpload(parent: ParentKind, parentId: string, dto: StartUploadDto): Promise<UploadTicket> {
    const ops = PARENTS[parent];
    this.deletions.sweepIfDue();

    const { fileName, kind } = this.checkStartBody(dto);
    const mimeType = FILE_KINDS[kind].mimeType;
    if (!this.storage.configured) throw filesError.storageNotConfigured();

    const uploadId = randomUUID();
    const pendingKey = pendingKeyFor(uploadId);
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(${QUOTA_LOCK_KEY}::bigint)`;
        // KEY SHARE: the parent cannot be deleted before our upload row exists.
        if (!(await ops.lockParent(tx, parentId, 'share'))) throw ops.notFound();

        const [usage] = await tx.$queryRaw<{ used: bigint }[]>`
          SELECT (
            (SELECT COALESCE(SUM(file_size), 0) FROM note_files)
            + (SELECT COALESCE(SUM(file_size), 0) FROM resource_files)
            + (SELECT COALESCE(SUM(declared_size), 0) FROM file_uploads
               WHERE status IN ('PENDING', 'VERIFYING') AND expires_at > now())
          )::bigint AS used`;
        if ((usage?.used ?? 0n) + BigInt(dto.fileSize) > BigInt(STORAGE_QUOTA_BYTES)) {
          throw filesError.quotaExceeded();
        }

        const [inserted] = await tx.$queryRaw<{ expires_at: Date }[]>(Prisma.sql`
          INSERT INTO file_uploads (id, ${ops.uploadColumn}, file_name, mime_type, declared_size, pending_key, expires_at)
          VALUES (${uploadId}::uuid, ${parentId}::uuid, ${fileName}, ${mimeType}, ${dto.fileSize}::bigint, ${pendingKey},
                  now() + make_interval(secs => ${UPLOAD_COMPLETE_WINDOW_SECONDS}::double precision))
          RETURNING expires_at`);
        if (!inserted) throw new Error('The upload row was not created');

        // Presigning is a local computation; if it throws, the row rolls back.
        const presigned = await this.storage.presignUpload(pendingKey, {
          contentType: mimeType,
          // Signed: storage refuses a body of any other size, so the quota counts real bytes.
          contentLength: dto.fileSize,
          expiresInSeconds: UPLOAD_URL_TTL_SECONDS,
        });
        return {
          uploadId,
          upload: { url: presigned.url, method: 'PUT' as const, headers: presigned.headers },
          urlExpiresAt: presigned.expiresAt.toISOString(),
          completeBy: inserted.expires_at.toISOString(),
        };
      });
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  /** Contract 3.3 step 1: name, extension and content type. */
  private checkStartBody(dto: StartUploadDto): { fileName: string; kind: FileKind } {
    const result = normalizeFileName(dto.fileName);
    if (!result.ok) {
      throw result.problem === 'type'
        ? filesError.fileTypeNotAllowed(result.reason)
        : filesError.fileNameInvalid(result.reason);
    }
    if (dto.contentType !== FILE_KINDS[result.kind].mimeType) {
      throw filesError.fileTypeNotAllowed('The file type does not match the file extension');
    }
    return { fileName: result.fileName, kind: result.kind };
  }

  // -------------------------------------------------------------- complete

  async complete(parent: ParentKind, parentId: string, uploadId: string): Promise<CompleteResult> {
    const ops = PARENTS[parent];
    const claim = await this.claimUpload(ops, parentId, uploadId);
    if ('result' in claim) return claim.result;

    // Steps 4-9 touch storage. Whatever goes wrong, the claim is released (a no-op once the upload left VERIFYING).
    let verified: { size: number; checksum: string };
    try {
      verified = await this.verifyAndCopy(claim);
    } catch (error) {
      if (error instanceof RejectSignal) return this.reject(ops, parentId, claim, error.reason);
      await this.release(claim);
      // Another request may have ended this upload while this one (with a stale claim) was working; its
      // pending object is gone by now, so this request's check failed. Answer with that outcome.
      const finished = await this.finishedMeanwhile(ops, parentId, claim.upload.id);
      if (finished) return finished;
      throw mapStorageError(error);
    }

    // The permanent copy may exist now. The final transaction decides whether it becomes the file.
    let outcome: FinalOutcome;
    try {
      outcome = await this.finish(ops, parentId, claim, verified);
    } catch (error) {
      // The upload is still live (and so is its permanent copy: the guard keeps it, and whatever ends the
      // upload queues it). Free the claim so the next complete can start at once.
      await this.release(claim);
      throw mapTransactionError(error);
    }

    switch (outcome.kind) {
      case 'completed':
        // Created now: the pending object was queued in the same transaction. (When another request finished
        // first, it owns that key and the shared permanent copy.)
        if (outcome.result.created) await this.deletions.processKeys([claim.upload.pending_key]);
        return outcome.result;
      case 'superseded':
        // Another request owns the upload and its copy now: queue nothing.
        throw outcome.upload.status === 'VERIFYING' ? filesError.inProgress() : filesError.changed();
      case 'gone':
        // The parent was deleted meanwhile; our copy may have landed after the parent delete's own cleanup ran.
        await this.queueOrphans(claim, { includePending: true });
        throw ops.notFound();
      case 'terminal':
        // Cancelled, expired or rejected meanwhile; same reason for the copy.
        await this.queueOrphans(claim, { includePending: false });
        throw this.errorForTerminal(outcome.upload);
    }
  }

  /** Steps 1-3: find the upload, answer from its state, or claim it. */
  private async claimUpload(
    ops: ParentOps,
    parentId: string,
    uploadId: string,
  ): Promise<Claim | { result: CompleteResult }> {
    // A claim can lose a race against another request; two more looks are enough to see its outcome.
    for (let attempt = 0; attempt < 3; attempt++) {
      const upload = await this.readUpload(ops, parentId, uploadId);
      if (!upload) throw new NotFoundException('Upload not found');

      const step = await this.stepFor(ops, parentId, upload);
      if (step.kind === 'done') return { result: step.result };
      if (step.kind === 'retry') continue;

      const claimedAt = await this.tryClaim(upload.id);
      if (claimedAt === null) continue;
      const kind = kindOfMimeType(upload.mime_type);
      if (!kind) throw new Error('Upload has an unknown file type');
      return { upload, kind, claimedAt };
    }
    throw filesError.inProgress();
  }

  /** Step 2: what the upload's state says. */
  private async stepFor(ops: ParentOps, parentId: string, upload: UploadRow): Promise<Step> {
    switch (upload.status) {
      case 'COMPLETED': {
        const row = await ops.findFile(this.prisma, parentId, upload.id);
        if (!row) throw new NotFoundException('File not found');
        return { kind: 'done', result: { file: toFileItem(row), created: false } };
      }
      case 'REJECTED':
      case 'CANCELLED':
      case 'EXPIRED':
        throw this.errorForTerminal(upload);
      case 'PENDING':
        return upload.expired ? this.expire(upload) : { kind: 'claimable' };
      case 'VERIFYING':
        if (!upload.claim_stale) throw filesError.inProgress();
        return upload.expired ? this.expire(upload) : { kind: 'claimable' };
    }
  }

  private errorForTerminal(upload: UploadRow): Error {
    if (upload.status === 'REJECTED') {
      return filesError.rejected(upload.rejection_reason ?? 'The file did not pass the checks');
    }
    if (upload.status === 'CANCELLED') return filesError.cancelled();
    return filesError.expired();
  }

  /** Marks one overdue upload EXPIRED and answers 410, or asks for another look when someone else changed it. */
  private async expire(upload: UploadRow): Promise<Step> {
    const { expired, keys } = await this.deletions.expireUploads({ uploadId: upload.id });
    if (expired === 0) return { kind: 'retry' };
    await this.deletions.processKeys(keys);
    throw filesError.expired();
  }

  private async readUpload(ops: ParentOps, parentId: string, uploadId: string): Promise<UploadRow | null> {
    const rows = await this.prisma.$queryRaw<UploadRow[]>(Prisma.sql`
      SELECT ${UPLOAD_COLUMNS} FROM file_uploads
      WHERE id = ${uploadId}::uuid AND ${ops.uploadColumn} = ${parentId}::uuid`);
    return rows[0] ?? null;
  }

  /**
   * After a failed check: did another request end this upload meanwhile? COMPLETED answers with the file;
   * CANCELLED, EXPIRED and REJECTED throw their own error (clearer than "the object changed").
   */
  private async finishedMeanwhile(ops: ParentOps, parentId: string, uploadId: string): Promise<CompleteResult | null> {
    let upload: UploadRow | null;
    try {
      upload = await this.readUpload(ops, parentId, uploadId);
    } catch {
      return null;
    }
    if (!upload) return null;
    if (upload.status === 'CANCELLED' || upload.status === 'EXPIRED' || upload.status === 'REJECTED') {
      throw this.errorForTerminal(upload);
    }
    if (upload.status !== 'COMPLETED') return null;
    const row = await ops.findFile(this.prisma, parentId, uploadId);
    return row ? { file: toFileItem(row), created: false } : null;
  }

  /** Step 3: the only write before the storage calls. Returns the exact claimed_at, or null when somebody else was first. */
  private async tryClaim(id: string): Promise<string | null> {
    const rows = await this.prisma.$queryRaw<{ claimed_at_text: string }[]>`
      UPDATE file_uploads
      SET status = 'VERIFYING', claimed_at = now()
      WHERE id = ${id}::uuid
        AND expires_at > now()
        AND (status = 'PENDING'
             OR (status = 'VERIFYING'
                 AND claimed_at < now() - make_interval(secs => ${VERIFY_CLAIM_TIMEOUT_SECONDS}::double precision)))
      RETURNING claimed_at::text AS claimed_at_text`;
    return rows[0]?.claimed_at_text ?? null;
  }

  /** Back to PENDING, but only our own claim: a request that took over after our claim went stale keeps its claim. */
  private async release(claim: Claim): Promise<void> {
    try {
      await this.prisma.$executeRaw`
        UPDATE file_uploads
        SET status = 'PENDING', claimed_at = NULL
        WHERE id = ${claim.upload.id}::uuid AND status = 'VERIFYING' AND claimed_at = ${claim.claimedAt}::timestamptz`;
    } catch (error) {
      // The claim times out by itself after five minutes.
      this.logger.warn(`Could not release the claim of upload ${claim.upload.id}: ${(error as Error).name}`);
    }
  }

  /** Steps 4-9: check the pending object and copy it to its permanent key. */
  private async verifyAndCopy(claim: Claim): Promise<{ size: number; checksum: string }> {
    const { upload, kind } = claim;
    const head = await this.storage.head(upload.pending_key);
    if (!head) throw filesError.notReceived();

    if (head.size !== upload.declared_size) {
      throw new RejectSignal('The uploaded file size does not match the declared size');
    }
    if (head.size > MAX_FILE_BYTES) throw new RejectSignal('The file is larger than 25 MB');
    if (head.contentType !== upload.mime_type) {
      throw new RejectSignal('The uploaded file type does not match the declared type');
    }

    const bytes = await this.storage.read(upload.pending_key, { ifMatch: head.etag, maxBytes: MAX_FILE_BYTES });
    if (!bytes) throw filesError.notReceived();
    if (bytes.length !== head.size) throw new RejectSignal('The uploaded file size does not match the declared size');

    const content = checkFileContent(kind, bytes);
    if (!content.ok) throw new RejectSignal(content.reason);

    const checksum = sha256Hex(bytes);
    await this.storage.copy(upload.pending_key, fileKeyFor(upload.id, kind), {
      ifMatch: head.etag,
      contentType: upload.mime_type,
      contentDisposition: contentDisposition(FILE_KINDS[kind].inline ? 'inline' : 'attachment', upload.file_name),
    });
    return { size: bytes.length, checksum };
  }

  /** Step 10: the file row and the end of the upload, in one short transaction. */
  private async finish(
    ops: ParentOps,
    parentId: string,
    claim: Claim,
    verified: { size: number; checksum: string },
  ): Promise<FinalOutcome> {
    const { upload, kind } = claim;
    return this.prisma.$transaction(async (tx) => {
      const parentRow = await ops.lockParent(tx, parentId, 'update');
      if (!parentRow) return { kind: 'gone' };

      const [current] = await tx.$queryRaw<(UploadRow & { ours: boolean })[]>(Prisma.sql`
        SELECT ${UPLOAD_COLUMNS},
               (status = 'VERIFYING' AND claimed_at = ${claim.claimedAt}::timestamptz) AS ours
        FROM file_uploads WHERE id = ${upload.id}::uuid FOR UPDATE`);
      if (!current) return { kind: 'gone' };

      if (current.status === 'COMPLETED') {
        const existing = await ops.findFile(tx, parentId, upload.id);
        if (!existing) throw new Error('A completed upload has no file row');
        return { kind: 'completed', result: { file: toFileItem(existing), created: false } };
      }
      // Only the request that holds the claim may write the row: after a takeover the other request checked
      // (and copied) the object it saw, which may be a different version than the one this request checked.
      if (current.status === 'REJECTED' || current.status === 'CANCELLED' || current.status === 'EXPIRED') {
        return { kind: 'terminal', upload: current };
      }
      if (!current.ours) return { kind: 'superseded', upload: current };

      const row = await ops.createFile(tx, parentId, {
        id: upload.id,
        fileName: upload.file_name,
        storageName: storageNameFor(upload.id, kind),
        filePath: fileKeyFor(upload.id, kind),
        mimeType: upload.mime_type,
        fileSize: BigInt(verified.size),
        checksum: verified.checksum,
      });
      await tx.$executeRaw`
        UPDATE file_uploads SET status = 'COMPLETED', completed_at = now(), claimed_at = NULL
        WHERE id = ${upload.id}::uuid`;
      await this.deletions.queue([{ key: upload.pending_key, reason: 'UPLOAD_COMPLETED' }], tx);
      await this.activity.record(
        {
          actionType: 'FILE_UPLOADED',
          entityType: ops.entityType,
          entityId: upload.id,
          description: `Uploaded "${upload.file_name}" to ${ops.label} "${parentRow.title}"`,
          metadata: { parentId, kind, fileSize: verified.size },
        },
        tx,
      );
      return { kind: 'completed', result: { file: toFileItem(row), created: true } };
    });
  }

  /**
   * Step 12: the permanent copy was made but its upload ended (or its parent is gone), so it would stay
   * behind. Queue it, and the pending object when the upload row is gone too. The guard in the deletion
   * service protects a key that still belongs to a live upload or a file. Never throws.
   */
  private async queueOrphans(claim: Claim, options: { includePending: boolean }): Promise<void> {
    const { upload, kind } = claim;
    try {
      const items: QueuedKey[] = [{ key: fileKeyFor(upload.id, kind), reason: 'ORPHANED_COPY' }];
      if (options.includePending) items.push({ key: upload.pending_key, reason: 'ORPHANED_COPY' });
      await this.deletions.processKeys(await this.deletions.queue(items));
    } catch (error) {
      this.logger.error(`Could not queue the orphaned copy of upload ${upload.id}: ${(error as Error).name}`);
    }
  }

  /**
   * Reject (steps 5-7): REJECTED with the reason and the pending object
   * queued, in one transaction; then 422. If another request ended the upload
   * first, that outcome is reported instead.
   */
  private async reject(ops: ParentOps, parentId: string, claim: Claim, reason: string): Promise<CompleteResult> {
    const text = reason.slice(0, REJECTION_MAX);
    const keys = await this.prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        UPDATE file_uploads
        SET status = 'REJECTED', rejection_reason = ${text}, claimed_at = NULL
        WHERE id = ${claim.upload.id}::uuid AND status = 'VERIFYING'
        RETURNING id`;
      if (rows.length === 0) return null;
      return this.deletions.queue(this.deletions.endedUploadKeys(claim.upload, 'UPLOAD_REJECTED'), tx);
    });
    if (keys === null) {
      const current = await this.readUpload(ops, parentId, claim.upload.id);
      if (!current) throw ops.notFound();
      const step = await this.stepFor(ops, parentId, current);
      if (step.kind === 'done') return step.result;
      throw filesError.rejected(text);
    }
    await this.deletions.processKeys(keys);
    throw filesError.rejected(text);
  }

  // ---------------------------------------------------------------- cancel

  async cancel(parent: ParentKind, parentId: string, uploadId: string): Promise<void> {
    const ops = PARENTS[parent];
    for (let attempt = 0; attempt < 3; attempt++) {
      const upload = await this.readUpload(ops, parentId, uploadId);
      if (!upload) throw new NotFoundException('Upload not found');

      if (upload.status === 'CANCELLED' || upload.status === 'EXPIRED' || upload.status === 'REJECTED') return;
      if (upload.status === 'COMPLETED') throw filesError.completeUploadUseDelete();
      if (upload.status === 'VERIFYING' && !upload.claim_stale) throw filesError.inProgress();

      const keys = await this.prisma.$transaction(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string; pending_key: string; mime_type: string }[]>`
          UPDATE file_uploads
          SET status = 'CANCELLED', claimed_at = NULL
          WHERE id = ${upload.id}::uuid
            AND (status = 'PENDING'
                 OR (status = 'VERIFYING'
                     AND claimed_at < now() - make_interval(secs => ${VERIFY_CLAIM_TIMEOUT_SECONDS}::double precision)))
          RETURNING id::text AS id, pending_key, mime_type`;
        if (rows.length === 0) return null;
        return this.deletions.queue(
          rows.flatMap((row) => this.deletions.endedUploadKeys(row, 'UPLOAD_CANCELLED')),
          tx,
        );
      });
      if (keys === null) continue; // changed meanwhile: look again
      await this.deletions.processKeys(keys);
      return;
    }
    throw filesError.inProgress();
  }

  // -------------------------------------------------------------- download

  /** The presigned URL for a 302 redirect (contract 3.6). */
  async downloadUrl(parent: ParentKind, parentId: string, fileId: string, query: DownloadQuery): Promise<string> {
    const ops = PARENTS[parent];
    const row = await ops.findFile(this.prisma, parentId, fileId);
    if (!row) throw new NotFoundException('File not found');

    const kind = kindOfRow(row);
    const type = query.disposition === 'inline' && FILE_KINDS[kind].inline ? 'inline' : 'attachment';
    try {
      const presigned = await this.storage.presignDownload(row.filePath, {
        expiresInSeconds: DOWNLOAD_URL_TTL_SECONDS,
        contentDisposition: contentDisposition(type, row.fileName),
      });
      return presigned.url;
    } catch (error) {
      throw mapStorageError(error);
    }
  }

  // ---------------------------------------------------------------- delete

  /** Works without configured storage: the object is queued and deleted when storage is back. */
  async deleteFile(parent: ParentKind, parentId: string, fileId: string): Promise<void> {
    const ops = PARENTS[parent];
    const keys = await this.prisma.$transaction(async (tx) => {
      const parentRow = await ops.lockParent(tx, parentId, 'update');
      if (!parentRow) throw ops.notFound();
      const row = await ops.findFile(tx, parentId, fileId);
      if (!row) throw new NotFoundException('File not found');

      await ops.deleteFile(tx, row.id);
      const queued = await this.deletions.queue([{ key: row.filePath, reason: 'FILE_DELETED' }], tx);
      await this.activity.record(
        {
          actionType: 'FILE_DELETED',
          entityType: ops.entityType,
          entityId: row.id,
          description: `Deleted "${row.fileName}" from ${ops.label} "${parentRow.title}"`,
          metadata: { parentId, kind: kindOfRow(row), fileSize: Number(row.fileSize) },
        },
        tx,
      );
      return queued;
    });
    await this.deletions.processKeys(keys);
  }
}
