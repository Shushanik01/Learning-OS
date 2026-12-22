import { createHash } from 'node:crypto';
import {
  ObjectChangedError,
  ObjectStorage,
  type PresignedRequest,
  StorageNotConfiguredError,
  StorageUnavailableError,
  type StoredObject,
} from '../../src/storage/object-storage.js';

type Operation = 'presignUpload' | 'presignDownload' | 'head' | 'read' | 'copy' | 'delete';

interface FakeObject {
  bytes: Uint8Array;
  contentType: string | null;
  contentDisposition: string | null;
  etag: string;
}

const etagOf = (bytes: Uint8Array) => `"${createHash('md5').update(bytes).digest('hex')}"`;

/**
 * In-memory ObjectStorage for tests. It behaves like S3/R2 where the app
 * relies on it (If-Match, idempotent delete, metadata on copy) and lets a test
 * play the browser (`put`), swap an object after it was checked, or make the
 * next call of an operation fail.
 *
 *   const storage = new FakeObjectStorage();
 *   Test.createTestingModule(...).overrideProvider(ObjectStorage).useValue(storage)
 */
export class FakeObjectStorage extends ObjectStorage {
  private isConfigured = true;
  get configured(): boolean {
    return this.isConfigured;
  }
  readonly objects = new Map<string, FakeObject>();
  /** Every call in order, e.g. `head pending/<id>`, for assertions. */
  readonly calls: string[] = [];
  /** contentLength of the last presignUpload call (the size the real storage would enforce). */
  lastPresignedLength: number | null = null;
  private readonly failures = new Map<Operation, Error[]>();
  /** Runs inside the next call of an operation, e.g. to replace an object mid-flight. */
  private readonly hooks = new Map<Operation, (() => void)[]>();
  private readonly gates = new Map<Operation, { reach: () => void; released: Promise<void> }[]>();
  private readonly afterFailures = new Map<Operation, Error[]>();
  private readonly afterGates = new Map<Operation, { reach: () => void; released: Promise<void> }[]>();

  /** The next call of `operation` throws `error` (default: StorageUnavailableError). Can be queued. */
  failNext(operation: Operation, error: Error = new StorageUnavailableError(operation)): void {
    this.failures.set(operation, [...(this.failures.get(operation) ?? []), error]);
  }

  /**
   * The next call of `operation` does its work and then throws `error` (default: StorageUnavailableError):
   * "storage did it, but the client saw an error" (a timeout after the object was copied, for example).
   */
  failAfterNext(operation: Operation, error: Error = new StorageUnavailableError(operation)): void {
    this.afterFailures.set(operation, [...(this.afterFailures.get(operation) ?? []), error]);
  }

  /** Runs `hook` at the start of the next call of `operation`. */
  beforeNext(operation: Operation, hook: () => void): void {
    this.hooks.set(operation, [...(this.hooks.get(operation) ?? []), hook]);
  }

  /**
   * Plays "STORAGE_* is not set": `configured` is false and every operation throws
   * StorageNotConfiguredError. `reset()` makes it configured again.
   */
  setConfigured(configured: boolean): void {
    this.isConfigured = configured;
  }

  /**
   * Makes the next call of `operation` wait, before it does anything, until
   * `release()` is called. `reached` resolves when the call arrived. Lets a
   * test run another request while the first one is in the middle of its work.
   */
  holdNext(operation: Operation): { reached: Promise<void>; release: () => void } {
    let release!: () => void;
    let reach!: () => void;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    this.gates.set(operation, [...(this.gates.get(operation) ?? []), { reach, released }]);
    return { reached, release };
  }

  /**
   * Like holdNext, but the call waits after it did its work (e.g. between the copy and the caller's next step).
   */
  holdAfterNext(operation: Operation): { reached: Promise<void>; release: () => void } {
    let release!: () => void;
    let reach!: () => void;
    const reached = new Promise<void>((resolve) => (reach = resolve));
    const released = new Promise<void>((resolve) => (release = resolve));
    this.afterGates.set(operation, [...(this.afterGates.get(operation) ?? []), { reach, released }]);
    return { reached, release };
  }

  /** What the browser does with a presigned PUT URL. */
  put(key: string, bytes: Uint8Array | string, contentType: string | null): void {
    const data = typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes;
    this.objects.set(key, { bytes: data, contentType, contentDisposition: null, etag: etagOf(data) });
  }

  reset(): void {
    this.objects.clear();
    this.calls.length = 0;
    this.lastPresignedLength = null;
    this.failures.clear();
    this.hooks.clear();
    for (const queue of this.gates.values()) for (const gate of queue) gate.reach();
    this.gates.clear();
    this.afterFailures.clear();
    for (const queue of this.afterGates.values()) for (const gate of queue) gate.reach();
    this.afterGates.clear();
    this.isConfigured = true;
  }

  private async enter(operation: Operation, key: string): Promise<void> {
    this.calls.push(`${operation} ${key}`);
    if (!this.isConfigured) throw new StorageNotConfiguredError();
    const gate = this.gates.get(operation)?.shift();
    if (gate) {
      gate.reach();
      await gate.released;
    }
    const hook = this.hooks.get(operation)?.shift();
    hook?.();
    const failure = this.failures.get(operation)?.shift();
    if (failure) throw failure;
  }

  /** The end of a successful operation: waits for holdAfterNext, then throws what failAfterNext queued. */
  private async leave(operation: Operation): Promise<void> {
    const gate = this.afterGates.get(operation)?.shift();
    if (gate) {
      gate.reach();
      await gate.released;
    }
    const failure = this.afterFailures.get(operation)?.shift();
    if (failure) throw failure;
  }

  async presignUpload(
    key: string,
    options: { contentType: string; contentLength: number; expiresInSeconds: number },
  ): Promise<PresignedRequest> {
    await this.enter('presignUpload', key);
    this.lastPresignedLength = options.contentLength;
    return {
      url: `https://fake-storage.test/upload/${key}?expires=${options.expiresInSeconds}`,
      method: 'PUT',
      headers: { 'Content-Type': options.contentType },
      expiresAt: new Date(Date.now() + options.expiresInSeconds * 1000),
    };
  }

  async presignDownload(
    key: string,
    options: { expiresInSeconds: number; contentDisposition?: string },
  ): Promise<PresignedRequest> {
    await this.enter('presignDownload', key);
    const disposition = options.contentDisposition
      ? `&disposition=${encodeURIComponent(options.contentDisposition)}`
      : '';
    return {
      url: `https://fake-storage.test/download/${key}?expires=${options.expiresInSeconds}${disposition}`,
      method: 'GET',
      headers: {},
      expiresAt: new Date(Date.now() + options.expiresInSeconds * 1000),
    };
  }

  async head(key: string): Promise<StoredObject | null> {
    await this.enter('head', key);
    const object = this.objects.get(key);
    await this.leave('head');
    return object
      ? { size: object.bytes.length, contentType: object.contentType, etag: object.etag }
      : null;
  }

  async read(key: string, options: { ifMatch: string; maxBytes: number }): Promise<Uint8Array | null> {
    await this.enter('read', key);
    const object = this.objects.get(key);
    if (!object) return null;
    if (object.etag !== options.ifMatch) throw new ObjectChangedError(key);
    if (object.bytes.length > options.maxBytes) {
      throw new StorageUnavailableError('read: object larger than allowed');
    }
    const bytes = object.bytes.slice();
    await this.leave('read');
    return bytes;
  }

  async copy(
    sourceKey: string,
    targetKey: string,
    options: { ifMatch: string; contentType: string; contentDisposition: string },
  ): Promise<void> {
    await this.enter('copy', `${sourceKey} -> ${targetKey}`);
    const source = this.objects.get(sourceKey);
    if (!source || source.etag !== options.ifMatch) throw new ObjectChangedError(sourceKey);
    this.objects.set(targetKey, {
      bytes: source.bytes.slice(),
      contentType: options.contentType,
      contentDisposition: options.contentDisposition,
      etag: source.etag,
    });
    await this.leave('copy');
  }

  async delete(key: string): Promise<void> {
    await this.enter('delete', key);
    this.objects.delete(key);
    await this.leave('delete');
  }
}
