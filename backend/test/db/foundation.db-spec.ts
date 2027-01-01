import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { resolveError } from '../../src/common/filters/global-exception.filter.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { createPrismaService, errorOf, truncateAll } from './helpers.js';

const prisma = createPrismaService();

function isPrismaCode(error: unknown, code: string): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError && error.code === code
  );
}

async function direction(name: string) {
  return prisma.learningDirection.create({ data: { name } });
}

describe('Database foundation', () => {
  beforeEach(() => truncateAll(prisma));
  afterAll(() => prisma.onModuleDestroy());

  describe('migrations and schema', () => {
    it('has applied every migration in the repository, none failed or rolled back', async () => {
      const onDisk = readdirSync('prisma/migrations', { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const applied = await prisma.$queryRaw<
        { migration_name: string; finished_at: Date | null; rolled_back_at: Date | null }[]
      >`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations ORDER BY migration_name`;

      expect(applied.map((m) => m.migration_name)).toEqual(onDisk);
      for (const migration of applied) {
        expect(migration.finished_at).not.toBeNull();
        expect(migration.rolled_back_at).toBeNull();
      }
    });

    it('has one table per model in schema.prisma', async () => {
      const models = readFileSync('prisma/schema.prisma', 'utf8').match(
        /^model \w+ /gm,
      );
      const tables = await prisma.$queryRaw<{ n: bigint }[]>`
        SELECT count(*) AS n FROM pg_tables
        WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;

      // + FileUpload, StorageDeletion (Phase 4), LearningSession, LearningSessionPause (Phase 5),
      // DsaPattern, DsaProblem, DsaPatternProblem, DsaProblemAttempt (Phase 6.2)
      expect(models).toHaveLength(29);
      expect(Number(tables[0]?.n)).toBe(models?.length);
    });

    it('fills in ids, timestamps and defaults', async () => {
      const created = await direction('Backend');
      const topic = await prisma.topic.create({
        data: { directionId: created.id, name: 'Closures' },
      });

      expect(created.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(created.status).toBe('ACTIVE');
      expect(created.createdAt).toBeInstanceOf(Date);
      expect(Math.abs(Date.now() - created.createdAt.getTime())).toBeLessThan(
        60_000,
      );
      expect(topic.status).toBe('NOT_STARTED');
      expect(topic.sortOrder).toBe(0);
    });

    it('rejects a value outside a native enum', async () => {
      const error = await errorOf(
        prisma.$executeRaw`INSERT INTO learning_directions (id, name, status, updated_at)
          VALUES (gen_random_uuid(), 'X', 'ARCHIVED'::direction_status, now())`,
      );
      expect(error).toBeDefined();
    });
  });

  describe('hand-written constraints (invisible to Prisma)', () => {
    it('keeps sibling topic names unique, root topics included (NULLS NOT DISTINCT)', async () => {
      const a = await direction('A');
      const b = await direction('B');
      const root = await prisma.topic.create({
        data: { directionId: a.id, name: 'Intro' },
      });

      // Same name at the root of the same direction: only NULLS NOT DISTINCT stops it.
      const dupRoot = await errorOf(
        prisma.topic.create({ data: { directionId: a.id, name: 'Intro' } }),
      );
      expect(isPrismaCode(dupRoot, 'P2002')).toBe(true);

      await prisma.topic.create({ data: { directionId: b.id, name: 'Intro' } });
      const child = await prisma.topic.create({
        data: { directionId: a.id, parentTopicId: root.id, name: 'Intro' },
      });
      expect(child.parentTopicId).toBe(root.id);

      const dupChild = await errorOf(
        prisma.topic.create({
          data: { directionId: a.id, parentTopicId: root.id, name: 'Intro' },
        }),
      );
      expect(isPrismaCode(dupChild, 'P2002')).toBe(true);
    });

    it('keeps tag names unique regardless of case', async () => {
      await prisma.tag.create({ data: { name: 'Docker' } });

      const error = await errorOf(prisma.tag.create({ data: { name: 'docker' } }));
      expect(isPrismaCode(error, 'P2002')).toBe(true);
      await prisma.tag.create({ data: { name: 'Docker Compose' } });
    });

    it.each([
      ['a direction', (color: string | null) => prisma.learningDirection.create({ data: { name: `d${color}`, color } })],
      ['a tag', (color: string | null) => prisma.tag.create({ data: { name: `t${color}`, color } })],
    ])('accepts only #RRGGBB colours on %s', async (_label, create) => {
      await create('#1a2B3c');
      await create(null);

      for (const bad of ['red', '#12345', '#GGGGGG', '1a2b3c', '#1a2b3cff']) {
        expect(await errorOf(create(bad)), `colour ${bad}`).toBeDefined();
      }
    });

    it('does not let a topic be its own parent', async () => {
      const dir = await direction('A');
      const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

      const error = await errorOf(
        prisma.topic.create({
          data: { id, directionId: dir.id, parentTopicId: id, name: 'Loop' },
        }),
      );
      expect(error).toBeDefined();
      expect(await prisma.topic.count()).toBe(0);
    });

    it('does not accept a negative file size', async () => {
      const note = await prisma.note.create({ data: { title: 'N' } });
      const file = (fileSize: bigint, name: string) => {
        const id = randomUUID();
        return prisma.noteFile.create({
          data: {
            id,
            noteId: note.id,
            fileName: name,
            storageName: `${id}.pdf`,
            filePath: `files/${id}.pdf`,
            mimeType: 'application/pdf',
            fileSize,
          },
        });
      };

      // Since Phase 4 an empty file is refused too (size must be 1 .. 25 MB).
      expect(await errorOf(file(0n, 'empty.pdf'))).toBeDefined();
      expect(await errorOf(file(-1n, 'bad.pdf'))).toBeDefined();
      await file(1n, 'one.pdf');
    });
  });

  describe('relations', () => {
    it('requires a child topic to be in the same direction as its parent', async () => {
      const a = await direction('A');
      const b = await direction('B');
      const parent = await prisma.topic.create({
        data: { directionId: a.id, name: 'Parent' },
      });

      const error = await errorOf(
        prisma.topic.create({
          data: { directionId: b.id, parentTopicId: parent.id, name: 'Child' },
        }),
      );
      expect(isPrismaCode(error, 'P2003')).toBe(true);
    });

    it('refuses to delete a direction that still has topics, or a topic that still has children', async () => {
      const a = await direction('A');
      const parent = await prisma.topic.create({
        data: { directionId: a.id, name: 'Parent' },
      });
      const child = await prisma.topic.create({
        data: { directionId: a.id, parentTopicId: parent.id, name: 'Child' },
      });

      expect(
        isPrismaCode(
          await errorOf(prisma.learningDirection.delete({ where: { id: a.id } })),
          'P2003',
        ),
      ).toBe(true);
      expect(
        isPrismaCode(
          await errorOf(prisma.topic.delete({ where: { id: parent.id } })),
          'P2003',
        ),
      ).toBe(true);

      await prisma.topic.delete({ where: { id: child.id } });
      await prisma.topic.delete({ where: { id: parent.id } });
      await prisma.learningDirection.delete({ where: { id: a.id } });
    });

    it('refuses to delete a note that still has file rows, so R2 objects are not orphaned', async () => {
      const note = await prisma.note.create({ data: { title: 'N' } });
      const fileId = randomUUID();
      const file = await prisma.noteFile.create({
        data: {
          id: fileId,
          noteId: note.id,
          fileName: 'a.pdf',
          storageName: `${fileId}.pdf`,
          filePath: `files/${fileId}.pdf`,
          mimeType: 'application/pdf',
          fileSize: 1n,
        },
      });

      const error = await errorOf(prisma.note.delete({ where: { id: note.id } }));
      expect(isPrismaCode(error, 'P2003')).toBe(true);

      await prisma.noteFile.delete({ where: { id: file.id } });
      await prisma.note.delete({ where: { id: note.id } });
    });

    it('removes link rows with their note, but keeps the topic', async () => {
      const dir = await direction('A');
      const topic = await prisma.topic.create({
        data: { directionId: dir.id, name: 'T' },
      });
      const note = await prisma.note.create({
        data: { title: 'N', topics: { create: { topicId: topic.id } } },
      });
      expect(await prisma.noteTopic.count()).toBe(1);

      await prisma.note.delete({ where: { id: note.id } });

      expect(await prisma.noteTopic.count()).toBe(0);
      expect(await prisma.topic.count()).toBe(1);
    });

    it('keeps account emails unique', async () => {
      await prisma.appUser.create({ data: { email: 'me@example.com', passwordHash: 'x' } });
      const error = await errorOf(
        prisma.appUser.create({ data: { email: 'me@example.com', passwordHash: 'y' } }),
      );
      expect(isPrismaCode(error, 'P2002')).toBe(true);
    });
  });

  describe('real database errors become API errors', () => {
    it('maps a unique violation to 409 CONFLICT', async () => {
      await prisma.tag.create({ data: { name: 'x' } });
      const error = await errorOf(prisma.tag.create({ data: { name: 'X' } }));

      expect(resolveError(error)).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    });

    it('maps a foreign-key or RESTRICT violation to 409 CONFLICT', async () => {
      const a = await direction('A');
      await prisma.topic.create({ data: { directionId: a.id, name: 'T' } });
      const error = await errorOf(
        prisma.learningDirection.delete({ where: { id: a.id } }),
      );

      expect(resolveError(error)).toMatchObject({ statusCode: 409, code: 'CONFLICT' });
    });

    it('maps a missing record to 404 NOT_FOUND', async () => {
      const error = await errorOf(
        prisma.topic.update({
          where: { id: '3f2504e0-4f89-41d3-9a0c-0305e82c3301' },
          data: { name: 'x' },
        }),
      );

      expect(resolveError(error)).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
    });

    it('answers a CHECK violation with 500 and no database details', async () => {
      // Zod rejects bad colours first, so reaching this means a missing check.
      const error = await errorOf(
        prisma.tag.create({ data: { name: 'c', color: 'red' } }),
      );
      const resolved = resolveError(error);

      expect(resolved.statusCode).toBe(500);
      expect(JSON.stringify(resolved)).not.toMatch(/check|constraint|tags/i);
    });
  });
});
