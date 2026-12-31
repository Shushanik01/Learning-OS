import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import { FIXED_DIRECTIONS } from '../../src/directions/fixed-directions.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { createPrismaService, seedFixedDirections, truncateAll } from './helpers.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

describe('Learning directions and topics on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  // Authentication has its own tests; here every request counts as signed in.
  const api = () => request(app.getHttpServer());

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: undefined });
    await app.init();
    finalizeHttp(app);
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await truncateAll(prisma);
    await seedFixedDirections(prisma);
  });

  const slugId = async (slug: string) =>
    (await prisma.learningDirection.findUniqueOrThrow({ where: { slug } })).id;

  async function createDirection(name: string) {
    const res = await api().post('/api/learning-directions').send({ name }).expect(201);
    return res.body.id as string;
  }

  async function createTopic(
    directionId: string,
    name: string,
    extra: Record<string, unknown> = {},
  ) {
    const res = await api()
      .post(`/api/learning-directions/${directionId}/topics`)
      .send({ name, ...extra })
      .expect(201);
    return res.body as { id: string; sortOrder: number; parentTopicId: string | null };
  }

  /** Children of one parent as "name:sortOrder", in the order the API lists them. */
  async function layout(directionId: string, parentId: string | null) {
    const res = await api().get(`/api/learning-directions/${directionId}/topics`).expect(200);
    return (res.body as { name: string; sortOrder: number; parentTopicId: string | null }[])
      .filter((t) => t.parentTopicId === parentId)
      .map((t) => `${t.name}:${t.sortOrder}`);
  }

  const move = (id: string, parentTopicId: string | null, position: number) =>
    api().post(`/api/topics/${id}/move`).send({ parentTopicId, position });

  describe('directions', () => {
    it('lists the fixed directions in table order, then the others by name', async () => {
      await createDirection('Zoology');
      await createDirection('Art');

      const res = await api().get('/api/learning-directions').expect(200);

      expect(res.body.map((d: { name: string }) => d.name)).toEqual([
        ...FIXED_DIRECTIONS.map((d) => d.name),
        'Art',
        'Zoology',
      ]);
      expect(res.body[0]).toMatchObject({
        slug: 'software-engineering',
        isFixed: true,
        description: null,
        color: null,
        status: 'ACTIVE',
      });
      expect(res.body[FIXED_DIRECTIONS.length]).toMatchObject({ slug: null, isFixed: false });
    });

    it('computes progress over leaf topics and counts every status', async () => {
      const id = await slugId('system-design');
      // basics (parent, COMPLETED) -> arrays (leaf, COMPLETED), lists (leaf, IN_PROGRESS)
      const basics = await createTopic(id, 'Basics', { status: 'COMPLETED' });
      await createTopic(id, 'Arrays', { parentTopicId: basics.id, status: 'COMPLETED' });
      await createTopic(id, 'Lists', { parentTopicId: basics.id, status: 'IN_PROGRESS' });
      await createTopic(id, 'Graphs'); // leaf, NOT_STARTED
      await createTopic(id, 'Trees', { status: 'PAUSED' }); // leaf, PAUSED

      const res = await api().get(`/api/learning-directions/${id}`).expect(200);

      expect(res.body.progress).toEqual({
        totalTopics: 5,
        leafTopics: 4,
        completedLeafTopics: 1,
        percent: 25,
        byStatus: { NOT_STARTED: 1, IN_PROGRESS: 1, COMPLETED: 2, PAUSED: 1 },
      });

      const list = await api().get('/api/learning-directions').expect(200);
      const fromList = list.body.find((d: { id: string }) => d.id === id);
      expect(fromList.progress).toEqual(res.body.progress);
      const empty = list.body.find((d: { slug: string }) => d.slug === 'mathematics');
      expect(empty.progress).toEqual({
        totalTopics: 0,
        leafTopics: 0,
        completedLeafTopics: 0,
        percent: 0,
        byStatus: { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
      });
    });

    it('finds a direction by slug, 404 for an unknown slug, 400 for a malformed one', async () => {
      const res = await api().get('/api/learning-directions/by-slug/cloud-devops').expect(200);
      expect(res.body).toMatchObject({ slug: 'cloud-devops', name: 'Cloud & DevOps' });

      const missing = await api().get('/api/learning-directions/by-slug/no-such-thing').expect(404);
      expect(missing.body.code).toBe('NOT_FOUND');
      await api().get('/api/learning-directions/by-slug/Not_A_Slug').expect(400);
    });

    it('creates, reads, updates and deletes a custom direction, and logs create and delete', async () => {
      const created = await api()
        .post('/api/learning-directions')
        .send({ name: '  Philosophy  ', description: '   ', color: '#A1B2C3', status: 'PAUSED' })
        .expect(201);
      expect(created.body).toMatchObject({
        slug: null,
        isFixed: false,
        name: 'Philosophy',
        description: null,
        color: '#A1B2C3',
        status: 'PAUSED',
      });
      expect(created.body.progress.totalTopics).toBe(0);

      const patched = await api()
        .patch(`/api/learning-directions/${created.body.id}`)
        .send({ name: 'Ethics', description: 'Moral philosophy', color: null })
        .expect(200);
      expect(patched.body).toMatchObject({ name: 'Ethics', description: 'Moral philosophy', color: null });

      await api().delete(`/api/learning-directions/${created.body.id}`).expect(204);
      await api().get(`/api/learning-directions/${created.body.id}`).expect(404);

      const log = await prisma.activityLog.findMany({
        where: { entityId: created.body.id },
        orderBy: { createdAt: 'asc' },
      });
      expect(log.map((l) => [l.actionType, l.entityType, l.description])).toEqual([
        ['DIRECTION_CREATED', 'learning_direction', 'Created learning direction "Philosophy"'],
        ['DIRECTION_DELETED', 'learning_direction', 'Deleted learning direction "Ethics"'],
      ]);
    });

    it('answers 409 for a duplicate name, on create and on rename', async () => {
      const dup = await api()
        .post('/api/learning-directions')
        .send({ name: 'Mathematics' })
        .expect(409);
      expect(dup.body.code).toBe('CONFLICT');
      expect(dup.body.message).toMatch(/already exists/);

      const id = await createDirection('Biology');
      await api().patch(`/api/learning-directions/${id}`).send({ name: 'Mathematics' }).expect(409);
    });

    it('refuses to rename a fixed direction but accepts the same name and other edits', async () => {
      const id = await slugId('mathematics');
      const renamed = await api()
        .patch(`/api/learning-directions/${id}`)
        .send({ name: 'Maths' })
        .expect(409);
      expect(renamed.body.message).toMatch(/fixed/);

      const ok = await api()
        .patch(`/api/learning-directions/${id}`)
        .send({ name: 'Mathematics', color: '#112233', status: 'COMPLETED' })
        .expect(200);
      expect(ok.body).toMatchObject({ name: 'Mathematics', color: '#112233', status: 'COMPLETED', slug: 'mathematics' });
    });

    it('refuses to delete a fixed direction', async () => {
      const id = await slugId('mathematics');
      await api().delete(`/api/learning-directions/${id}`).expect(409);
      expect(await prisma.learningDirection.count({ where: { id } })).toBe(1);
    });

    it('refuses to delete a direction that still has topics', async () => {
      const id = await createDirection('Biology');
      await createTopic(id, 'Cells');

      const res = await api().delete(`/api/learning-directions/${id}`).expect(409);
      expect(res.body.code).toBe('CONFLICT');
      expect(await prisma.activityLog.count({ where: { actionType: 'DIRECTION_DELETED' } })).toBe(0);
    });

    it('answers 404 for unknown directions', async () => {
      await api().get(`/api/learning-directions/${MISSING_ID}`).expect(404);
      await api().patch(`/api/learning-directions/${MISSING_ID}`).send({ color: null }).expect(404);
      await api().delete(`/api/learning-directions/${MISSING_ID}`).expect(404);
      await api().get(`/api/learning-directions/${MISSING_ID}/topics`).expect(404);
      await api().post(`/api/learning-directions/${MISSING_ID}/topics`).send({ name: 'X' }).expect(404);
    });

    it('rejects invalid input with 400', async () => {
      const id = await slugId('mathematics');
      const post = (body: object) => api().post('/api/learning-directions').send(body);

      const unknownKey = await post({ name: 'X', slug: 'hacked' }).expect(400);
      expect(unknownKey.body.code).toBe('VALIDATION_FAILED');
      await post({ name: '   ' }).expect(400);
      await post({ name: 'x'.repeat(151) }).expect(400);
      await post({ name: 'X', color: 'red' }).expect(400);
      await post({ name: 'X', status: 'ARCHIVED' }).expect(400);
      await api().patch(`/api/learning-directions/${id}`).send({}).expect(400);
      await api().patch(`/api/learning-directions/${id}`).send({ slug: 'other' }).expect(400);
      await api().get('/api/learning-directions/not-a-uuid').expect(400);
      expect((await prisma.learningDirection.findUniqueOrThrow({ where: { id } })).slug).toBe('mathematics');
    });
  });

  describe('topics', () => {
    let dir: string;
    beforeEach(async () => {
      dir = await slugId('software-engineering');
    });

    it('appends new topics as the last sibling, per parent', async () => {
      const a = await createTopic(dir, 'A');
      const b = await createTopic(dir, 'B');
      const child = await createTopic(dir, 'Child', { parentTopicId: a.id });
      const c = await createTopic(dir, 'C');

      expect([a.sortOrder, b.sortOrder, c.sortOrder]).toEqual([0, 1, 2]);
      expect(child.sortOrder).toBe(0);
      expect(child.parentTopicId).toBe(a.id);
    });

    it('returns the contract shape and lists topics ordered by sortOrder, name, id', async () => {
      const res = await api()
        .post(`/api/learning-directions/${dir}/topics`)
        .send({ name: ' Graphs ', description: '', difficulty: 'ADVANCED' })
        .expect(201);
      expect(Object.keys(res.body).sort((x, y) => x.localeCompare(y))).toEqual([
        'createdAt', 'description', 'difficulty', 'directionId', 'id', 'name',
        'parentTopicId', 'sortOrder', 'status', 'updatedAt',
      ]);
      expect(res.body).toMatchObject({
        directionId: dir,
        parentTopicId: null,
        name: 'Graphs',
        description: null,
        difficulty: 'ADVANCED',
        status: 'NOT_STARTED',
        sortOrder: 0,
      });

      const one = await api().get(`/api/topics/${res.body.id}`).expect(200);
      expect(one.body).toEqual(res.body);
      await api().get(`/api/topics/${MISSING_ID}`).expect(404);
    });

    it('answers 404 for a missing parent and for a parent in another direction', async () => {
      const other = await slugId('mathematics');
      const foreign = await createTopic(other, 'Algebra');

      await api()
        .post(`/api/learning-directions/${dir}/topics`)
        .send({ name: 'X', parentTopicId: MISSING_ID })
        .expect(404);
      await api()
        .post(`/api/learning-directions/${dir}/topics`)
        .send({ name: 'X', parentTopicId: foreign.id })
        .expect(404);

      const mine = await createTopic(dir, 'Mine');
      await move(mine.id, foreign.id, 0).expect(404);
      await move(mine.id, MISSING_ID, 0).expect(404);
      await move(MISSING_ID, null, 0).expect(404);
      expect(await prisma.topic.count({ where: { directionId: dir } })).toBe(1);
    });

    it('answers 409 for a sibling with the same name, but allows it under another parent', async () => {
      const a = await createTopic(dir, 'A');
      await createTopic(dir, 'Intro');

      const root = await api()
        .post(`/api/learning-directions/${dir}/topics`)
        .send({ name: 'Intro' })
        .expect(409);
      expect(root.body.message).toMatch(/"Intro"/);

      await createTopic(dir, 'Intro', { parentTopicId: a.id });
      const twin = await createTopic(dir, 'Other');
      await api().patch(`/api/topics/${twin.id}`).send({ name: 'Intro' }).expect(409);
      // renaming a topic to its own name is not a clash
      await api().patch(`/api/topics/${twin.id}`).send({ name: 'Other' }).expect(200);
    });

    it('patches fields and writes TOPIC_STATUS_CHANGED only when the status changes', async () => {
      const t = await createTopic(dir, 'Graphs');
      const count = (actionType: string) => prisma.activityLog.count({ where: { actionType } });

      const renamed = await api()
        .patch(`/api/topics/${t.id}`)
        .send({ name: 'Graph theory', difficulty: 'INTERMEDIATE', description: 'Nodes and edges' })
        .expect(200);
      expect(renamed.body).toMatchObject({ name: 'Graph theory', difficulty: 'INTERMEDIATE' });
      await api().patch(`/api/topics/${t.id}`).send({ status: 'NOT_STARTED' }).expect(200);
      expect(await count('TOPIC_STATUS_CHANGED')).toBe(0);

      await api().patch(`/api/topics/${t.id}`).send({ status: 'IN_PROGRESS' }).expect(200);
      const log = await prisma.activityLog.findMany({ where: { actionType: 'TOPIC_STATUS_CHANGED' } });
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entityType: 'topic',
        entityId: t.id,
        metadata: { from: 'NOT_STARTED', to: 'IN_PROGRESS' },
      });
      expect(log[0]?.description).toContain('"Graph theory"');
    });

    it('records TOPIC_CREATED and TOPIC_DELETED', async () => {
      const t = await createTopic(dir, 'Graphs');
      await api().delete(`/api/topics/${t.id}`).expect(204);

      const log = await prisma.activityLog.findMany({ orderBy: { createdAt: 'asc' } });
      expect(log.map((l) => [l.actionType, l.entityId, l.description])).toEqual([
        ['TOPIC_CREATED', t.id, 'Created topic "Graphs"'],
        ['TOPIC_DELETED', t.id, 'Deleted topic "Graphs"'],
      ]);
    });

    it('refuses to delete a topic with subtopics, and deletes it once they are gone', async () => {
      const parent = await createTopic(dir, 'Parent');
      const child = await createTopic(dir, 'Child', { parentTopicId: parent.id });

      const res = await api().delete(`/api/topics/${parent.id}`).expect(409);
      expect(res.body.message).toBe('Delete or move its subtopics first');
      expect(await prisma.activityLog.count({ where: { actionType: 'TOPIC_DELETED' } })).toBe(0);

      await api().delete(`/api/topics/${child.id}`).expect(204);
      await api().delete(`/api/topics/${parent.id}`).expect(204);
      await api().delete(`/api/topics/${parent.id}`).expect(404);
    });

    it('rejects invalid topic input with 400', async () => {
      const t = await createTopic(dir, 'Graphs');
      const post = (body: object) => api().post(`/api/learning-directions/${dir}/topics`).send(body);

      await post({ name: 'X', sortOrder: 3 }).expect(400);
      await post({ name: '' }).expect(400);
      await post({ name: 'X', parentTopicId: 'nope' }).expect(400);
      await post({ name: 'X', difficulty: 'EXPERT' }).expect(400);
      await api().patch(`/api/topics/${t.id}`).send({}).expect(400);
      await api().patch(`/api/topics/${t.id}`).send({ parentTopicId: null }).expect(400);
      await api().patch(`/api/topics/${t.id}`).send({ sortOrder: 1 }).expect(400);
      await api().patch('/api/topics/not-a-uuid').send({ name: 'X' }).expect(400);
      await move(t.id, null, -1).expect(400);
      await move(t.id, null, 1.5).expect(400);
      await api().post(`/api/topics/${t.id}/move`).send({ position: 0 }).expect(400);
      await api().post(`/api/topics/${t.id}/move`).send({ parentTopicId: null, position: 0, extra: 1 }).expect(400);
    });

    describe('move', () => {
      it('reorders within the same parent and renumbers 0..n-1', async () => {
        const a = await createTopic(dir, 'A');
        await createTopic(dir, 'B');
        await createTopic(dir, 'C');
        await createTopic(dir, 'D');

        const res = await move(a.id, null, 2).expect(200);
        expect(res.body).toMatchObject({ id: a.id, parentTopicId: null, sortOrder: 2 });
        expect(await layout(dir, null)).toEqual(['B:0', 'C:1', 'A:2', 'D:3']);

        const first = await createTopic(dir, 'E');
        await move(first.id, null, 0).expect(200);
        expect(await layout(dir, null)).toEqual(['E:0', 'B:1', 'C:2', 'A:3', 'D:4']);
      });

      it('clamps a position beyond the end to last', async () => {
        const a = await createTopic(dir, 'A');
        await createTopic(dir, 'B');
        await createTopic(dir, 'C');

        const res = await move(a.id, null, 999).expect(200);
        expect(res.body.sortOrder).toBe(2);
        expect(await layout(dir, null)).toEqual(['B:0', 'C:1', 'A:2']);
      });

      it('re-parents and renumbers both the new and the old sibling lists', async () => {
        const a = await createTopic(dir, 'A');
        const b = await createTopic(dir, 'B');
        await createTopic(dir, 'C');
        const a1 = await createTopic(dir, 'A1', { parentTopicId: a.id });
        await createTopic(dir, 'A2', { parentTopicId: a.id });
        await createTopic(dir, 'A3', { parentTopicId: a.id });

        // A1 out of A (old list A2, A3 closes the gap) into the middle of the root list.
        const res = await move(a1.id, null, 1).expect(200);
        expect(res.body).toMatchObject({ parentTopicId: null, sortOrder: 1 });
        expect(await layout(dir, null)).toEqual(['A:0', 'A1:1', 'B:2', 'C:3']);
        expect(await layout(dir, a.id)).toEqual(['A2:0', 'A3:1']);

        // And into another parent, at the front.
        await move(a1.id, b.id, 0).expect(200);
        expect(await layout(dir, b.id)).toEqual(['A1:0']);
        expect(await layout(dir, null)).toEqual(['A:0', 'B:1', 'C:2']);
      });

      it('treats a move to the same place as a 200 no-op', async () => {
        await createTopic(dir, 'A');
        const b = await createTopic(dir, 'B');
        const before = await prisma.topic.findUniqueOrThrow({ where: { id: b.id } });

        const res = await move(b.id, null, 1).expect(200);
        expect(res.body).toMatchObject({ id: b.id, sortOrder: 1 });
        const after = await prisma.topic.findUniqueOrThrow({ where: { id: b.id } });
        expect(after.updatedAt).toEqual(before.updatedAt);
        expect(await layout(dir, null)).toEqual(['A:0', 'B:1']);

        // A position past the end of a list the topic is already last in is the same place too.
        await move(b.id, null, 50).expect(200);
        expect(await layout(dir, null)).toEqual(['A:0', 'B:1']);
      });

      it('does not touch updated_at of siblings that only changed place', async () => {
        const a = await createTopic(dir, 'A');
        const b = await createTopic(dir, 'B');
        const before = await prisma.topic.findUniqueOrThrow({ where: { id: b.id } });

        await move(a.id, null, 1).expect(200);

        const after = await prisma.topic.findUniqueOrThrow({ where: { id: b.id } });
        expect(after.sortOrder).toBe(0);
        expect(after.updatedAt).toEqual(before.updatedAt);
      });

      it('answers 409 when the new parent is the topic itself or one of its descendants', async () => {
        const a = await createTopic(dir, 'A');
        const b = await createTopic(dir, 'B', { parentTopicId: a.id });
        const c = await createTopic(dir, 'C', { parentTopicId: b.id });

        const self = await move(a.id, a.id, 0).expect(409);
        expect(self.body.code).toBe('CONFLICT');
        await move(a.id, b.id, 0).expect(409);
        await move(a.id, c.id, 0).expect(409);
        await move(b.id, c.id, 0).expect(409);

        const rows = await prisma.topic.findMany({ orderBy: { name: 'asc' } });
        expect(rows.map((r) => r.parentTopicId)).toEqual([null, a.id, b.id]);
      });

      it('answers 409 for a name clash under the new parent and leaves the data unchanged', async () => {
        const a = await createTopic(dir, 'A');
        await createTopic(dir, 'Intro', { parentTopicId: a.id });
        const rootIntro = await createTopic(dir, 'Intro');

        const res = await move(rootIntro.id, a.id, 0).expect(409);
        expect(res.body.message).toMatch(/"Intro"/);
        expect(await layout(dir, null)).toEqual(['A:0', 'Intro:1']);
      });

      it('keeps parallel hierarchy writes consistent', async () => {
        const a = await createTopic(dir, 'A');
        const b = await createTopic(dir, 'B');

        // Opposite moves at the same moment: exactly one may win, never a cycle.
        const [ab, ba] = await Promise.all([move(a.id, b.id, 0), move(b.id, a.id, 0)]);
        expect([ab.status, ba.status].sort((x, y) => x - y)).toEqual([200, 409]);

        // Parallel creates all get distinct, consecutive positions.
        const root = await createTopic(dir, 'Root');
        await Promise.all(
          ['x1', 'x2', 'x3', 'x4', 'x5'].map((name) =>
            api()
              .post(`/api/learning-directions/${dir}/topics`)
              .send({ name, parentTopicId: root.id })
              .expect(201),
          ),
        );
        const orders = (await prisma.topic.findMany({ where: { parentTopicId: root.id } }))
          .map((t) => t.sortOrder)
          .sort((x, y) => x - y);
        expect(orders).toEqual([0, 1, 2, 3, 4]);
      });
    });
  });

  describe('text that PostgreSQL cannot store', () => {
    it('answers 400 (not 500) for NUL characters and writes nothing', async () => {
      const dir = await slugId('software-engineering');
      const t = await createTopic(dir, 'Graphs');
      const directionsBefore = await prisma.learningDirection.count();

      const created = await api()
        .post('/api/learning-directions')
        .send({ name: 'a\u0000b' })
        .expect(400);
      expect(created.body.code).toBe('VALIDATION_FAILED');

      const patched = await api()
        .patch(`/api/learning-directions/${dir}`)
        .send({ description: 'a\u0000b' })
        .expect(400);
      expect(patched.body.code).toBe('VALIDATION_FAILED');

      const topic = await api()
        .post(`/api/learning-directions/${dir}/topics`)
        .send({ name: 'a\u0000b' })
        .expect(400);
      expect(topic.body.code).toBe('VALIDATION_FAILED');

      expect(await prisma.learningDirection.count()).toBe(directionsBefore);
      expect((await prisma.learningDirection.findUniqueOrThrow({ where: { id: dir } })).description).toBeNull();
      expect(await prisma.topic.count()).toBe(1);
      expect((await prisma.topic.findUniqueOrThrow({ where: { id: t.id } })).name).toBe('Graphs');
    });
  });

  describe('direction lock', () => {
    const WAIT_MS = 300;
    const pending = Symbol('pending');

    /**
     * Holds FOR UPDATE on the direction row from a second connection pool, runs
     * `send` meanwhile, and proves the request does not finish until the lock is
     * released. A service that forgot the lock would answer within milliseconds.
     */
    async function expectWaitsForLock(directionId: string, send: () => PromiseLike<{ status: number }>) {
      const other = createPrismaService();
      let release: () => void = () => undefined;
      const hold = new Promise<void>((resolve) => {
        release = resolve;
      });
      let locked: () => void = () => undefined;
      const lockTaken = new Promise<void>((resolve) => {
        locked = resolve;
      });
      const outer = other.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM learning_directions WHERE id = ${directionId}::uuid FOR UPDATE`;
          locked();
          await hold;
        },
        { timeout: 20_000 },
      );
      let response: Promise<{ status: number }> | undefined;
      try {
        await lockTaken;
        response = Promise.resolve(send());
        const early = await Promise.race([
          response,
          new Promise<typeof pending>((resolve) => setTimeout(() => resolve(pending), WAIT_MS)),
        ]);
        expect(early).toBe(pending);
        release();
        await outer;
        return await response;
      } finally {
        release();
        await outer.catch(() => undefined);
        await response?.catch(() => undefined);
        await other.onModuleDestroy();
      }
    }

    it('makes topic create wait while another transaction holds the direction row', async () => {
      const dir = await slugId('software-engineering');
      const res = await expectWaitsForLock(dir, () =>
        api().post(`/api/learning-directions/${dir}/topics`).send({ name: 'Waited' }),
      );
      expect(res.status).toBe(201);
      expect(await prisma.topic.count({ where: { directionId: dir } })).toBe(1);
    });

    it('makes topic move wait while another transaction holds the direction row', async () => {
      const dir = await slugId('software-engineering');
      const a = await createTopic(dir, 'A');
      await createTopic(dir, 'B');

      const res = await expectWaitsForLock(dir, () => move(a.id, null, 1));
      expect(res.status).toBe(200);
      expect(await layout(dir, null)).toEqual(['B:0', 'A:1']);
    });
  });
});
