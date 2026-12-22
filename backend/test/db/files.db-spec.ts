import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import {
  FILE_KINDS,
  type FileKind,
  fileKeyFor,
  MAX_FILE_BYTES,
  pendingKeyFor,
  STORAGE_QUOTA_BYTES,
} from '../../src/files/file-types.js';
import {
  LEASE_SECONDS,
  SWEEP_INTERVAL_MS,
  StorageDeletionService,
} from '../../src/files/storage-deletion.service.js';
import { ActivityService } from '../../src/activity/activity.service.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { ObjectStorage, StorageUnavailableError } from '../../src/storage/object-storage.js';
import { FakeObjectStorage } from '../support/fake-object-storage.js';
import { buildPdf, sampleDoc, sampleDocx, samplePdf } from '../support/file-fixtures.js';
import { errorOf, truncateAll } from './helpers.js';

type Parent = 'notes' | 'resources';
const PARENTS: Parent[] = ['notes', 'resources'];

const SAMPLES: Record<FileKind, () => Uint8Array> = { pdf: samplePdf, doc: sampleDoc, docx: sampleDocx };
const MIME = (kind: FileKind) => FILE_KINDS[kind].mimeType;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('Files API on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let deletions: StorageDeletionService;
  const storage = new FakeObjectStorage();

  const http = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      // These tests are about the files routes, not about signing in.
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(ObjectStorage)
      .useValue(storage)
      .compile();
    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: 'http://localhost:5173' });
    await app.init();
    finalizeHttp(app);
    prisma = app.get(PrismaService);
    deletions = app.get(StorageDeletionService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    storage.reset();
    // The throttled background sweep must not run behind the tests' backs: pretend it just ran.
    deletions.clock = () => 1_000_000;
    deletions.lastSweepAt = 1_000_000;
  });

  // ------------------------------------------------------------ helpers

  const createParent = async (parent: Parent, title = 'My parent'): Promise<string> =>
    parent === 'notes'
      ? (await prisma.note.create({ data: { title } })).id
      : (await prisma.resource.create({ data: { title } })).id;

  const filesUrl = (parent: Parent, parentId: string) => `/api/${parent}/${parentId}/files`;
  const completeUrl = (parent: Parent, parentId: string, uploadId: string) =>
    `${filesUrl(parent, parentId)}/uploads/${uploadId}/complete`;
  const uploadUrl = (parent: Parent, parentId: string, uploadId: string) =>
    `${filesUrl(parent, parentId)}/uploads/${uploadId}`;

  const startBody = (kind: FileKind = 'pdf', extra: Record<string, unknown> = {}) => ({
    fileName: `report.${kind}`,
    fileSize: SAMPLES[kind]().length,
    contentType: MIME(kind),
    ...extra,
  });

  const start = (parent: Parent, parentId: string, body: Record<string, unknown>) =>
    http().post(`${filesUrl(parent, parentId)}/uploads`).send(body);

  /** Start an upload and play the browser's PUT. */
  async function uploaded(
    parent: Parent,
    parentId: string,
    options: { kind?: FileKind; fileName?: string; bytes?: Uint8Array; fileSize?: number; putType?: string } = {},
  ) {
    const kind = options.kind ?? 'pdf';
    const bytes = options.bytes ?? SAMPLES[kind]();
    const body = startBody(kind, {
      fileSize: options.fileSize ?? bytes.length,
      ...(options.fileName ? { fileName: options.fileName } : {}),
    });
    const res = await start(parent, parentId, body).expect(201);
    const uploadId = res.body.uploadId as string;
    const key = pendingKeyFor(uploadId);
    storage.put(key, bytes, options.putType ?? MIME(kind));
    return { uploadId, key, bytes, kind, ticket: res.body };
  }

  const complete = (parent: Parent, parentId: string, uploadId: string) =>
    http().post(completeUrl(parent, parentId, uploadId));

  const uploadRow = (id: string) => prisma.fileUpload.findUniqueOrThrow({ where: { id } });
  const outbox = () => prisma.storageDeletion.findMany({ orderBy: { objectKey: 'asc' } });
  /**
   * The outbox after everything that is due was processed. A deleted pending object keeps its row until the
   * upload URL is dead (a replayed PUT could bring the object back), so tests move the clock past that first.
   */
  const settled = async () => {
    await prisma.$executeRaw`UPDATE file_uploads SET created_at = created_at - interval '1 hour'`;
    await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
    await deletions.sweep({ limit: 100 });
    return outbox();
  };
  const sorted = (keys: string[]) => [...keys].sort((x, y) => (x < y ? -1 : 1));
  const outboxRow = (key: string) => prisma.storageDeletion.findUnique({ where: { objectKey: key } });
  const outboxKeys = async () => (await outbox()).map((row) => row.objectKey);
  const activity = (actionType: string) => prisma.activityLog.findMany({ where: { actionType } });

  const setClaim = (id: string, interval: string) =>
    prisma.$executeRawUnsafe(
      `UPDATE file_uploads SET status = 'VERIFYING', claimed_at = now() - interval '${interval}' WHERE id = '${id}'::uuid`,
    );
  const setExpired = (id: string) =>
    prisma.$executeRaw`UPDATE file_uploads SET expires_at = now() - interval '1 second' WHERE id = ${id}::uuid`;

  /** A finished file, made directly in the database (no storage involved). */
  async function addFile(parent: Parent, parentId: string, size = 1000, kind: FileKind = 'pdf') {
    const id = randomUUID();
    const data = {
      id,
      fileName: `file-${id.slice(0, 4)}.${kind}`,
      storageName: `${id}.${kind}`,
      filePath: `files/${id}.${kind}`,
      mimeType: MIME(kind),
      fileSize: BigInt(size),
      checksum: 'a'.repeat(64),
    };
    if (parent === 'notes') await prisma.noteFile.create({ data: { ...data, noteId: parentId } });
    else await prisma.resourceFile.create({ data: { ...data, resourceId: parentId } });
    return data;
  }

  /** Pending upload row with the key shape the database demands. */
  async function addUpload(
    parent: Parent,
    parentId: string,
    data: { status?: 'PENDING' | 'VERIFYING' | 'COMPLETED'; declaredSize?: number; expired?: boolean } = {},
  ) {
    const id = randomUUID();
    await prisma.fileUpload.create({
      data: {
        id,
        ...(parent === 'notes' ? { noteId: parentId } : { resourceId: parentId }),
        fileName: 'x.pdf',
        mimeType: MIME('pdf'),
        declaredSize: BigInt(data.declaredSize ?? 1000),
        pendingKey: pendingKeyFor(id),
        status: data.status ?? 'PENDING',
        claimedAt: data.status === 'VERIFYING' ? new Date() : null,
        completedAt: data.status === 'COMPLETED' ? new Date() : null,
        expiresAt: new Date(Date.now() + (data.expired ? -60_000 : 3_600_000)),
      },
    });
    return id;
  }

  // =======================================================================
  describe.each(PARENTS)('%s: start an upload', (parent) => {
    it('201: answers with a presigned PUT and records a PENDING upload', async () => {
      const parentId = await createParent(parent);
      const bytes = samplePdf();
      const res = await start(parent, parentId, startBody('pdf', { fileName: '  Report.PDF ' })).expect(201);

      expect(res.body).toEqual({
        uploadId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        upload: {
          url: expect.stringContaining(`pending/${res.body.uploadId}`),
          method: 'PUT',
          headers: { 'Content-Type': 'application/pdf' },
        },
        urlExpiresAt: expect.any(String),
        completeBy: expect.any(String),
      });
      const row = await uploadRow(res.body.uploadId);
      expect(row).toMatchObject({
        fileName: 'Report.PDF', // normalized: trimmed, spelling kept
        mimeType: 'application/pdf',
        declaredSize: BigInt(bytes.length),
        pendingKey: `pending/${res.body.uploadId}`,
        status: 'PENDING',
        claimedAt: null,
        ...(parent === 'notes' ? { noteId: parentId, resourceId: null } : { resourceId: parentId, noteId: null }),
      });
      // The URL works 10 minutes, completing is possible for an hour.
      const urlMs = new Date(res.body.urlExpiresAt).getTime() - Date.now();
      expect(urlMs).toBeGreaterThan(9 * 60_000);
      expect(urlMs).toBeLessThanOrEqual(10 * 60_000);
      const completeMs = new Date(res.body.completeBy).getTime() - Date.now();
      expect(completeMs).toBeGreaterThan(59 * 60_000);
      expect(completeMs).toBeLessThanOrEqual(60 * 60_000 + 5_000);
      expect(row.expiresAt.toISOString()).toBe(res.body.completeBy);
      expect(storage.calls).toEqual([`presignUpload pending/${res.body.uploadId}`]);
    });

    it.each([
      ['missing fileName', { fileSize: 10, contentType: 'application/pdf' }],
      ['an unknown key', { fileName: 'a.pdf', fileSize: 10, contentType: 'application/pdf', extra: 1 }],
      ['fileSize 0', { fileName: 'a.pdf', fileSize: 0, contentType: 'application/pdf' }],
      ['fileSize over 25 MB', { fileName: 'a.pdf', fileSize: MAX_FILE_BYTES + 1, contentType: 'application/pdf' }],
      ['a fractional fileSize', { fileName: 'a.pdf', fileSize: 10.5, contentType: 'application/pdf' }],
      ['a text fileSize', { fileName: 'a.pdf', fileSize: '10', contentType: 'application/pdf' }],
      ['an empty fileName', { fileName: '', fileSize: 10, contentType: 'application/pdf' }],
      ['a 1025-character fileName', { fileName: `${'a'.repeat(1021)}.pdf`, fileSize: 10, contentType: 'application/pdf' }],
    ])('400 VALIDATION_FAILED: %s', async (_label, body) => {
      const parentId = await createParent(parent);
      const res = await start(parent, parentId, body).expect(400);
      expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
      expect(await prisma.fileUpload.count()).toBe(0);
    });

    it('400 FILE_NAME_INVALID (not VALIDATION_FAILED) for a name of 256 to 1024 characters: normalizeFileName counts', async () => {
      const parentId = await createParent(parent);
      const res = await start(parent, parentId, startBody('pdf', { fileName: `${'a'.repeat(300)}.pdf` })).expect(400);
      expect(res.body).toMatchObject({ code: 'FILE_NAME_INVALID' });
      await start(parent, parentId, startBody('pdf', { fileName: `${'a'.repeat(251)}.pdf` })).expect(201);
    });

    it('accepts exactly 25 MB', async () => {
      const parentId = await createParent(parent);
      await start(parent, parentId, startBody('pdf', { fileSize: MAX_FILE_BYTES })).expect(201);
    });

    it.each(['a/b.pdf', 'a\\b.pdf', 'a\u0007b.pdf', '.pdf', 'a\u202Etxt.pdf', 'a.pdf/', 'a.pdf\u202E'])(
      '400 FILE_NAME_INVALID: %j',
      async (fileName) => {
        const parentId = await createParent(parent);
        const res = await start(parent, parentId, startBody('pdf', { fileName })).expect(400);
        expect(res.body).toMatchObject({ code: 'FILE_NAME_INVALID' });
        expect(res.body.message).toEqual(expect.any(String));
        expect(await prisma.fileUpload.count()).toBe(0);
      },
    );

    it.each(['notes.txt', 'archive.zip', 'noextension', 'photo.png', 'notes.exe'])(
      '400 FILE_TYPE_NOT_ALLOWED: extension of %j',
      async (fileName) => {
        const parentId = await createParent(parent);
        const res = await start(parent, parentId, startBody('pdf', { fileName })).expect(400);
        expect(res.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
        expect(await prisma.fileUpload.count()).toBe(0);
      },
    );

    it.each([
      ['report.pdf', 'application/msword'],
      ['report.doc', 'application/pdf'],
      ['report.docx', 'application/octet-stream'],
      ['report.pdf', 'APPLICATION/PDF'],
    ])('400 FILE_TYPE_NOT_ALLOWED: %s with contentType %s', async (fileName, contentType) => {
      const parentId = await createParent(parent);
      const res = await start(parent, parentId, startBody('pdf', { fileName, contentType })).expect(400);
      expect(res.body).toMatchObject({ code: 'FILE_TYPE_NOT_ALLOWED' });
    });

    it('accepts the extension in any case', async () => {
      const parentId = await createParent(parent);
      await start(parent, parentId, startBody('docx', { fileName: 'Thesis.DocX' })).expect(201);
    });

    it('404 NOT_FOUND: the parent does not exist', async () => {
      const res = await start(parent, randomUUID(), startBody()).expect(404);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
      expect(await prisma.fileUpload.count()).toBe(0);
    });

    it('404: the id belongs to the other kind of parent', async () => {
      const otherId = await createParent(parent === 'notes' ? 'resources' : 'notes');
      await start(parent, otherId, startBody()).expect(404);
    });

    it('503 STORAGE_NOT_CONFIGURED: and no upload row is left', async () => {
      const parentId = await createParent(parent);
      storage.setConfigured(false);
      const res = await start(parent, parentId, startBody()).expect(503);
      expect(res.body).toMatchObject({ statusCode: 503, code: 'STORAGE_NOT_CONFIGURED' });
      expect(await prisma.fileUpload.count()).toBe(0);
    });

    it('503 STORAGE_UNAVAILABLE: presigning failed, the transaction rolled back', async () => {
      const parentId = await createParent(parent);
      storage.failNext('presignUpload');
      const res = await start(parent, parentId, startBody()).expect(503);
      expect(res.body).toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
      expect(await prisma.fileUpload.count()).toBe(0);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: quota', (parent) => {
    // 305 files of 25 MB = 7 995 392 000 bytes: 4 608 000 bytes (4.6 MB) below the 8 GB limit.
    const FULL_FILES = 305;
    const FREE = STORAGE_QUOTA_BYTES - FULL_FILES * MAX_FILE_BYTES;

    async function fillStorage(parentId: string, via: Parent = parent) {
      const rows = Array.from({ length: FULL_FILES }, () => {
        const id = randomUUID();
        return {
          id,
          fileName: 'big.pdf',
          storageName: `${id}.pdf`,
          filePath: `files/${id}.pdf`,
          mimeType: MIME('pdf'),
          fileSize: BigInt(MAX_FILE_BYTES),
          checksum: 'b'.repeat(64),
        };
      });
      if (via === 'notes') {
        await prisma.noteFile.createMany({ data: rows.map((row) => ({ ...row, noteId: parentId })) });
      } else {
        await prisma.resourceFile.createMany({ data: rows.map((row) => ({ ...row, resourceId: parentId })) });
      }
    }

    it('409 STORAGE_QUOTA_EXCEEDED once stored files would pass 8 GB; exactly 8 GB is allowed', async () => {
      const parentId = await createParent(parent);
      await fillStorage(parentId);
      expect(FREE).toBe(4_608_000);

      const res = await start(parent, parentId, startBody('pdf', { fileSize: FREE + 1 })).expect(409);
      expect(res.body).toMatchObject({
        statusCode: 409,
        code: 'STORAGE_QUOTA_EXCEEDED',
        message: 'File storage is almost full (8 GB limit). Delete files you no longer need.',
      });
      await start(parent, parentId, startBody('pdf', { fileSize: FREE })).expect(201);
      // Now the free space is used by the live pending upload.
      await start(parent, parentId, startBody('pdf', { fileSize: 1 })).expect(409);
    });

    it('counts the files of both kinds of parent together', async () => {
      const own = await createParent(parent);
      const other = await createParent(parent === 'notes' ? 'resources' : 'notes');
      await fillStorage(other, parent === 'notes' ? 'resources' : 'notes');
      await start(parent, own, startBody('pdf', { fileSize: FREE + 1 })).expect(409);
    });

    it('counts PENDING and VERIFYING uploads, but not expired or ended ones', async () => {
      const parentId = await createParent(parent);
      await fillStorage(parentId);

      const pending = await addUpload(parent, parentId, { declaredSize: FREE });
      await start(parent, parentId, startBody('pdf', { fileSize: 1 })).expect(409);

      await setExpired(pending);
      await start(parent, parentId, startBody('pdf', { fileSize: FREE })).expect(201); // expired one is not counted

      const verifying = await addUpload(parent, parentId, { status: 'VERIFYING', declaredSize: 1 });
      await start(parent, parentId, startBody('pdf', { fileSize: 1 })).expect(409); // the new upload took all
      await prisma.fileUpload.deleteMany({ where: { id: { not: verifying } } });
      await start(parent, parentId, startBody('pdf', { fileSize: FREE - 1 })).expect(201);
      for (const status of ['CANCELLED', 'REJECTED', 'EXPIRED'] as const) {
        await prisma.$executeRawUnsafe(`UPDATE file_uploads SET status = '${status}', claimed_at = NULL`);
      }
    });

    it('two starts at the same moment cannot both fit', async () => {
      const parentId = await createParent(parent);
      await fillStorage(parentId);
      const results = await Promise.all([
        start(parent, parentId, startBody('pdf', { fileSize: FREE - 1000 })),
        start(parent, parentId, startBody('pdf', { fileSize: FREE - 1000 })),
      ]);
      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([201, 409]);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: complete', (parent) => {
    describe.each(['pdf', 'doc', 'docx'] as FileKind[])('a valid %s', (kind) => {
      it('201: records the file, moves the object, queues and deletes the pending object', async () => {
        const parentId = await createParent(parent, 'Algorithms');
        const { uploadId, bytes, key } = await uploaded(parent, parentId, { kind, fileName: `Lecture 1.${kind}` });

        const res = await complete(parent, parentId, uploadId).expect(201);
        expect(res.body).toEqual({
          id: uploadId,
          fileName: `Lecture 1.${kind}`,
          kind,
          mimeType: MIME(kind),
          fileSize: bytes.length,
          checksum: sha256(bytes),
          uploadedAt: expect.any(String),
        });

        // The permanent object has the right type and download name; the pending one is gone.
        const target = fileKeyFor(uploadId, kind);
        const stored = storage.objects.get(target);
        expect(stored?.contentType).toBe(MIME(kind));
        expect(stored?.contentDisposition).toContain(kind === 'pdf' ? 'inline;' : 'attachment;');
        expect(stored?.contentDisposition).toContain(`Lecture 1.${kind}`);
        expect(storage.objects.has(key)).toBe(false);
        expect(await settled()).toEqual([]);

        // Database state.
        const upload = await uploadRow(uploadId);
        expect(upload).toMatchObject({ status: 'COMPLETED', claimedAt: null });
        expect(upload.completedAt).toBeInstanceOf(Date);
        const file =
          parent === 'notes'
            ? await prisma.noteFile.findUniqueOrThrow({ where: { id: uploadId } })
            : await prisma.resourceFile.findUniqueOrThrow({ where: { id: uploadId } });
        expect(file).toMatchObject({
          storageName: `${uploadId}.${kind}`,
          filePath: target,
          checksum: sha256(bytes),
          fileSize: BigInt(bytes.length),
        });

        // Activity.
        const [entry, ...rest] = await activity('FILE_UPLOADED');
        expect(rest).toEqual([]);
        expect(entry).toMatchObject({
          entityType: parent === 'notes' ? 'note_file' : 'resource_file',
          entityId: uploadId,
          description: `Uploaded "Lecture 1.${kind}" to ${parent === 'notes' ? 'note' : 'resource'} "Algorithms"`,
          metadata: { parentId, kind, fileSize: bytes.length },
        });

        // The parent counts it.
        const parentRes = await http().get(`/api/${parent}/${parentId}`).expect(200);
        expect(parentRes.body.fileCount).toBe(1);
      });
    });

    it('200: complete is idempotent, the same file comes back and storage is not used again', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const first = await complete(parent, parentId, uploadId).expect(201);
      const callsBefore = storage.calls.length;
      const second = await complete(parent, parentId, uploadId).expect(200);
      expect(second.body).toEqual(first.body);
      expect(storage.calls.length).toBe(callsBefore);
      expect(await activity('FILE_UPLOADED')).toHaveLength(1);
    });

    it('404 NOT_FOUND: unknown upload, and an upload of another parent', async () => {
      const parentId = await createParent(parent);
      const otherParent = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);

      const unknown = await complete(parent, parentId, randomUUID()).expect(404);
      expect(unknown.body).toMatchObject({ code: 'NOT_FOUND' });
      await complete(parent, otherParent, uploadId).expect(404);
      await complete(parent, randomUUID(), uploadId).expect(404);
      expect((await uploadRow(uploadId)).status).toBe('PENDING'); // untouched
    });

    it('409 UPLOAD_NOT_RECEIVED: the claim is released, and the same upload can be completed after the PUT', async () => {
      const parentId = await createParent(parent);
      const start201 = await start(parent, parentId, startBody()).expect(201);
      const uploadId = start201.body.uploadId as string;

      const res = await complete(parent, parentId, uploadId).expect(409);
      expect(res.body).toMatchObject({ statusCode: 409, code: 'UPLOAD_NOT_RECEIVED' });
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });

      storage.put(pendingKeyFor(uploadId), samplePdf(), MIME('pdf'));
      await complete(parent, parentId, uploadId).expect(201);
    });

    describe('422 FILE_REJECTED', () => {
      const cases: [string, (parentId: string) => ReturnType<typeof uploaded>][] = [
        ['content that is not a PDF', (parentId) => uploaded(parent, parentId, { bytes: new TextEncoder().encode('just text, no pdf here') })],
        [
          'a different size than declared',
          (parentId) => uploaded(parent, parentId, { bytes: samplePdf(), fileSize: samplePdf().length + 5 }),
        ],
        ['a different content type than declared', (parentId) => uploaded(parent, parentId, { putType: 'text/plain' })],
        [
          'a DOCX that is really a PDF',
          (parentId) => uploaded(parent, parentId, { kind: 'docx', bytes: samplePdf(), fileSize: samplePdf().length }),
        ],
      ];

      it.each(cases)('%s', async (_label, make) => {
        const parentId = await createParent(parent);
        const { uploadId, key } = await make(parentId);

        const res = await complete(parent, parentId, uploadId).expect(422);
        expect(res.body).toMatchObject({ statusCode: 422, code: 'FILE_REJECTED' });
        expect(res.body.message).toEqual(expect.any(String));

        const row = await uploadRow(uploadId);
        expect(row).toMatchObject({ status: 'REJECTED', claimedAt: null, rejectionReason: res.body.message });
        // The rejected object is deleted and nothing else exists for it.
        expect(storage.objects.has(key)).toBe(false);
        expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(false);
        expect(await settled()).toEqual([]);
        expect(await prisma.noteFile.count()).toBe(0);
        expect(await prisma.resourceFile.count()).toBe(0);

        // Asking again gives the same answer without touching storage.
        const callsBefore = storage.calls.length;
        const again = await complete(parent, parentId, uploadId).expect(422);
        expect(again.body.message).toBe(res.body.message);
        expect(storage.calls.length).toBe(callsBefore);
      });

      it('keeps the outbox row when storage cannot delete the rejected object', async () => {
        const parentId = await createParent(parent);
        const { uploadId, key } = await uploaded(parent, parentId, { bytes: new TextEncoder().encode('nope') });
        storage.failNext('delete');
        storage.failNext('delete'); // the pending object and the permanent copy are both queued
        await complete(parent, parentId, uploadId).expect(422);
        expect(await outboxKeys()).toEqual(sorted([key, fileKeyFor(uploadId, 'pdf')]));
        expect(await outboxRow(key)).toMatchObject({ reason: 'UPLOAD_REJECTED', attempts: 1 });
        expect(await outboxRow(fileKeyFor(uploadId, 'pdf'))).toMatchObject({ reason: 'ORPHANED_COPY', attempts: 1 });
      });
    });

    it('409 UPLOAD_CANCELLED', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      const res = await complete(parent, parentId, uploadId).expect(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_CANCELLED' });
    });

    it('410 UPLOAD_EXPIRED: a PENDING upload past its deadline is marked EXPIRED and its object deleted', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      await setExpired(uploadId);

      const res = await complete(parent, parentId, uploadId).expect(410);
      expect(res.body).toMatchObject({ statusCode: 410, code: 'UPLOAD_EXPIRED' });
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'EXPIRED', claimedAt: null });
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);

      // Already EXPIRED: same answer.
      await complete(parent, parentId, uploadId).expect(410);
    });

    it('410 UPLOAD_EXPIRED: also for an abandoned claim past the deadline', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await setExpired(uploadId);
      await setClaim(uploadId, '6 minutes');
      await complete(parent, parentId, uploadId).expect(410);
      expect((await uploadRow(uploadId)).status).toBe('EXPIRED');
    });

    it('409 UPLOAD_IN_PROGRESS: a fresh claim blocks, storage is not touched', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await setClaim(uploadId, '10 seconds');
      const callsBefore = storage.calls.length;

      const res = await complete(parent, parentId, uploadId).expect(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
      expect(storage.calls.length).toBe(callsBefore);
      expect((await uploadRow(uploadId)).status).toBe('VERIFYING');
    });

    it('takes over a stale claim (older than 5 minutes)', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await setClaim(uploadId, '6 minutes');
      await complete(parent, parentId, uploadId).expect(201);
      expect((await uploadRow(uploadId)).status).toBe('COMPLETED');
    });

    describe('503', () => {
      it.each(['head', 'read', 'copy'] as const)(
        'STORAGE_UNAVAILABLE when %s fails: the claim is released and a retry works',
        async (operation) => {
          const parentId = await createParent(parent);
          const { uploadId } = await uploaded(parent, parentId);
          storage.failNext(operation, new StorageUnavailableError(operation));

          const res = await complete(parent, parentId, uploadId).expect(503);
          expect(res.body).toMatchObject({ statusCode: 503, code: 'STORAGE_UNAVAILABLE' });
          expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
          expect(await prisma.noteFile.count()).toBe(0);

          await complete(parent, parentId, uploadId).expect(201);
        },
      );

      it('STORAGE_NOT_CONFIGURED: the claim is released', async () => {
        const parentId = await createParent(parent);
        const { uploadId } = await uploaded(parent, parentId);
        storage.setConfigured(false);
        const res = await complete(parent, parentId, uploadId).expect(503);
        expect(res.body).toMatchObject({ code: 'STORAGE_NOT_CONFIGURED' });
        expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
      });
    });

    describe('409 UPLOAD_CHANGED', () => {
      const other = () => buildPdf('B'.repeat(40));
      const original = () => buildPdf('A'.repeat(40));

      it('the object is replaced between the read and the copy', async () => {
        const parentId = await createParent(parent);
        const { uploadId, key } = await uploaded(parent, parentId, { bytes: original() });
        storage.beforeNext('copy', () => storage.put(key, other(), MIME('pdf')));

        const res = await complete(parent, parentId, uploadId).expect(409);
        expect(res.body).toMatchObject({ code: 'UPLOAD_CHANGED' });
        expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
        expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(false);
        expect(await prisma.noteFile.count()).toBe(0);
        expect(await prisma.resourceFile.count()).toBe(0);

        // Calling again checks the new object and succeeds.
        const again = await complete(parent, parentId, uploadId).expect(201);
        expect(again.body.checksum).toBe(sha256(other()));
      });

      it('the object is replaced between the size check and the read', async () => {
        const parentId = await createParent(parent);
        const { uploadId, key } = await uploaded(parent, parentId, { bytes: original() });
        storage.beforeNext('read', () => storage.put(key, other(), MIME('pdf')));

        const res = await complete(parent, parentId, uploadId).expect(409);
        expect(res.body).toMatchObject({ code: 'UPLOAD_CHANGED' });
        expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
      });
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: concurrent completes and parent deletion during verification', (parent) => {
    it('a second complete while the first is checking gets 409 UPLOAD_IN_PROGRESS; the first wins', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const gate = storage.holdNext('read');

      const first = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      const second = await complete(parent, parentId, uploadId).expect(409);
      expect(second.body).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
      expect((await uploadRow(uploadId)).status).toBe('VERIFYING');

      gate.release();
      expect((await first).status).toBe(201);
      expect((await uploadRow(uploadId)).status).toBe('COMPLETED');
    });

    it('two completes at the same moment: exactly one file, the other answer is 409 or 200', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const results = await Promise.all([
        complete(parent, parentId, uploadId),
        complete(parent, parentId, uploadId),
      ]);
      const statuses = results.map((res) => res.status).sort((a, b) => a - b);
      expect(statuses[0]).toBe(201);
      expect([200, 409]).toContain(statuses[1]);
      if (statuses[1] === 409) expect(results.find((r) => r.status === 409)?.body.code).toBe('UPLOAD_IN_PROGRESS');
      expect(await prisma.noteFile.count()).toBe(parent === 'notes' ? 1 : 0);
      expect(await prisma.resourceFile.count()).toBe(parent === 'resources' ? 1 : 0);
      expect(await activity('FILE_UPLOADED')).toHaveLength(1);
      expect(await settled()).toEqual([]);
    });

    it('stale claim takeover: the request that was slow still answers 200 with the file the other one made', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const gate = storage.holdNext('read');

      const slow = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      await prisma.$executeRaw`UPDATE file_uploads SET claimed_at = now() - interval '6 minutes' WHERE id = ${uploadId}::uuid`;

      const fast = await complete(parent, parentId, uploadId).expect(201);
      gate.release();
      const slowRes = await slow;
      // The slow request's pending object was deleted by the fast one: it must not report an error.
      expect(slowRes.status).toBe(200);
      expect(slowRes.body).toEqual(fast.body);
      expect(await activity('FILE_UPLOADED')).toHaveLength(1);
      expect((await uploadRow(uploadId)).status).toBe('COMPLETED');
      expect(await settled()).toEqual([]);
    });

    it('a slow request that still reaches the final step finds the upload COMPLETED and answers 200', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const gate = storage.holdNext('copy');

      const slow = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      await prisma.$executeRaw`UPDATE file_uploads SET claimed_at = now() - interval '6 minutes' WHERE id = ${uploadId}::uuid`;
      // The fast request cannot delete the pending object, so the slow copy still succeeds.
      storage.failNext('delete');
      const fast = await complete(parent, parentId, uploadId).expect(201);

      gate.release();
      const slowRes = await slow;
      expect(slowRes.status).toBe(200);
      expect(slowRes.body).toEqual(fast.body);
      expect(await activity('FILE_UPLOADED')).toHaveLength(1);
      // The pending object is still queued for deletion; the shared permanent object is kept.
      expect(await outboxKeys()).toEqual([pendingKeyFor(uploadId)]);
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(true);
    });

    it('the parent is deleted between the claim and the final transaction: 404, copy and pending object are queued and removed', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      const gate = storage.holdNext('copy');

      const run = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      // Deleted behind the service's back (a plain DELETE would also remove the pending object first).
      if (parent === 'notes') await prisma.note.delete({ where: { id: parentId } });
      else await prisma.resource.delete({ where: { id: parentId } });
      gate.release();

      const res = await run;
      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
      expect(await prisma.fileUpload.count()).toBe(0);
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(false);
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);
      expect(await activity('FILE_UPLOADED')).toHaveLength(0);
    });

    it('the parent is deleted through the API during the check: nothing is left behind', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      const gate = storage.holdNext('read');

      const run = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      await http().delete(`/api/${parent}/${parentId}`).expect(204); // queues and deletes the pending object
      gate.release();

      const res = await run;
      expect([404, 409]).toContain(res.status); // the pending object vanished under the reader
      expect(storage.objects.has(key)).toBe(false);
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(false);
      expect(await prisma.fileUpload.count()).toBe(0);
      expect(await settled()).toEqual([]);
    });

    it('cancel while the claim is stale: the slow request does not revive the upload and its copy is removed', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      const gate = storage.holdNext('copy');

      const slow = complete(parent, parentId, uploadId).then((res) => res);
      await gate.reached;
      await prisma.$executeRaw`UPDATE file_uploads SET claimed_at = now() - interval '6 minutes' WHERE id = ${uploadId}::uuid`;
      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      gate.release();

      const res = await slow;
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_CANCELLED' });
      expect((await uploadRow(uploadId)).status).toBe('CANCELLED');
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(false);
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);
      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: cancel an upload', (parent) => {
    it('204: PENDING becomes CANCELLED and the pending object is deleted', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'CANCELLED', claimedAt: null });
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);
    });

    it('204: cancelling before the PUT works, and the key stays queued when storage is down', async () => {
      const parentId = await createParent(parent);
      const res = await start(parent, parentId, startBody()).expect(201);
      storage.failNext('delete');
      storage.failNext('delete');
      await http().delete(uploadUrl(parent, parentId, res.body.uploadId)).expect(204);
      expect(await outboxRow(pendingKeyFor(res.body.uploadId))).toMatchObject({ reason: 'UPLOAD_CANCELLED', attempts: 1 });
      expect(await outboxRow(fileKeyFor(res.body.uploadId, 'pdf'))).toMatchObject({ reason: 'ORPHANED_COPY', attempts: 1 });
    });

    it('204: idempotent for CANCELLED, EXPIRED and REJECTED', async () => {
      const parentId = await createParent(parent);
      for (const status of ['CANCELLED', 'EXPIRED', 'REJECTED']) {
        const { uploadId } = await uploaded(parent, parentId);
        await prisma.$executeRawUnsafe(`UPDATE file_uploads SET status = '${status}' WHERE id = '${uploadId}'::uuid`);
        await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
        await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
        expect((await uploadRow(uploadId)).status).toBe(status);
      }
    });

    it('409 UPLOAD_IN_PROGRESS: fresh claim', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      await setClaim(uploadId, '5 seconds');
      const res = await http().delete(uploadUrl(parent, parentId, uploadId)).expect(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
      expect((await uploadRow(uploadId)).status).toBe('VERIFYING');
      expect(storage.objects.has(key)).toBe(true);
    });

    it('204: a stale claim can be cancelled', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      await setClaim(uploadId, '6 minutes');
      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'CANCELLED', claimedAt: null });
      expect(storage.objects.has(key)).toBe(false);
    });

    it('409 CONFLICT: a completed upload must be deleted as a file', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await complete(parent, parentId, uploadId).expect(201);
      const res = await http().delete(uploadUrl(parent, parentId, uploadId)).expect(409);
      expect(res.body).toMatchObject({
        code: 'CONFLICT',
        message: 'The upload is complete; delete the file instead',
      });
      expect((await uploadRow(uploadId)).status).toBe('COMPLETED');
    });

    it('404: unknown upload, and an upload of another parent', async () => {
      const parentId = await createParent(parent);
      const otherParent = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      await http().delete(uploadUrl(parent, parentId, randomUUID())).expect(404);
      await http().delete(uploadUrl(parent, otherParent, uploadId)).expect(404);
      expect((await uploadRow(uploadId)).status).toBe('PENDING');
    });

    it('works without configured storage; the object stays queued', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      storage.setConfigured(false);
      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      expect(await outboxKeys()).toEqual(sorted([key, fileKeyFor(uploadId, 'pdf')]));
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: list', (parent) => {
    it('200: oldest first, with the FileItem shape; empty list for a parent without files', async () => {
      const parentId = await createParent(parent);
      expect((await http().get(filesUrl(parent, parentId)).expect(200)).body).toEqual([]);

      const first = await uploaded(parent, parentId, { kind: 'pdf', fileName: 'one.pdf' });
      await complete(parent, parentId, first.uploadId).expect(201);
      const second = await uploaded(parent, parentId, { kind: 'docx', fileName: 'two.docx' });
      await complete(parent, parentId, second.uploadId).expect(201);

      const res = await http().get(filesUrl(parent, parentId)).expect(200);
      expect(res.body.map((file: { fileName: string }) => file.fileName)).toEqual(['one.pdf', 'two.docx']);
      expect(res.body[1]).toEqual({
        id: second.uploadId,
        fileName: 'two.docx',
        kind: 'docx',
        mimeType: MIME('docx'),
        fileSize: sampleDocx().length,
        checksum: sha256(sampleDocx()),
        uploadedAt: expect.any(String),
      });
      expect(typeof res.body[1].fileSize).toBe('number');
    });

    it('orders files with the same time by id', async () => {
      const parentId = await createParent(parent);
      const at = new Date('2026-01-01T00:00:00Z');
      const ids = [randomUUID(), randomUUID(), randomUUID()].sort();
      for (const id of [ids[2], ids[0], ids[1]]) {
        const data = {
          id,
          fileName: 'x.pdf',
          storageName: `${id}.pdf`,
          filePath: `files/${id}.pdf`,
          mimeType: MIME('pdf'),
          fileSize: 1n,
          uploadedAt: at,
        };
        if (parent === 'notes') await prisma.noteFile.create({ data: { ...data, noteId: parentId } });
        else await prisma.resourceFile.create({ data: { ...data, resourceId: parentId } });
      }
      const res = await http().get(filesUrl(parent, parentId)).expect(200);
      expect(res.body.map((file: { id: string }) => file.id)).toEqual(ids);
    });

    it('only lists the files of this parent', async () => {
      const parentId = await createParent(parent);
      const otherId = await createParent(parent);
      await addFile(parent, otherId);
      expect((await http().get(filesUrl(parent, parentId)).expect(200)).body).toEqual([]);
      expect((await http().get(filesUrl(parent, otherId)).expect(200)).body).toHaveLength(1);
    });

    it('404 NOT_FOUND: no such parent', async () => {
      const res = await http().get(filesUrl(parent, randomUUID())).expect(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND' });
    });

    it('400: the parent id is not a UUID', async () => {
      await http().get(`/api/${parent}/not-a-uuid/files`).expect(400);
    });

    it('works when storage is not configured, and does not call storage', async () => {
      const parentId = await createParent(parent);
      await addFile(parent, parentId);
      storage.setConfigured(false);
      const res = await http().get(filesUrl(parent, parentId)).expect(200);
      expect(res.body).toHaveLength(1);
      expect(storage.calls).toEqual([]);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: download', (parent) => {
    async function completedFile(kind: FileKind, fileName: string) {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId, { kind, fileName });
      await complete(parent, parentId, uploadId).expect(201);
      return { parentId, fileId: uploadId, key: fileKeyFor(uploadId, kind) };
    }
    const downloadUrl = (parentId: string, fileId: string, query = '') =>
      `${filesUrl(parent, parentId)}/${fileId}/download${query}`;
    const dispositionOf = (location: string) =>
      decodeURIComponent(new URL(location).searchParams.get('disposition') ?? '');

    it('302 to a presigned URL, never cached, with attachment as the default', async () => {
      const { parentId, fileId, key } = await completedFile('pdf', 'Report.pdf');
      const res = await http().get(downloadUrl(parentId, fileId)).redirects(0).expect(302);
      expect(res.headers.location).toContain(`download/${key}`);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(dispositionOf(res.headers.location)).toMatch(/^attachment; filename="Report\.pdf"/);
      expect(res.text).toBe('');
    });

    it('inline is honoured for PDF only', async () => {
      const pdf = await completedFile('pdf', 'Report.pdf');
      const inline = await http().get(downloadUrl(pdf.parentId, pdf.fileId, '?disposition=inline')).redirects(0).expect(302);
      expect(dispositionOf(inline.headers.location)).toMatch(/^inline; filename="Report\.pdf"/);
      const attachment = await http()
        .get(downloadUrl(pdf.parentId, pdf.fileId, '?disposition=attachment'))
        .redirects(0)
        .expect(302);
      expect(dispositionOf(attachment.headers.location)).toMatch(/^attachment;/);

      const docx = await completedFile('docx', 'Thesis.docx');
      const forced = await http().get(downloadUrl(docx.parentId, docx.fileId, '?disposition=inline')).redirects(0).expect(302);
      expect(dispositionOf(forced.headers.location)).toMatch(/^attachment; filename="Thesis\.docx"/);
    });

    it('400 for another disposition value or another query key', async () => {
      const { parentId, fileId } = await completedFile('pdf', 'a.pdf');
      await http().get(downloadUrl(parentId, fileId, '?disposition=evil')).expect(400);
      await http().get(downloadUrl(parentId, fileId, '?other=1')).expect(400);
    });

    it('404: unknown file, a file of another parent, or an upload id that is not a file yet', async () => {
      const { parentId, fileId } = await completedFile('pdf', 'a.pdf');
      const otherParent = await createParent(parent);
      await http().get(downloadUrl(parentId, randomUUID())).expect(404);
      await http().get(downloadUrl(otherParent, fileId)).expect(404);
      const { uploadId } = await uploaded(parent, parentId);
      await http().get(downloadUrl(parentId, uploadId)).expect(404);
    });

    it('503 STORAGE_NOT_CONFIGURED and STORAGE_UNAVAILABLE', async () => {
      const { parentId, fileId } = await completedFile('pdf', 'a.pdf');
      storage.failNext('presignDownload');
      expect((await http().get(downloadUrl(parentId, fileId)).expect(503)).body).toMatchObject({
        code: 'STORAGE_UNAVAILABLE',
      });
      storage.setConfigured(false);
      expect((await http().get(downloadUrl(parentId, fileId)).expect(503)).body).toMatchObject({
        code: 'STORAGE_NOT_CONFIGURED',
      });
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: delete a file', (parent) => {
    async function completedFile(parentId: string, kind: FileKind = 'pdf', fileName = 'Old.pdf') {
      const { uploadId } = await uploaded(parent, parentId, { kind, fileName });
      await complete(parent, parentId, uploadId).expect(201);
      return { fileId: uploadId, key: fileKeyFor(uploadId, kind) };
    }
    const fileUrl = (parentId: string, fileId: string) => `${filesUrl(parent, parentId)}/${fileId}`;

    it('204: removes the row, deletes the object, logs the activity', async () => {
      const parentId = await createParent(parent, 'My title');
      const { fileId, key } = await completedFile(parentId);
      await http().delete(fileUrl(parentId, fileId)).expect(204);

      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);
      const [entry, ...rest] = await activity('FILE_DELETED');
      expect(rest).toEqual([]);
      expect(entry).toMatchObject({
        entityType: parent === 'notes' ? 'note_file' : 'resource_file',
        entityId: fileId,
        description: `Deleted "Old.pdf" from ${parent === 'notes' ? 'note' : 'resource'} "My title"`,
        metadata: { parentId, kind: 'pdf', fileSize: samplePdf().length },
      });
      await http().get(fileUrl(parentId, fileId) + '/download').expect(404);
    });

    it('204 even when storage cannot be reached: the object stays queued and is deleted by the sweep', async () => {
      const parentId = await createParent(parent);
      const { fileId, key } = await completedFile(parentId);
      storage.failNext('delete');
      await http().delete(fileUrl(parentId, fileId)).expect(204);

      expect(storage.objects.has(key)).toBe(true);
      expect(await outboxRow(key)).toMatchObject({ reason: 'FILE_DELETED', attempts: 1 });

      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second' WHERE object_key = ${key}`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 1, failed: 0 });
      expect(storage.objects.has(key)).toBe(false);
      expect(await settled()).toEqual([]);
    });

    it('204 without configured storage: queued, nothing processed', async () => {
      const parentId = await createParent(parent);
      const { fileId, key } = await completedFile(parentId);
      storage.setConfigured(false);
      const callsBefore = storage.calls.length;
      await http().delete(fileUrl(parentId, fileId)).expect(204);
      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
      expect(await outboxRow(key)).toMatchObject({ reason: 'FILE_DELETED', attempts: 0 });
      expect(storage.calls.length).toBe(callsBefore);
      expect(storage.objects.has(key)).toBe(true);
    });

    it('404: unknown file, a file of another parent, no such parent', async () => {
      const parentId = await createParent(parent);
      const otherParent = await createParent(parent);
      const { fileId } = await completedFile(parentId);
      expect((await http().delete(fileUrl(parentId, randomUUID())).expect(404)).body).toMatchObject({
        code: 'NOT_FOUND',
      });
      await http().delete(fileUrl(otherParent, fileId)).expect(404);
      await http().delete(fileUrl(randomUUID(), fileId)).expect(404);
      expect(await settled()).toEqual([]);
      expect(await activity('FILE_DELETED')).toHaveLength(0);
    });

    it('a deleted file cannot be deleted twice (404) and does not come back', async () => {
      const parentId = await createParent(parent);
      const { fileId } = await completedFile(parentId);
      await http().delete(fileUrl(parentId, fileId)).expect(204);
      await http().delete(fileUrl(parentId, fileId)).expect(404);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: deleting the parent (contract 3.8)', (parent) => {
    const parentUrl = (id: string) => `/api/${parent}/${id}`;

    it('409 while files exist, with the Phase 3 message, and the unfinished uploads are untouched', async () => {
      const parentId = await createParent(parent);
      const done = await uploaded(parent, parentId);
      await complete(parent, parentId, done.uploadId).expect(201);
      const open = await uploaded(parent, parentId);

      const res = await http().delete(parentUrl(parentId)).expect(409);
      expect(res.body).toMatchObject({
        code: 'CONFLICT',
        message: `This ${parent === 'notes' ? 'note' : 'resource'} still has files. Delete its files first`,
      });
      expect((await uploadRow(open.uploadId)).status).toBe('PENDING');
      expect(await settled()).toEqual([]);
      expect(storage.objects.has(open.key)).toBe(true);
    });

    it('204 with unfinished uploads: their pending objects are queued and deleted, the rows go with the parent', async () => {
      const parentId = await createParent(parent);
      const pending = await uploaded(parent, parentId);
      const verifying = await uploaded(parent, parentId, { bytes: buildPdf('second') });
      await setClaim(verifying.uploadId, '10 seconds');
      const cancelled = await uploaded(parent, parentId, { bytes: buildPdf('third') });
      await http().delete(uploadUrl(parent, parentId, cancelled.uploadId)).expect(204);

      await http().delete(parentUrl(parentId)).expect(204);
      expect(await prisma.fileUpload.count()).toBe(0);
      expect(storage.objects.has(pending.key)).toBe(false);
      expect(storage.objects.has(verifying.key)).toBe(false);
      expect(await settled()).toEqual([]);
      expect(storage.calls.filter((call) => call.startsWith('delete '))).toEqual(
        expect.arrayContaining([`delete ${pending.key}`, `delete ${verifying.key}`]),
      );
    });

    it('204 even when storage is down: the keys stay queued with reason PARENT_DELETED', async () => {
      const parentId = await createParent(parent);
      const pending = await uploaded(parent, parentId);
      storage.failNext('delete');
      storage.failNext('delete'); // the pending object and the permanent copy
      await http().delete(parentUrl(parentId)).expect(204);
      expect(await outboxRow(pending.key)).toMatchObject({ reason: 'PARENT_DELETED', attempts: 1 });
      expect(await outboxRow(fileKeyFor(pending.uploadId, 'pdf'))).toMatchObject({ reason: 'ORPHANED_COPY', attempts: 1 });
      expect(await prisma.fileUpload.count()).toBe(0);
    });

    it('a parent without uploads is deleted as before and storage is not called', async () => {
      const parentId = await createParent(parent);
      await http().delete(parentUrl(parentId)).expect(204);
      expect(storage.calls).toEqual([]);
    });

    it('works without configured storage; the keys wait in the outbox', async () => {
      const parentId = await createParent(parent);
      const pending = await uploaded(parent, parentId);
      storage.setConfigured(false);
      await http().delete(parentUrl(parentId)).expect(204);
      expect(await outboxKeys()).toEqual(sorted([pending.key, fileKeyFor(pending.uploadId, 'pdf')]));
    });
  });

  // =======================================================================
  describe('the deletion outbox', () => {
    const newPendingKey = () => pendingKeyFor(randomUUID());
    const queueRow = (key: string, extra: { attempts?: number; due?: boolean; reason?: string } = {}) =>
      prisma.storageDeletion.create({
        data: {
          objectKey: key,
          reason: extra.reason ?? 'UPLOAD_EXPIRED',
          attempts: extra.attempts ?? 0,
          nextAttemptAt: new Date(Date.now() + (extra.due === false ? 3_600_000 : -1000)),
        },
      });
    const rowOf = (key: string) => prisma.storageDeletion.findUniqueOrThrow({ where: { objectKey: key } });
    const putObject = (key: string) => storage.put(key, 'x', 'application/pdf');

    it('deletes due rows and the objects; a row that is not yet due is left alone', async () => {
      const due = newPendingKey();
      const later = newPendingKey();
      putObject(due);
      putObject(later);
      await queueRow(due);
      await queueRow(later, { due: false });

      expect(await deletions.sweep()).toEqual({ expired: 0, deleted: 1, dropped: 0, failed: 0 });
      expect(storage.objects.has(due)).toBe(false);
      expect(storage.objects.has(later)).toBe(true);
      expect(await outboxKeys()).toEqual([later]);
    });

    it('deleting an object that does not exist succeeds and removes the row', async () => {
      const key = newPendingKey();
      await queueRow(key);
      await deletions.sweep();
      expect(await settled()).toEqual([]);
    });

    it('failure: attempts + 1, last_error, and the backoff doubles up to 24 hours', async () => {
      const key = newPendingKey();
      putObject(key);
      await queueRow(key);

      const waits: number[] = [];
      for (let attempt = 1; attempt <= 3; attempt++) {
        storage.failNext('delete');
        const result = await deletions.sweep();
        expect(result).toMatchObject({ deleted: 0, failed: 1 });
        const row = await rowOf(key);
        expect(row.attempts).toBe(attempt);
        expect(row.lastError).toBe(`StorageUnavailableError: Storage is unavailable (delete)`);
        waits.push(Math.round((row.nextAttemptAt.getTime() - Date.now()) / 60_000));
        // Not due now: a sweep leaves it alone.
        expect(await deletions.sweep()).toMatchObject({ deleted: 0, failed: 0 });
        await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
      }
      expect(waits).toEqual([2, 4, 8]);

      await prisma.$executeRaw`UPDATE storage_deletions SET attempts = 30, next_attempt_at = now() - interval '1 second'`;
      storage.failNext('delete');
      await deletions.sweep();
      const capped = await rowOf(key);
      expect(capped.attempts).toBe(31);
      expect(Math.round((capped.nextAttemptAt.getTime() - Date.now()) / 3_600_000)).toBe(24);

      // Storage is back: the retry succeeds and removes the row.
      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 1 });
      expect(await settled()).toEqual([]);
      expect(storage.objects.has(key)).toBe(false);
    });

    it('last_error holds the error name and no message of foreign errors (they can contain URLs)', async () => {
      const key = newPendingKey();
      await queueRow(key);
      const foreign = new Error('PUT https://storage.example.com/bucket/x?X-Amz-Signature=secret failed');
      foreign.name = 'S3ServiceException';
      storage.failNext('delete', foreign);
      await deletions.sweep();
      const row = await rowOf(key);
      expect(row.lastError).toBe('S3ServiceException');
      expect(row.lastError).not.toContain('secret');
    });

    it('guard: a key that a file row references is dropped without touching storage', async () => {
      const parentId = await createParent('notes');
      const file = await addFile('notes', parentId);
      storage.put(file.filePath, 'x', 'application/pdf');
      await queueRow(file.filePath, { reason: 'FILE_DELETED' });

      expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 1, failed: 0 });
      expect(storage.objects.has(file.filePath)).toBe(true);
      expect(storage.calls).not.toContain(`delete ${file.filePath}`);
      expect(await settled()).toEqual([]);
    });

    it('guard: also for resource files and for the pending key of a PENDING or VERIFYING upload', async () => {
      const resourceId = await createParent('resources');
      const noteId = await createParent('notes');
      const file = await addFile('resources', resourceId);
      const pendingId = await addUpload('notes', noteId, { status: 'PENDING' });
      const verifyingId = await addUpload('resources', resourceId, { status: 'VERIFYING' });
      const keys = [file.filePath, pendingKeyFor(pendingId), pendingKeyFor(verifyingId)];
      for (const key of keys) {
        storage.put(key, 'x', 'application/pdf');
        await queueRow(key);
      }
      expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 3 });
      expect(storage.calls.filter((call) => call.startsWith('delete '))).toEqual([]);
      expect(await settled()).toEqual([]);
    });

    it('guard does not protect the pending key of ended uploads', async () => {
      const noteId = await createParent('notes');
      const id = await addUpload('notes', noteId, { status: 'PENDING' });
      await prisma.$executeRaw`UPDATE file_uploads SET status = 'REJECTED' WHERE id = ${id}::uuid`;
      storage.put(pendingKeyFor(id), 'x', 'application/pdf');
      await queueRow(pendingKeyFor(id));
      expect(await deletions.sweep()).toMatchObject({ deleted: 1, dropped: 0 });
      expect(storage.objects.has(pendingKeyFor(id))).toBe(false);
    });

    it('lease: a row being processed is held back for 5 minutes, and two sweeps at once delete once', async () => {
      const key = newPendingKey();
      putObject(key);
      await queueRow(key);

      const gate = storage.holdNext('delete');
      const first = deletions.sweep();
      await gate.reached;
      const leased = await rowOf(key);
      const leaseMinutes = (leased.nextAttemptAt.getTime() - Date.now()) / 60_000;
      expect(leaseMinutes).toBeGreaterThan(4.5);
      expect(leaseMinutes).toBeLessThanOrEqual(LEASE_SECONDS / 60);

      expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 0, failed: 0 });
      gate.release();
      expect(await first).toMatchObject({ deleted: 1 });
      expect(storage.calls.filter((call) => call === `delete ${key}`)).toHaveLength(1);
    });

    it('lease: sweeps started together do not process the same row twice', async () => {
      const keys = Array.from({ length: 6 }, newPendingKey);
      for (const key of keys) {
        putObject(key);
        await queueRow(key);
      }
      const results = await Promise.all([deletions.sweep(), deletions.sweep(), deletions.sweep()]);
      expect(results.reduce((sum, result) => sum + result.deleted, 0)).toBe(6);
      for (const key of keys) {
        expect(storage.calls.filter((call) => call === `delete ${key}`)).toHaveLength(1);
      }
      expect(await settled()).toEqual([]);
    });

    it('a crashed worker: the lease runs out and the row is tried again', async () => {
      const key = newPendingKey();
      putObject(key);
      await queueRow(key);
      // Simulate the lease of a worker that died: the row is held for the future.
      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() + interval '4 minutes'`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 0 });
      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 1 });
    });

    it('sweep({ limit }) handles at most that many rows, oldest first', async () => {
      const keys = Array.from({ length: 25 }, newPendingKey);
      for (const [index, key] of keys.entries()) {
        await prisma.storageDeletion.create({
          data: {
            objectKey: key,
            reason: 'UPLOAD_EXPIRED',
            nextAttemptAt: new Date(Date.now() - 100_000 + index * 1000),
          },
        });
      }
      expect(await deletions.sweep()).toMatchObject({ deleted: 10 }); // default limit
      expect(sorted(await outboxKeys())).toEqual(sorted(keys.slice(10)));
      expect(await deletions.sweep({ limit: 2 })).toMatchObject({ deleted: 2 });
      expect(await outbox()).toHaveLength(13);
    });

    it('storage not configured: rows wait untouched (no attempts), uploads still expire', async () => {
      const key = newPendingKey();
      await queueRow(key);
      const parentId = await createParent('notes');
      const expiredId = await addUpload('notes', parentId, { expired: true });
      storage.setConfigured(false);

      const result = await deletions.sweep();
      expect(result).toEqual({ expired: 1, deleted: 0, dropped: 0, failed: 0 });
      expect(storage.calls).toEqual([]);
      const row = await rowOf(key);
      expect(row).toMatchObject({ attempts: 0, lastError: null });
      expect(row.nextAttemptAt.getTime()).toBeLessThan(Date.now());
      expect((await uploadRow(expiredId)).status).toBe('EXPIRED');
      expect(await outboxKeys()).toEqual(sorted([key, pendingKeyFor(expiredId), fileKeyFor(expiredId, 'pdf')]));
    });

    describe('the expiry sweep', () => {
      it('expires PENDING uploads past their deadline and deletes their objects', async () => {
        const parentId = await createParent('notes');
        const old = await uploaded('notes', parentId);
        const fresh = await uploaded('notes', parentId, { bytes: buildPdf('fresh') });
        await setExpired(old.uploadId);

        expect(await deletions.sweep()).toEqual({ expired: 1, deleted: 2, dropped: 0, failed: 0 }); // pending object + permanent copy
        expect((await uploadRow(old.uploadId)).status).toBe('EXPIRED');
        expect(storage.objects.has(old.key)).toBe(false);
        expect((await uploadRow(fresh.uploadId)).status).toBe('PENDING');
        expect(storage.objects.has(fresh.key)).toBe(true);
      });

      it('expires VERIFYING uploads only when the claim is stale, and then also queues the permanent copy', async () => {
        const parentId = await createParent('resources');
        const stale = await uploaded('resources', parentId);
        const live = await uploaded('resources', parentId, { bytes: buildPdf('live one') });
        for (const upload of [stale, live]) await setExpired(upload.uploadId);
        await setClaim(stale.uploadId, '6 minutes');
        await setClaim(live.uploadId, '10 seconds');
        // The crashed request had already made the copy.
        const copy = fileKeyFor(stale.uploadId, 'pdf');
        storage.put(copy, stale.bytes, MIME('pdf'));

        expect(await deletions.sweep()).toMatchObject({ expired: 1, deleted: 2 });
        expect((await uploadRow(stale.uploadId)).status).toBe('EXPIRED');
        expect((await uploadRow(live.uploadId)).status).toBe('VERIFYING');
        expect(storage.objects.has(copy)).toBe(false);
        expect(storage.objects.has(stale.key)).toBe(false);
        expect(storage.objects.has(live.key)).toBe(true);
      });

      it('leaves COMPLETED, CANCELLED and not yet expired uploads alone', async () => {
        const parentId = await createParent('notes');
        const completed = await uploaded('notes', parentId);
        await complete('notes', parentId, completed.uploadId).expect(201);
        const cancelled = await uploaded('notes', parentId, { bytes: buildPdf('c') });
        await http().delete(uploadUrl('notes', parentId, cancelled.uploadId)).expect(204);
        await prisma.$executeRaw`UPDATE file_uploads SET expires_at = now() - interval '1 hour'`;
        const open = await uploaded('notes', parentId, { bytes: buildPdf('o') });

        expect(await deletions.sweep()).toMatchObject({ expired: 0 });
        expect((await uploadRow(completed.uploadId)).status).toBe('COMPLETED');
        expect((await uploadRow(cancelled.uploadId)).status).toBe('CANCELLED');
        expect((await uploadRow(open.uploadId)).status).toBe('PENDING');
      });

      it('an expired upload can no longer be completed (410) even though its object was never uploaded', async () => {
        const parentId = await createParent('notes');
        const res = await start('notes', parentId, startBody()).expect(201);
        await setExpired(res.body.uploadId);
        await deletions.sweep();
        await complete('notes', parentId, res.body.uploadId).expect(410);
      });
    });

    describe('the throttled sweep', () => {
      it('runs at most once per minute per process', async () => {
        const sweep = vi.spyOn(deletions, 'sweep').mockResolvedValue({ expired: 0, deleted: 0, dropped: 0, failed: 0 });
        let now = 5_000_000;
        deletions.clock = () => now;
        deletions.lastSweepAt = null;

        expect(deletions.sweepIfDue()).toBe(true);
        expect(deletions.sweepIfDue()).toBe(false);
        now += SWEEP_INTERVAL_MS - 1;
        expect(deletions.sweepIfDue()).toBe(false);
        now += 1;
        expect(deletions.sweepIfDue()).toBe(true);
        expect(sweep).toHaveBeenCalledTimes(2);
        sweep.mockRestore();
      });

      it('never throws: a failing sweep is only logged', async () => {
        const sweep = vi.spyOn(deletions, 'sweep').mockRejectedValue(new Error('database down'));
        deletions.lastSweepAt = null;
        expect(deletions.sweepIfDue()).toBe(true);
        await expect(deletions.lastAutoSweep).resolves.toBeUndefined();
        sweep.mockRestore();
      });

      it.each(['list', 'start'] as const)('is triggered by the %s request', async (route) => {
        const parentId = await createParent('notes');
        const old = await uploaded('notes', parentId);
        await setExpired(old.uploadId);
        deletions.lastSweepAt = null;

        if (route === 'list') await http().get(filesUrl('notes', parentId)).expect(200);
        else await start('notes', parentId, startBody()).expect(201);
        await deletions.lastAutoSweep;

        expect((await uploadRow(old.uploadId)).status).toBe('EXPIRED');
        expect(storage.objects.has(old.key)).toBe(false);
        // And not again within the minute.
        expect(deletions.lastSweepAt).toBe(1_000_000);
      });
    });
  });

  // =======================================================================
  describe('consistency: what the deletion guard protects', () => {
    const queueRow = (key: string, reason = 'ORPHANED_COPY') =>
      prisma.storageDeletion.create({
        data: { objectKey: key, reason, nextAttemptAt: new Date(Date.now() - 1000) },
      });
    const END_STATES = ['CANCELLED', 'EXPIRED', 'REJECTED'] as const;

    it.each(['PENDING', 'VERIFYING'] as const)(
      'a files key is not deleted while its upload is %s (it can still complete into this key)',
      async (status) => {
        const parentId = await createParent('notes');
        const id = await addUpload('notes', parentId, { status });
        const key = fileKeyFor(id, 'pdf');
        storage.put(key, 'x', MIME('pdf'));
        await queueRow(key);

        expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 1, failed: 0 });
        expect(storage.objects.has(key)).toBe(true);
        expect(storage.calls).not.toContain(`delete ${key}`);
        expect(await outbox()).toEqual([]);
      },
    );

    it.each(END_STATES)('a files key is deleted once its upload is %s', async (status) => {
      const parentId = await createParent('resources');
      const id = await addUpload('resources', parentId, { status: 'PENDING' });
      await prisma.$executeRawUnsafe(`UPDATE file_uploads SET status = '${status}' WHERE id = '${id}'::uuid`);
      const key = fileKeyFor(id, 'pdf');
      storage.put(key, 'x', MIME('pdf'));
      await queueRow(key);

      expect(await deletions.sweep()).toMatchObject({ deleted: 1, dropped: 0 });
      expect(storage.objects.has(key)).toBe(false);
      expect(await outbox()).toEqual([]);
    });

    it('a files key is deleted once the parent (and with it the upload) is gone', async () => {
      const parentId = await createParent('notes');
      const id = await addUpload('notes', parentId, { status: 'VERIFYING' });
      const key = fileKeyFor(id, 'pdf');
      storage.put(key, 'x', MIME('pdf'));
      await prisma.note.delete({ where: { id: parentId } });
      await queueRow(key);
      expect(await deletions.sweep()).toMatchObject({ deleted: 1, dropped: 0 });
      expect(storage.objects.has(key)).toBe(false);
    });

    it('a files key with a file row is never deleted, whatever its upload says', async () => {
      const parentId = await createParent('notes');
      const file = await addFile('notes', parentId);
      storage.put(file.filePath, 'x', MIME('pdf'));
      await queueRow(file.filePath);
      expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 1 });
      expect(storage.objects.has(file.filePath)).toBe(true);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: no object is left behind when an upload ends without a file', (parent) => {
    const filesKey = (uploadId: string) => fileKeyFor(uploadId, 'pdf');

    it('a crashed complete (copy made, stale VERIFYING) is cleaned by cancel', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key, bytes } = await uploaded(parent, parentId);
      storage.put(filesKey(uploadId), bytes, MIME('pdf')); // the copy the crashed request made
      await setClaim(uploadId, '6 minutes');

      await http().delete(uploadUrl(parent, parentId, uploadId)).expect(204);
      expect(storage.objects.has(key)).toBe(false);
      expect(storage.objects.has(filesKey(uploadId))).toBe(false);
      expect(await settled()).toEqual([]);
    });

    it('a copy whose answer was lost (503 after the copy) is cleaned when the upload expires', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key } = await uploaded(parent, parentId);
      storage.failAfterNext('copy');

      await complete(parent, parentId, uploadId).expect(503);
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
      expect(storage.objects.has(filesKey(uploadId))).toBe(true); // the copy exists, nothing uses it yet

      await setExpired(uploadId);
      expect(await deletions.sweep()).toMatchObject({ expired: 1 });
      expect(storage.objects.has(key)).toBe(false);
      expect(storage.objects.has(filesKey(uploadId))).toBe(false);
      expect(await settled()).toEqual([]);
    });

    it('expiry through complete (410) also removes the permanent copy', async () => {
      const parentId = await createParent(parent);
      const { uploadId, bytes } = await uploaded(parent, parentId);
      storage.put(filesKey(uploadId), bytes, MIME('pdf'));
      await setExpired(uploadId);
      await complete(parent, parentId, uploadId).expect(410);
      expect(storage.objects.has(filesKey(uploadId))).toBe(false);
    });

    it('a rejected upload removes the permanent copy too', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId, { bytes: new TextEncoder().encode('not a pdf') });
      storage.put(filesKey(uploadId), 'leftover', MIME('pdf'));
      await complete(parent, parentId, uploadId).expect(422);
      expect(storage.objects.has(filesKey(uploadId))).toBe(false);
    });

    it('deleting the parent removes the pending object and the permanent copy of unfinished uploads', async () => {
      const parentId = await createParent(parent);
      const { uploadId, key, bytes } = await uploaded(parent, parentId);
      storage.put(filesKey(uploadId), bytes, MIME('pdf'));
      await http().delete(`/api/${parent}/${parentId}`).expect(204);
      expect(storage.objects.has(key)).toBe(false);
      expect(storage.objects.has(filesKey(uploadId))).toBe(false);
      expect(await settled()).toEqual([]);
    });
  });

  // =======================================================================
  describe.each(PARENTS)('%s: only the request that holds the claim may write the file row', (parent) => {
    it('a slow request whose claim was taken over gets 409 UPLOAD_IN_PROGRESS and queues nothing; the row matches the stored object', async () => {
      const parentId = await createParent(parent);
      const { uploadId, bytes } = await uploaded(parent, parentId);
      const afterCopy = storage.holdAfterNext('copy');
      const slow = complete(parent, parentId, uploadId).then((res) => res);
      await afterCopy.reached; // A has made the copy and is paused before its final transaction
      await prisma.$executeRaw`UPDATE file_uploads SET claimed_at = now() - interval '6 minutes' WHERE id = ${uploadId}::uuid`;

      const inCheck = storage.holdNext('read'); // B takes over and stops in its check
      const second = complete(parent, parentId, uploadId).then((res) => res);
      await inCheck.reached;
      afterCopy.release();
      const slowRes = await slow;
      expect(slowRes.status).toBe(409);
      expect(slowRes.body).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
      expect((await uploadRow(uploadId)).status).toBe('VERIFYING');
      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
      expect(await outbox()).toEqual([]); // A queued nothing: B owns the key

      inCheck.release();
      const secondRes = await second;
      expect(secondRes.status).toBe(201);
      expect(secondRes.body.checksum).toBe(sha256(bytes));
      const stored = storage.objects.get(fileKeyFor(uploadId, 'pdf'));
      expect(stored && sha256(stored.bytes)).toBe(secondRes.body.checksum);
    });

    it('a request whose claim was taken over and released gets 409 UPLOAD_CHANGED; the copy survives and the next complete works', async () => {
      const parentId = await createParent(parent);
      const { uploadId, bytes } = await uploaded(parent, parentId);
      const afterCopy = storage.holdAfterNext('copy');
      const slow = complete(parent, parentId, uploadId).then((res) => res);
      await afterCopy.reached;
      await prisma.$executeRaw`UPDATE file_uploads SET claimed_at = now() - interval '6 minutes' WHERE id = ${uploadId}::uuid`;

      storage.failNext('read'); // B takes over, fails, and releases its claim
      await complete(parent, parentId, uploadId).expect(503);
      expect((await uploadRow(uploadId)).status).toBe('PENDING');

      afterCopy.release();
      const slowRes = await slow;
      expect(slowRes.status).toBe(409);
      expect(slowRes.body).toMatchObject({ code: 'UPLOAD_CHANGED' });
      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
      expect(await settled()).toEqual([]);
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(true);

      const again = await complete(parent, parentId, uploadId).expect(201);
      expect(again.body.checksum).toBe(sha256(bytes));
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(true);
    });

    it('a failing final transaction frees the claim, queues nothing, and the next complete succeeds', async () => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      const activity = app.get(ActivityService);
      vi.spyOn(activity, 'record').mockRejectedValueOnce(new Error('disk full'));

      await complete(parent, parentId, uploadId).expect(500);
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(true);
      expect(await prisma.noteFile.count()).toBe(0);
      expect(await prisma.resourceFile.count()).toBe(0);
      expect(await outbox()).toEqual([]);

      await complete(parent, parentId, uploadId).expect(201);
      expect(storage.objects.has(fileKeyFor(uploadId, 'pdf'))).toBe(true);
      vi.restoreAllMocks();
    });

    it.each(['P2028', 'P2034'])('a transaction error %s in the final step is a 409 UPLOAD_IN_PROGRESS and frees the claim', async (code) => {
      const parentId = await createParent(parent);
      const { uploadId } = await uploaded(parent, parentId);
      vi.spyOn(prisma, '$transaction').mockRejectedValueOnce(
        new Prisma.PrismaClientKnownRequestError('timeout', { code, clientVersion: 'test' }),
      );

      const res = await complete(parent, parentId, uploadId).expect(409);
      expect(res.body).toMatchObject({ code: 'UPLOAD_IN_PROGRESS' });
      expect(await uploadRow(uploadId)).toMatchObject({ status: 'PENDING', claimedAt: null });
      vi.restoreAllMocks();
      await complete(parent, parentId, uploadId).expect(201);
    });

    it('a queued permanent key survives a sweep while the upload is live, and complete still works', async () => {
      const parentId = await createParent(parent);
      const { uploadId, bytes } = await uploaded(parent, parentId);
      const key = fileKeyFor(uploadId, 'pdf');
      storage.put(key, bytes, MIME('pdf'));
      await prisma.storageDeletion.create({
        data: { objectKey: key, reason: 'ORPHANED_COPY', nextAttemptAt: new Date(Date.now() - 1000) },
      });
      await setClaim(uploadId, '1 second');

      expect(await deletions.sweep()).toMatchObject({ deleted: 0, dropped: 1 });
      expect(storage.objects.has(key)).toBe(true);
      await prisma.$executeRaw`UPDATE file_uploads SET status = 'PENDING', claimed_at = NULL WHERE id = ${uploadId}::uuid`;
      await complete(parent, parentId, uploadId).expect(201);
      expect(storage.objects.has(key)).toBe(true);
    });
  });

  // =======================================================================
  describe('consistency: a replayed PUT and lock order', () => {
    it('a pending object that came back through a replayed PUT is deleted again when the URL is dead', async () => {
      const parentId = await createParent('notes');
      const { uploadId, key, bytes } = await uploaded('notes', parentId);
      await complete('notes', parentId, uploadId).expect(201);
      const created = (await uploadRow(uploadId)).createdAt;

      // The browser replays the PUT with the same URL (valid for 10 minutes).
      storage.put(key, bytes, MIME('pdf'));
      const [row] = await outbox();
      expect(row?.objectKey).toBe(key);
      // First processing already happened (and deleted the object); the row waits for the URL to die.
      expect(Math.abs(row!.nextAttemptAt.getTime() - (created.getTime() + 660_000))).toBeLessThan(2000);
      expect(row?.attempts).toBe(0);

      // Not due yet: nothing happens.
      expect(await deletions.sweep()).toMatchObject({ deleted: 0 });
      expect(storage.objects.has(key)).toBe(true);

      // Due, but the URL is not dead yet: deleted again, the row stays.
      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 1 });
      expect(storage.objects.has(key)).toBe(false);
      expect(await outboxKeys()).toEqual([key]);

      // The URL is dead (11 minutes after creation): the last delete removes the row.
      storage.put(key, bytes, MIME('pdf'));
      await prisma.$executeRaw`UPDATE file_uploads SET created_at = now() - interval '12 minutes'`;
      await prisma.$executeRaw`UPDATE storage_deletions SET next_attempt_at = now() - interval '1 second'`;
      expect(await deletions.sweep()).toMatchObject({ deleted: 1 });
      expect(storage.objects.has(key)).toBe(false);
      expect(await outbox()).toEqual([]);
    });

    it('queueUnfinishedUploads locks the upload rows (and names both objects of each)', async () => {
      const parentId = await createParent('notes');
      const a = await addUpload('notes', parentId, { status: 'PENDING' });
      const b = await addUpload('notes', parentId, { status: 'VERIFYING' });
      await addUpload('notes', parentId, { status: 'COMPLETED' });
      const other = await createParent('notes');
      const foreign = await addUpload('notes', other, { status: 'PENDING' });

      await prisma.$transaction(async (tx) => {
        const keys = await deletions.queueUnfinishedUploads(tx, 'note_id', parentId);
        expect(keys).toEqual(
          [pendingKeyFor(a), fileKeyFor(a, 'pdf'), pendingKeyFor(b), fileKeyFor(b, 'pdf')].sort((x, y) => (x < y ? -1 : 1)),
        );
        for (const id of [a, b]) {
          const lockError = await errorOf(
            prisma.$queryRaw`SELECT id FROM file_uploads WHERE id = ${id}::uuid FOR UPDATE NOWAIT`,
          );
          expect(lockError).toBeDefined();
        }
        // The other parent's upload is not locked.
        expect(await prisma.$queryRaw`SELECT id FROM file_uploads WHERE id = ${foreign}::uuid FOR UPDATE NOWAIT`).toHaveLength(1);
      });
    });

    it('deleting parents while the sweep expires their uploads does not deadlock', async () => {
      for (let round = 0; round < 4; round++) {
        const parents = await Promise.all([createParent('notes'), createParent('notes'), createParent('resources')]);
        for (const [index, parentId] of parents.entries()) {
          const kind: Parent = index === 2 ? 'resources' : 'notes';
          for (let n = 0; n < 3; n++) {
            const id = await addUpload(kind, parentId, { expired: true });
            storage.put(pendingKeyFor(id), 'x', MIME('pdf'));
          }
        }
        const results = await Promise.all([
          ...parents.map((parentId, index) => http().delete(`/api/${index === 2 ? 'resources' : 'notes'}/${parentId}`)),
          deletions.sweep(),
          deletions.sweep(),
        ]);
        for (const result of results.slice(0, 3)) expect((result as { status: number }).status).toBe(204);
      }
      expect(await prisma.fileUpload.count()).toBe(0);
    });
  });
});
