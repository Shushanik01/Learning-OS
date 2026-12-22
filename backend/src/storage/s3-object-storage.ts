import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { StorageConfig } from '../config/env.js';
import {
  ObjectChangedError,
  ObjectStorage,
  type PresignedRequest,
  StorageUnavailableError,
  type StoredObject,
} from './object-storage.js';

/**
 * How long each call may take in total, in milliseconds. The SDK's own
 * request timeout does not fire once the request is sent, so a server that
 * accepts a connection and never answers would hang a call; these budgets are
 * enforced with an AbortSignal instead (for `read` they also cover the body).
 */
export interface StorageTimeouts {
  head: number;
  delete: number;
  copy: number;
  read: number;
}

export const DEFAULT_STORAGE_TIMEOUTS: StorageTimeouts = {
  head: 15_000,
  delete: 15_000,
  copy: 30_000,
  read: 60_000,
};

function statusOf(error: unknown): number | undefined {
  return (error as { $metadata?: { httpStatusCode?: number } })?.$metadata?.httpStatusCode;
}

function nameOf(error: unknown): unknown {
  return (error as { name?: unknown })?.name;
}

/**
 * The object does not exist. A missing bucket also answers 404, but that is a
 * configuration problem, not a missing object, so it is not counted here when
 * the answer says so (`head` checks the bucket separately: a HEAD answer has
 * no body) and it surfaces as StorageUnavailableError (503).
 */
function isNotFound(error: unknown): boolean {
  const name = nameOf(error);
  if (name === 'NoSuchBucket') return false;
  return statusOf(error) === 404 || name === 'NotFound' || name === 'NoSuchKey';
}

/** Rejects when the signal aborts, even if `promise` never settles. */
function abortable<T>(promise: Promise<T>, signal: AbortSignal, onAbort?: () => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const abort = () => {
      onAbort?.();
      reject(signal.reason instanceof Error ? signal.reason : new Error('aborted'));
    };
    if (signal.aborted) return abort();
    signal.addEventListener('abort', abort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', abort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', abort);
        reject(error instanceof Error ? error : new Error('storage call failed'));
      },
    );
  });
}

/** S3 API client for Cloudflare R2 (production) and Garage (development). */
export class S3ObjectStorage extends ObjectStorage {
  readonly configured = true;
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly timeouts: StorageTimeouts;
  /** Set once the bucket was seen to exist; only success is remembered. */
  private bucketVerified = false;

  constructor(config: StorageConfig, timeouts: Partial<StorageTimeouts> = {}) {
    super();
    this.bucket = config.filesBucket;
    this.timeouts = { ...DEFAULT_STORAGE_TIMEOUTS, ...timeouts };
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      // Path-style URLs (`<endpoint>/<bucket>/<key>`) work on R2 and Garage alike.
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      },
      // Since early 2025 the SDK adds CRC32 checksums by default. R2 and Garage
      // do not support them on presigned uploads, so only send them when an
      // operation requires one (checked with Garage: no checksum query params).
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      // Fail fast: connecting may take 5 s, and a socket that is silent for
      // 15 s is dead. The per-call budgets above cover the total time.
      requestHandler: { connectionTimeout: 5_000, socketTimeout: 15_000 },
      maxAttempts: 2,
    });
  }

  async presignUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<PresignedRequest> {
    const expiresAt = new Date(Date.now() + options.expiresInSeconds * 1000);
    const url = await getSignedUrl(
      this.client,
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ContentType: options.contentType,
        ContentLength: options.contentLength,
      }),
      // Sign both as headers: another type or a body of another size is refused
      // with 403. The browser sets Content-Length itself from the body.
      {
        expiresIn: options.expiresInSeconds,
        signableHeaders: new Set(['content-type', 'content-length']),
      },
    );
    return { url, method: 'PUT', headers: { 'Content-Type': options.contentType }, expiresAt };
  }

  async presignDownload(
    key: string,
    options: { expiresInSeconds: number; contentDisposition?: string },
  ): Promise<PresignedRequest> {
    const expiresAt = new Date(Date.now() + options.expiresInSeconds * 1000);
    const url = await getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: key,
        ResponseContentDisposition: options.contentDisposition,
      }),
      { expiresIn: options.expiresInSeconds },
    );
    return { url, method: 'GET', headers: {}, expiresAt };
  }

  async head(key: string): Promise<StoredObject | null> {
    const signal = AbortSignal.timeout(this.timeouts.head);
    try {
      const result = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: signal,
      });
      if (result.ContentLength === undefined || result.ETag === undefined) {
        throw new StorageUnavailableError('head');
      }
      return { size: result.ContentLength, contentType: result.ContentType ?? null, etag: result.ETag };
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw error;
      if (!isNotFound(error)) throw new StorageUnavailableError('head', { cause: error });
    }
    // 404: the object is missing, or the whole bucket is (a HEAD answer has no
    // body to tell them apart). A missing bucket must not look like "not uploaded".
    await this.assertBucketExists();
    return null;
  }

  async read(key: string, options: { ifMatch: string; maxBytes: number }): Promise<Uint8Array | null> {
    const signal = AbortSignal.timeout(this.timeouts.read);
    let result;
    try {
      result = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key, IfMatch: options.ifMatch }),
        { abortSignal: signal },
      );
    } catch (error) {
      if (isNotFound(error)) return null;
      if (statusOf(error) === 412) throw new ObjectChangedError(key);
      throw new StorageUnavailableError('read', { cause: error });
    }
    const body = result.Body;
    if (result.ContentLength === undefined || result.ContentLength > options.maxBytes || !body) {
      // Release the connection before giving up.
      body?.transformToWebStream().cancel().catch(() => undefined);
      throw new StorageUnavailableError('read');
    }
    try {
      // The budget covers the body too: abort the stream if it stalls.
      const bytes = await abortable(body.transformToByteArray(), signal, () => {
        (body as { destroy?: () => void }).destroy?.();
      });
      if (bytes.length > options.maxBytes) throw new StorageUnavailableError('read');
      return bytes;
    } catch (error) {
      if (error instanceof StorageUnavailableError) throw error;
      throw new StorageUnavailableError('read body', { cause: error });
    }
  }

  async copy(
    sourceKey: string,
    targetKey: string,
    options: { ifMatch: string; contentType: string; contentDisposition: string },
  ): Promise<void> {
    try {
      await this.client.send(
        new CopyObjectCommand({
          Bucket: this.bucket,
          Key: targetKey,
          // Each path segment is encoded; the "/" separators stay.
          CopySource: `${this.bucket}/${sourceKey.split('/').map(encodeURIComponent).join('/')}`,
          CopySourceIfMatch: options.ifMatch,
          // REPLACE: the copy gets our checked type and file name, not whatever
          // the browser sent with the upload.
          MetadataDirective: 'REPLACE',
          ContentType: options.contentType,
          ContentDisposition: options.contentDisposition,
        }),
        { abortSignal: AbortSignal.timeout(this.timeouts.copy) },
      );
    } catch (error) {
      if (statusOf(error) === 412 || isNotFound(error)) throw new ObjectChangedError(sourceKey);
      throw new StorageUnavailableError('copy', { cause: error });
    }
  }

  async delete(key: string): Promise<void> {
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }), {
        abortSignal: AbortSignal.timeout(this.timeouts.delete),
      });
    } catch (error) {
      if (isNotFound(error)) return;
      throw new StorageUnavailableError('delete', { cause: error });
    }
  }

  /** Throws StorageUnavailableError when the bucket is missing or not accessible. */
  private async assertBucketExists(): Promise<void> {
    if (this.bucketVerified) return;
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }), {
        abortSignal: AbortSignal.timeout(this.timeouts.head),
      });
    } catch (error) {
      throw new StorageUnavailableError('head bucket', { cause: error });
    }
    this.bucketVerified = true;
  }
}
