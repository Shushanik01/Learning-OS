import { createHash, randomBytes, randomUUID } from 'node:crypto';
import http from 'node:http';
import net from 'node:net';
import { inspect } from 'node:util';
import type { StorageConfig } from '../../src/config/env.js';
import {
  ObjectChangedError,
  StorageUnavailableError,
  type PresignedRequest,
} from '../../src/storage/object-storage.js';
import { S3ObjectStorage } from '../../src/storage/s3-object-storage.js';

/**
 * Integration tests for S3ObjectStorage against the local Garage
 * (`npm run storage:up`, then `npm run test:storage`). They use only the test
 * bucket, with random keys in the real shapes, and delete what they create.
 * Secrets are read from the environment and never printed.
 */

const PDF = 'application/pdf';

/** Garage answers an expired or incomplete signature with 400, S3 and R2 with 403. */
const REFUSED = [400, 403];

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is not set in backend/.env. Run "npm run storage:up" first.`);
  }
  return value;
}

const testBucket = requiredEnv('TEST_STORAGE_FILES_BUCKET');
if (!testBucket.endsWith('-test')) {
  throw new Error('TEST_STORAGE_FILES_BUCKET must end in "-test": these tests write to it.');
}
const appOrigin = requiredEnv('APP_ORIGIN');

const settings: StorageConfig = {
  endpoint: requiredEnv('STORAGE_ENDPOINT'),
  region: requiredEnv('STORAGE_REGION'),
  accessKeyId: requiredEnv('STORAGE_ACCESS_KEY_ID'),
  secretAccessKey: requiredEnv('STORAGE_SECRET_ACCESS_KEY'),
  filesBucket: testBucket,
};
if (settings.filesBucket === process.env.STORAGE_FILES_BUCKET) {
  throw new Error('The test bucket must differ from STORAGE_FILES_BUCKET (the development bucket).');
}

const storage = new S3ObjectStorage(settings);

/** Keys created by a test; removed in afterAll even when a test fails midway. */
const created = new Set<string>();

const pendingKey = () => {
  const key = `pending/${randomUUID()}`;
  created.add(key);
  return key;
};
const fileKey = (extension = 'pdf') => {
  const key = `files/${randomUUID()}.${extension}`;
  created.add(key);
  return key;
};

const bytesOf = (text: string) => new TextEncoder().encode(text);
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** Plays the browser: PUT with the presigned URL, exactly as the ticket says. */
async function browserPut(ticket: PresignedRequest, body: Uint8Array, headers = ticket.headers) {
  // Buffer: fetch's BodyInit does not accept Uint8Array<ArrayBufferLike> in these typings.
  return fetch(ticket.url, { method: ticket.method, headers, body: Buffer.from(body) });
}

/** Stores an object through a presigned PUT and checks that it worked. */
async function upload(key: string, body: Uint8Array, contentType = PDF) {
  const ticket = await storage.presignUpload(key, { contentType, contentLength: body.length, expiresInSeconds: 60 });
  const response = await browserPut(ticket, body);
  expect(response.status).toBe(200);
}

async function download(ticket: PresignedRequest, headers: Record<string, string> = {}) {
  return fetch(ticket.url, { method: 'GET', headers });
}

afterAll(async () => {
  await Promise.all([...created].map((key) => storage.delete(key).catch(() => undefined)));
});

describe('S3ObjectStorage against Garage', () => {
  it('reports itself as configured', () => {
    expect(storage.configured).toBe(true);
  });

  describe('presignUpload', () => {
    it('lets the browser PUT with the right Content-Type', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 14, expiresInSeconds: 60 });

      expect(ticket.method).toBe('PUT');
      expect(ticket.headers).toEqual({ 'Content-Type': PDF });
      const ttl = ticket.expiresAt.getTime() - Date.now();
      expect(ttl).toBeGreaterThan(55_000);
      expect(ttl).toBeLessThanOrEqual(60_000);

      const response = await browserPut(ticket, bytesOf('%PDF-1.4 hello'));
      expect(response.status).toBe(200);
      expect((await storage.head(key))?.size).toBe(14);
    });

    it('refuses a different Content-Type with 403 and stores nothing', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 7, expiresInSeconds: 60 });

      const response = await browserPut(ticket, bytesOf('payload'), { 'Content-Type': 'text/html' });
      expect(response.status).toBe(403);
      expect(await storage.head(key)).toBeNull();
    });

    it('refuses a request without a Content-Type', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 3, expiresInSeconds: 60 });

      // fetch would add "text/plain;charset=UTF-8" for a string body, so send bytes with no type.
      const response = await fetch(ticket.url, { method: 'PUT', body: new Uint8Array([1, 2, 3]) });
      expect(REFUSED).toContain(response.status);
      expect(await storage.head(key)).toBeNull();
    });

    it('signs Content-Type and adds no checksum parameters', async () => {
      const ticket = await storage.presignUpload(pendingKey(), { contentType: PDF, contentLength: 100, expiresInSeconds: 60 });
      const url = new URL(ticket.url);

      expect(url.origin).toBe(new URL(settings.endpoint).origin);
      expect(url.pathname.startsWith(`/${testBucket}/pending/`)).toBe(true);
      expect(url.searchParams.get('X-Amz-SignedHeaders')?.split(';')).toContain('content-type');
      expect(url.searchParams.get('X-Amz-Expires')).toBe('60');
      const names = [...url.searchParams.keys()].map((name) => name.toLowerCase());
      expect(names.filter((name) => name.includes('checksum'))).toEqual([]);
      expect(names).not.toContain('x-amz-sdk-checksum-algorithm');
    });

    it('signs Content-Length: the exact size works, a shorter or longer body gets 403', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 10, expiresInSeconds: 60 });

      // The browser is told only about Content-Type; it sets Content-Length from the body.
      expect(ticket.headers).toEqual({ 'Content-Type': PDF });
      expect(new URL(ticket.url).searchParams.get('X-Amz-SignedHeaders')?.split(';')).toContain('content-length');

      const shorter = await browserPut(ticket, bytesOf('123456789'));
      expect(shorter.status).toBe(403);
      const longer = await browserPut(ticket, bytesOf('12345678901'));
      expect(longer.status).toBe(403);
      expect(await storage.head(key)).toBeNull();

      const exact = await browserPut(ticket, bytesOf('1234567890'));
      expect(exact.status).toBe(200);
      expect((await storage.head(key))?.size).toBe(10);
    });

    it('signs an empty body and a large declared length', async () => {
      const empty = pendingKey();
      const ticket = await storage.presignUpload(empty, { contentType: PDF, contentLength: 0, expiresInSeconds: 60 });
      expect((await browserPut(ticket, new Uint8Array())).status).toBe(200);
      expect((await browserPut(ticket, bytesOf('x'))).status).toBe(403);

      const big = pendingKey();
      const bigTicket = await storage.presignUpload(big, { contentType: PDF, contentLength: 26_214_400, expiresInSeconds: 60 });
      expect((await browserPut(bigTicket, bytesOf('far too short'))).status).toBe(403);
    });

    it('stops working after the URL expires', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 4, expiresInSeconds: 1 });
      await new Promise((resolve) => setTimeout(resolve, 2_500));

      const response = await browserPut(ticket, bytesOf('late'));
      expect(REFUSED).toContain(response.status);
      expect(await storage.head(key)).toBeNull();
    });
  });

  describe('head', () => {
    it('returns size, type and the ETag of an existing object', async () => {
      const key = pendingKey();
      const body = bytesOf('%PDF-1.4 some bytes');
      await upload(key, body);

      const head = await storage.head(key);
      expect(head).not.toBeNull();
      expect(head?.size).toBe(body.length);
      expect(head?.contentType).toBe(PDF);
      expect(head?.etag).toMatch(/^"?[0-9a-f]+"?$/);
    });

    it('returns null for a missing object', async () => {
      expect(await storage.head(pendingKey())).toBeNull();
      expect(await storage.head(fileKey('docx'))).toBeNull();
    });

    it('tells a changed object apart by its ETag', async () => {
      const key = pendingKey();
      await upload(key, bytesOf('first version'));
      const first = await storage.head(key);
      await upload(key, bytesOf('second version'));
      const second = await storage.head(key);

      expect(first?.etag).toBeDefined();
      expect(second?.etag).not.toBe(first?.etag);
    });
  });

  describe('read', () => {
    it('returns the bytes when the ETag matches', async () => {
      const key = pendingKey();
      const body = randomBytes(2_000);
      await upload(key, body);
      const head = await storage.head(key);

      const bytes = await storage.read(key, { ifMatch: head!.etag, maxBytes: 10_000 });
      expect(bytes).not.toBeNull();
      expect(Buffer.compare(Buffer.from(bytes!), Buffer.from(body))).toBe(0);
    });

    it('throws ObjectChangedError when the object changed after head', async () => {
      const key = pendingKey();
      await upload(key, bytesOf('checked version'));
      const head = await storage.head(key);
      await upload(key, bytesOf('swapped version'));

      await expect(storage.read(key, { ifMatch: head!.etag, maxBytes: 10_000 })).rejects.toBeInstanceOf(
        ObjectChangedError,
      );
    });

    it('returns null for a missing object', async () => {
      expect(await storage.read(pendingKey(), { ifMatch: '"abc"', maxBytes: 10_000 })).toBeNull();
    });

    it('refuses an object larger than maxBytes', async () => {
      const key = pendingKey();
      await upload(key, randomBytes(2_000));
      const head = await storage.head(key);

      await expect(storage.read(key, { ifMatch: head!.etag, maxBytes: 1_999 })).rejects.toBeInstanceOf(
        StorageUnavailableError,
      );
      // Exactly maxBytes is fine.
      const bytes = await storage.read(key, { ifMatch: head!.etag, maxBytes: 2_000 });
      expect(bytes?.length).toBe(2_000);
    });

    it('reads an empty object', async () => {
      const key = pendingKey();
      await upload(key, new Uint8Array());
      const head = await storage.head(key);
      expect(head?.size).toBe(0);
      const bytes = await storage.read(key, { ifMatch: head!.etag, maxBytes: 100 });
      expect(bytes?.length).toBe(0);
    });
  });

  describe('copy', () => {
    const disposition = `attachment; filename="notes.pdf"; filename*=UTF-8''notes.pdf`;

    it('copies with the given Content-Type and Content-Disposition (metadata REPLACE)', async () => {
      const source = pendingKey();
      const target = fileKey('pdf');
      const body = randomBytes(1_000);
      // The browser may send any type; the copy must carry the checked one.
      await upload(source, body, 'application/octet-stream');
      const head = await storage.head(source);
      expect(head?.contentType).toBe('application/octet-stream');

      await storage.copy(source, target, { ifMatch: head!.etag, contentType: PDF, contentDisposition: disposition });

      const copied = await storage.head(target);
      expect(copied?.size).toBe(1_000);
      expect(copied?.contentType).toBe(PDF);

      // Visible to a browser through a plain download URL.
      const response = await download(await storage.presignDownload(target, { expiresInSeconds: 60 }));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(PDF);
      expect(response.headers.get('content-disposition')).toBe(disposition);
      expect(Buffer.compare(Buffer.from(await response.arrayBuffer()), Buffer.from(body))).toBe(0);

      // The source stays until the caller deletes it.
      expect(await storage.head(source)).not.toBeNull();
    });

    it('keeps a non-ASCII file name in the stored Content-Disposition', async () => {
      const source = pendingKey();
      const target = fileKey('docx');
      await upload(source, bytesOf('x'), 'application/octet-stream');
      const head = await storage.head(source);
      const value = `attachment; filename="file.docx"; filename*=UTF-8''%D5%B6%D5%B8%D5%BF%D5%A5%D6%80.docx`;

      await storage.copy(source, target, { ifMatch: head!.etag, contentType: 'application/msword', contentDisposition: value });

      const response = await download(await storage.presignDownload(target, { expiresInSeconds: 60 }));
      expect(response.headers.get('content-disposition')).toBe(value);
      expect(response.headers.get('content-type')).toBe('application/msword');
      await response.arrayBuffer();
    });

    it('throws ObjectChangedError with a stale ETag and creates nothing', async () => {
      const source = pendingKey();
      const target = fileKey('pdf');
      await upload(source, bytesOf('checked'));
      const head = await storage.head(source);
      await upload(source, bytesOf('replaced by the browser'));

      await expect(
        storage.copy(source, target, { ifMatch: head!.etag, contentType: PDF, contentDisposition: disposition }),
      ).rejects.toBeInstanceOf(ObjectChangedError);
      expect(await storage.head(target)).toBeNull();
    });

    it('throws ObjectChangedError when the source is missing', async () => {
      const target = fileKey('pdf');
      await expect(
        storage.copy(pendingKey(), target, { ifMatch: '"abc"', contentType: PDF, contentDisposition: disposition }),
      ).rejects.toBeInstanceOf(ObjectChangedError);
      expect(await storage.head(target)).toBeNull();
    });
  });

  describe('presignDownload', () => {
    it('answers with the stored headers when no disposition is requested', async () => {
      const key = fileKey('pdf');
      const body = bytesOf('%PDF-1.4 plain download');
      await upload(key, body);

      const ticket = await storage.presignDownload(key, { expiresInSeconds: 60 });
      expect(ticket.method).toBe('GET');
      expect(ticket.headers).toEqual({});
      expect(ticket.expiresAt.getTime() - Date.now()).toBeGreaterThan(55_000);
      expect(new URL(ticket.url).searchParams.has('response-content-disposition')).toBe(false);

      const response = await download(ticket);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(PDF);
      expect(response.headers.get('content-disposition')).toBeNull();
      expect(await response.text()).toBe('%PDF-1.4 plain download');
    });

    it('asks storage to send the given Content-Disposition', async () => {
      const key = fileKey('pdf');
      await upload(key, bytesOf('%PDF-1.4 named download'));
      const value = `inline; filename="my notes.pdf"; filename*=UTF-8''my%20notes.pdf`;

      const response = await download(
        await storage.presignDownload(key, { expiresInSeconds: 60, contentDisposition: value }),
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('content-disposition')).toBe(value);
      await response.arrayBuffer();
    });

    it('overrides the stored Content-Disposition', async () => {
      const source = pendingKey();
      const target = fileKey('pdf');
      await upload(source, bytesOf('%PDF-1.4 x'));
      const head = await storage.head(source);
      await storage.copy(source, target, {
        ifMatch: head!.etag,
        contentType: PDF,
        contentDisposition: 'attachment; filename="stored.pdf"',
      });

      const response = await download(
        await storage.presignDownload(target, { expiresInSeconds: 60, contentDisposition: 'inline; filename="asked.pdf"' }),
      );
      expect(response.headers.get('content-disposition')).toBe('inline; filename="asked.pdf"');
      await response.arrayBuffer();
    });

    it('supports Range requests (206) for PDF viewers', async () => {
      const key = fileKey('pdf');
      const body = Uint8Array.from({ length: 1_000 }, (_, i) => i % 251);
      await upload(key, body);
      const ticket = await storage.presignDownload(key, { expiresInSeconds: 60 });

      const response = await download(ticket, { Range: 'bytes=100-199' });
      expect(response.status).toBe(206);
      expect(response.headers.get('content-range')).toBe('bytes 100-199/1000');
      const part = new Uint8Array(await response.arrayBuffer());
      expect(part.length).toBe(100);
      expect(Buffer.compare(Buffer.from(part), Buffer.from(body.subarray(100, 200)))).toBe(0);
    });

    it('answers 404 for a missing object and refuses an expired URL', async () => {
      const missing = await download(await storage.presignDownload(fileKey('pdf'), { expiresInSeconds: 60 }));
      expect(missing.status).toBe(404);
      await missing.arrayBuffer();

      const key = fileKey('pdf');
      await upload(key, bytesOf('%PDF-1.4 y'));
      const ticket = await storage.presignDownload(key, { expiresInSeconds: 1 });
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      const expired = await download(ticket);
      expect(REFUSED).toContain(expired.status);
      await expired.arrayBuffer();
    });
  });

  describe('CORS (browser uploads and downloads from the app origin)', () => {
    const preflight = (url: string, origin: string, method: string, requestHeaders: string) =>
      fetch(url, {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': method,
          'Access-Control-Request-Headers': requestHeaders,
        },
      });

    it('allows a PUT preflight from APP_ORIGIN', async () => {
      const ticket = await storage.presignUpload(pendingKey(), { contentType: PDF, contentLength: 100, expiresInSeconds: 60 });

      const response = await preflight(ticket.url, appOrigin, 'PUT', 'content-type');
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(appOrigin);
      expect(response.headers.get('access-control-allow-methods')?.toUpperCase()).toContain('PUT');
      expect(response.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('content-type');
    });

    it('allows a GET preflight with Range from APP_ORIGIN', async () => {
      const ticket = await storage.presignDownload(fileKey('pdf'), { expiresInSeconds: 60 });

      const response = await preflight(ticket.url, appOrigin, 'GET', 'range');
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(appOrigin);
    });

    it('refuses a preflight from a foreign origin', async () => {
      const ticket = await storage.presignUpload(pendingKey(), { contentType: PDF, contentLength: 100, expiresInSeconds: 60 });

      const response = await preflight(ticket.url, 'https://evil.example', 'PUT', 'content-type');
      expect(response.status).toBe(403);
      // (An error answer may carry a generic CORS header; without a 2xx preflight the browser stops anyway.)
      expect(response.headers.get('access-control-allow-methods')).toBeNull();
    });

    it('sends the CORS headers on a real PUT from APP_ORIGIN', async () => {
      const key = pendingKey();
      const ticket = await storage.presignUpload(key, { contentType: PDF, contentLength: 13, expiresInSeconds: 60 });

      const response = await fetch(ticket.url, {
        method: 'PUT',
        headers: { ...ticket.headers, Origin: appOrigin },
        body: bytesOf('%PDF-1.4 cors'),
      });
      expect(response.status).toBe(200);
      expect(response.headers.get('access-control-allow-origin')).toBe(appOrigin);
    });
  });

  describe('delete', () => {
    it('deletes an existing object', async () => {
      const key = pendingKey();
      await upload(key, bytesOf('to be removed'));
      expect(await storage.head(key)).not.toBeNull();

      await storage.delete(key);
      expect(await storage.head(key)).toBeNull();
    });

    it('succeeds for a missing object, also when repeated', async () => {
      const key = pendingKey();
      await expect(storage.delete(key)).resolves.toBeUndefined();
      await expect(storage.delete(key)).resolves.toBeUndefined();
    });
  });

  describe('flow: upload, check, copy, download', () => {
    it('round-trips about 5 MB unchanged', async () => {
      const source = pendingKey();
      const target = fileKey('pdf');
      const body = randomBytes(5 * 1024 * 1024 + 123);
      const digest = sha256(body);

      await upload(source, body);
      const head = await storage.head(source);
      expect(head?.size).toBe(body.length);

      const read = await storage.read(source, { ifMatch: head!.etag, maxBytes: 26_214_400 });
      expect(read?.length).toBe(body.length);
      expect(sha256(read!)).toBe(digest);

      await storage.copy(source, target, {
        ifMatch: head!.etag,
        contentType: PDF,
        contentDisposition: 'attachment; filename="big.pdf"',
      });
      await storage.delete(source);
      expect(await storage.head(source)).toBeNull();

      const response = await download(await storage.presignDownload(target, { expiresInSeconds: 60 }));
      expect(response.status).toBe(200);
      expect(Number(response.headers.get('content-length'))).toBe(body.length);
      expect(sha256(new Uint8Array(await response.arrayBuffer()))).toBe(digest);

      await storage.delete(target);
      expect(await storage.head(target)).toBeNull();
    });
  });

  describe('keys with special characters', () => {
    it('copies from and to keys that need URL encoding', async () => {
      // The app only creates uuid keys; this guards the CopySource encoding.
      const source = `pending/${randomUUID()} (1)+&;=%20é.bin`;
      created.add(source);
      const target = `files/${randomUUID()} (2)+é.pdf`;
      created.add(target);
      await upload(source, bytesOf('%PDF-1.4 special'));
      const head = await storage.head(source);

      await storage.copy(source, target, { ifMatch: head!.etag, contentType: PDF, contentDisposition: 'attachment' });

      expect((await storage.head(target))?.size).toBe(16);
      await storage.delete(source);
      await storage.delete(target);
      expect(await storage.head(target)).toBeNull();
    });
  });

  describe('missing bucket', () => {
    it('head reports an unavailable storage instead of "not uploaded"', async () => {
      const missing = new S3ObjectStorage({ ...settings, filesBucket: `missing-${randomUUID().slice(0, 8)}-test` });

      const error = await missing.head(`pending/${randomUUID()}`).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(StorageUnavailableError);
      expect((error as StorageUnavailableError).operation).toBe('head bucket');
      // Not remembered as fine: the second call fails again.
      await expect(missing.head(`pending/${randomUUID()}`)).rejects.toBeInstanceOf(StorageUnavailableError);
    });

    it('read, copy and delete do not treat it as a missing object', async () => {
      const missing = new S3ObjectStorage({ ...settings, filesBucket: `missing-${randomUUID().slice(0, 8)}-test` });
      const key = `pending/${randomUUID()}`;

      await expect(missing.read(key, { ifMatch: '"a"', maxBytes: 10 })).rejects.toBeInstanceOf(StorageUnavailableError);
      await expect(missing.delete(key)).rejects.toBeInstanceOf(StorageUnavailableError);
      await expect(
        missing.copy(key, `files/${randomUUID()}.pdf`, { ifMatch: '"a"', contentType: PDF, contentDisposition: 'attachment' }),
      ).rejects.toSatisfy((e: unknown) => e instanceof StorageUnavailableError || e instanceof ObjectChangedError);
    });

    it('an existing bucket with a missing key still gives null, and the bucket check is remembered', async () => {
      const fresh = new S3ObjectStorage(settings);
      expect(await fresh.head(`pending/${randomUUID()}`)).toBeNull();
      expect(await fresh.head(`pending/${randomUUID()}`)).toBeNull();
    });
  });

  describe('unreachable storage', () => {
    const fakeKeyId = 'GKleaktest0123456789abcdef';
    const fakeSecret = 'leaktest-secret-0123456789abcdef0123456789';

    /** Everything a log line could print about the error, including the cause chain. */
    const dump = (error: unknown) => inspect(error, { depth: null });

    it('refuses connections with StorageUnavailableError and leaks no credentials', async () => {
      // Port 1 refuses connections at once.
      const broken = new S3ObjectStorage({
        endpoint: 'http://127.0.0.1:1',
        region: settings.region,
        accessKeyId: fakeKeyId,
        secretAccessKey: fakeSecret,
        filesBucket: testBucket,
      });
      for (const call of [
        () => broken.head(`pending/${randomUUID()}`),
        () => broken.delete(`pending/${randomUUID()}`),
        () => broken.read(`pending/${randomUUID()}`, { ifMatch: '"a"', maxBytes: 10 }),
        () => broken.copy(`pending/${randomUUID()}`, `files/${randomUUID()}.pdf`, { ifMatch: '"a"', contentType: PDF, contentDisposition: 'attachment' }),
      ]) {
        const error = await call().catch((e: unknown) => e);
        expect(error).toBeInstanceOf(StorageUnavailableError);
        expect(dump(error)).not.toContain(fakeSecret);
        expect(dump(error)).not.toContain(fakeKeyId);
      }
    });

    it('reports StorageUnavailableError for wrong credentials and leaks neither key', async () => {
      const wrong = new S3ObjectStorage({ ...settings, secretAccessKey: fakeSecret });
      const error = await wrong.head(`pending/${randomUUID()}`).catch((e: unknown) => e);

      expect(error).toBeInstanceOf(StorageUnavailableError);
      expect(dump(error)).not.toContain(fakeSecret);
      expect(dump(error)).not.toContain(settings.accessKeyId);
      expect(dump(error)).not.toContain(settings.secretAccessKey);
    });

    describe('a server that never answers', () => {
      const BUDGET = 400;
      const SLACK = 3_000;
      const sockets = new Set<net.Socket>();
      let silent: net.Server;
      let stalling: http.Server;
      let silentPort: number;
      let stallingPort: number;

      const listen = (server: net.Server) =>
        new Promise<number>((resolve) => {
          server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
        });

      beforeAll(async () => {
        // Accepts connections, reads the request and never answers.
        silent = net.createServer((socket) => {
          sockets.add(socket);
          socket.on('data', () => undefined);
          socket.on('error', () => undefined);
          socket.on('close', () => sockets.delete(socket));
        });
        // Answers 200 with headers and a part of the body, then goes silent.
        stalling = http.createServer((_request, response) => {
          response.writeHead(200, { 'Content-Length': 1000, ETag: '"abc"', 'Content-Type': PDF });
          response.write(Buffer.alloc(100));
        });
        stalling.on('connection', (socket) => {
          sockets.add(socket);
          socket.on('error', () => undefined);
          socket.on('close', () => sockets.delete(socket));
        });
        silentPort = await listen(silent);
        stallingPort = await listen(stalling);
      });

      afterAll(async () => {
        for (const socket of sockets) socket.destroy();
        await Promise.all([silent, stalling].map((server) => new Promise((resolve) => server.close(resolve))));
      });

      const storageAt = (port: number) =>
        new S3ObjectStorage(
          { ...settings, endpoint: `http://127.0.0.1:${port}` },
          { head: BUDGET, delete: BUDGET, copy: BUDGET, read: BUDGET },
        );

      const expectTimeout = async (call: () => Promise<unknown>, operation: string) => {
        const started = Date.now();
        const error = await call().then(
          () => undefined,
          (e: unknown) => e,
        );
        const elapsed = Date.now() - started;

        expect(error).toBeInstanceOf(StorageUnavailableError);
        expect((error as StorageUnavailableError).operation).toBe(operation);
        expect(elapsed).toBeGreaterThanOrEqual(BUDGET - 50);
        expect(elapsed).toBeLessThan(BUDGET + SLACK);
      };

      it('head, read, copy and delete give up within their budget', async () => {
        const storageUnderTest = storageAt(silentPort);
        await expectTimeout(() => storageUnderTest.head(`pending/${randomUUID()}`), 'head');
        await expectTimeout(
          () => storageUnderTest.read(`pending/${randomUUID()}`, { ifMatch: '"a"', maxBytes: 10 }),
          'read',
        );
        await expectTimeout(
          () =>
            storageUnderTest.copy(`pending/${randomUUID()}`, `files/${randomUUID()}.pdf`, {
              ifMatch: '"a"',
              contentType: PDF,
              contentDisposition: 'attachment',
            }),
          'copy',
        );
        await expectTimeout(() => storageUnderTest.delete(`pending/${randomUUID()}`), 'delete');
      });

      it('read gives up when the body stalls after the headers', async () => {
        const storageUnderTest = storageAt(stallingPort);
        await expectTimeout(
          () => storageUnderTest.read(`pending/${randomUUID()}`, { ifMatch: '"abc"', maxBytes: 10_000 }),
          'read body',
        );
      });
    });
  });
});
