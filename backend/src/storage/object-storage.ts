/**
 * Object storage as the rest of the backend sees it. Production uses
 * Cloudflare R2 and development uses Garage, both through the S3 API
 * (S3ObjectStorage). Tests use FakeObjectStorage (test/support). Business code
 * depends only on this class, so the provider can change (SRS addendum 4).
 *
 * Keys are created by the backend only: `pending/<uuid>` for uploads in
 * progress and `files/<uuid>.<ext>` for stored files.
 */

/** A URL the browser calls directly. It works until `expiresAt` and acts as a bearer token. */
export interface PresignedRequest {
  url: string;
  method: 'PUT' | 'GET';
  /** Headers the browser must send exactly as given: they are part of the signature. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObject {
  size: number;
  contentType: string | null;
  /** Identifies this version of the object; used for If-Match. */
  etag: string;
}

/**
 * The object is no longer the version that was checked (HTTP 412 on If-Match),
 * e.g. the browser uploaded again with the same URL. The caller must not use it.
 */
export class ObjectChangedError extends Error {
  constructor(key: string) {
    super(`Object ${key} changed since it was checked`);
    this.name = 'ObjectChangedError';
  }
}

/** Storage could not be reached or refused the credentials. Retrying later may work. */
export class StorageUnavailableError extends Error {
  /** Which call failed (e.g. "head", "copy"): safe to log, never contains keys, URLs or credentials. */
  readonly operation: string;

  constructor(operation: string, options?: { cause?: unknown }) {
    super(`Storage is unavailable (${operation})`, options);
    this.name = 'StorageUnavailableError';
    this.operation = operation;
  }
}

/** Storage is not configured (STORAGE_* variables are not set). */
export class StorageNotConfiguredError extends Error {
  constructor() {
    super('File storage is not configured');
    this.name = 'StorageNotConfiguredError';
  }
}

export abstract class ObjectStorage {
  /** True when real storage is configured; false for the not-configured stand-in. */
  abstract readonly configured: boolean;

  /**
   * A PUT URL whose signature includes Content-Type and Content-Length: another
   * type or a body of another size fails with 403. `headers` lists only what the
   * browser must set itself (Content-Type); the browser sets Content-Length from
   * the body, and scripts may not set it.
   */
  abstract presignUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<PresignedRequest>;

  /**
   * A GET URL. `contentDisposition` asks storage to send this header instead of
   * the stored one (works on S3 and Garage; on R2 it is unverified, so the
   * stored header set by `copy` is the baseline).
   */
  abstract presignDownload(
    key: string,
    options: { expiresInSeconds: number; contentDisposition?: string },
  ): Promise<PresignedRequest>;

  /** Size, type and ETag of the object, or null when it does not exist. */
  abstract head(key: string): Promise<StoredObject | null>;

  /**
   * The whole object, only if it is still the version with this ETag.
   * Returns null when the object does not exist.
   * @throws ObjectChangedError when the ETag no longer matches.
   * @throws StorageUnavailableError when the object is larger than maxBytes.
   */
  abstract read(key: string, options: { ifMatch: string; maxBytes: number }): Promise<Uint8Array | null>;

  /**
   * Server-side copy, only if the source is still the version with this ETag.
   * The copy gets the given Content-Type and Content-Disposition as stored
   * metadata (R2 documents both for CopyObject).
   * @throws ObjectChangedError when the source changed or disappeared.
   */
  abstract copy(
    sourceKey: string,
    targetKey: string,
    options: { ifMatch: string; contentType: string; contentDisposition: string },
  ): Promise<void>;

  /** Deletes the object. Deleting an object that does not exist succeeds. */
  abstract delete(key: string): Promise<void>;
}
