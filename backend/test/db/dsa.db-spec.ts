import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../../src/app.module.js';
import { AuthGuard } from '../../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from '../../src/config/http.js';
import { dbViolationOf } from '../../src/common/db-errors.js';
import { DSA_CLOCK } from '../../src/dsa/dsa-clock.js';
import { isPatternLinkViolation, isTitleTakenViolation } from '../../src/dsa/dsa.errors.js';
import { Prisma } from '../../src/generated/prisma/client.js';
import { PrismaService } from '../../src/prisma/prisma.service.js';
import { errorOf, seedDsaPatterns, seedFixedDirections, truncateAll } from './helpers.js';

const MISSING_ID = '00000000-0000-4000-8000-000000000000';

/** The 14 patterns of SRS section 6, in the order the migration seeds them. */
const SEEDED = [
  'Arrays & Hashing',
  'Two Pointers',
  'Sliding Window',
  'Binary Search',
  'Stack',
  'Linked List',
  'Trees',
  'Heap / Priority Queue',
  'Backtracking',
  'Graphs',
  'Dynamic Programming',
  'Greedy',
  'Intervals',
  'Tries',
];

/** A moment on one fixed day, so the tests read like a timetable. */
const T = (hhmm: string, day = '02') => new Date(`2026-03-${day}T${hhmm}:00Z`);

/** The clock the service uses. The tests decide what time it is. */
const clock = {
  current: T('08:00'),
  now() {
    return new Date(this.current);
  },
  set(hhmm: string, day = '02') {
    this.current = T(hhmm, day);
  },
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('DSA on the real database', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  /** Pattern ids by name (dsa_patterns.id, not the topic id). */
  let pattern: Record<string, string>;
  let dsaDirectionId: string;

  const api = () => request(app.getHttpServer());
  const base = '/api/dsa';

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      // These tests are about DSA, not about signing in.
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .overrideProvider(DSA_CLOCK)
      .useValue(clock)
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
    await seedDsaPatterns(prisma);
    clock.set('08:00');
    const rows = await prisma.dsaPattern.findMany({ include: { topic: true } });
    pattern = Object.fromEntries(rows.map((row) => [row.topic.name, row.id]));
    dsaDirectionId = (await prisma.learningDirection.findUniqueOrThrow({ where: { slug: 'dsa' } })).id;
  });

  // ---------------------------------------------------------------- helpers

  let counter = 0;
  /** Creates a problem through the API; any body field can be overridden. */
  const makeProblem = async (body: Record<string, unknown> = {}) => {
    counter += 1;
    const patternId = pattern['Arrays & Hashing'];
    const res = await api()
      .post(`${base}/problems`)
      .send({ title: `Problem ${counter}`, difficulty: 'EASY', patternIds: [patternId], primaryPatternId: patternId, ...body })
      .expect(201);
    return res.body as { id: string; status: string; title: string; patterns: { id: string; isPrimary: boolean }[] };
  };

  const attempt = (problemId: string, body: Record<string, unknown> = { result: 'SOLVED' }) =>
    api().post(`${base}/problems/${problemId}/attempts`).send(body);
  const problemOf = async (id: string) => (await api().get(`${base}/problems/${id}`).expect(200)).body;
  const statusOf = async (id: string) => (await problemOf(id)).status as string;
  const activity = (actionType: string) =>
    prisma.activityLog.findMany({ where: { actionType }, orderBy: { createdAt: 'asc' } });
  const links = (problemId: string) =>
    prisma.dsaPatternProblem.findMany({ where: { problemId }, orderBy: { patternId: 'asc' } });
  const topicIdOf = async (patternId: string) =>
    (await prisma.dsaPattern.findUniqueOrThrow({ where: { id: patternId } })).topicId;

  // ------------------------------------------------------------ constraints

  describe('hand-written database rules', () => {
    const rawProblem = (title: string) => prisma.dsaProblem.create({ data: { title, difficulty: 'EASY' } });

    it('refuses a second problem whose title differs only in case, and the error is recognisable', async () => {
      await rawProblem('Two Sum');

      const error = await errorOf(rawProblem('two SUM'));

      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect(dbViolationOf(error)).toEqual({ sqlState: '23505', constraint: 'dsa_problems_title_lower_key' });
      expect(isTitleTakenViolation(error)).toBe(true);
    });

    it('allows at most one primary pattern per problem, but any number of other links', async () => {
      const problem = await rawProblem('Two Sum');
      await prisma.dsaPatternProblem.create({
        data: { patternId: pattern['Arrays & Hashing'], problemId: problem.id, isPrimary: true },
      });

      const error = await errorOf(
        prisma.dsaPatternProblem.create({
          data: { patternId: pattern['Two Pointers'], problemId: problem.id, isPrimary: true },
        }),
      );
      expect(dbViolationOf(error)).toEqual({ sqlState: '23505', constraint: 'dsa_pattern_problems_one_primary_key' });

      await prisma.dsaPatternProblem.create({
        data: { patternId: pattern['Two Pointers'], problemId: problem.id, isPrimary: false },
      });
      await prisma.dsaPatternProblem.create({
        data: { patternId: pattern['Stack'], problemId: problem.id, isPrimary: false },
      });
    });

    it('lets two different problems each have a primary in the same pattern', async () => {
      const a = await rawProblem('A');
      const b = await rawProblem('B');
      for (const problem of [a, b]) {
        await prisma.dsaPatternProblem.create({
          data: { patternId: pattern['Graphs'], problemId: problem.id, isPrimary: true },
        });
      }
    });

    it('accepts 1 and 86400 seconds of time spent and refuses 0 and 86401', async () => {
      const problem = await rawProblem('Two Sum');
      const log = (timeSpentSeconds: number | null) =>
        prisma.dsaProblemAttempt.create({
          data: { problemId: problem.id, result: 'SOLVED', attemptedAt: T('09:00'), timeSpentSeconds },
        });

      await log(1);
      await log(86_400);
      await log(null);
      for (const bad of [0, 86_401, -5]) {
        expect(String(await errorOf(log(bad)))).toMatch(/dsa_problem_attempts_time_spent_check/);
      }
    });

    it('refuses a link to a pattern that is gone, and the error names the foreign key', async () => {
      const problem = await rawProblem('Two Sum');

      const error = await errorOf(
        prisma.dsaPatternProblem.create({ data: { patternId: MISSING_ID, problemId: problem.id } }),
      );

      expect(isPatternLinkViolation(error)).toBe(true);
    });
  });

  // ------------------------------------------------------------------- seed

  describe('the seeded patterns', () => {
    it('are the 14 SRS patterns, root topics of the dsa direction, in SRS order', async () => {
      const topics = await prisma.topic.findMany({
        where: { directionId: dsaDirectionId },
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
      });

      expect(topics.map((t) => t.name)).toEqual(SEEDED);
      expect(topics.every((t) => t.parentTopicId === null)).toBe(true);
      expect(topics.map((t) => t.sortOrder)).toEqual(SEEDED.map((_, index) => index));
      expect(await prisma.dsaPattern.count()).toBe(14);
    });

    it('each have a description and no problems yet', async () => {
      const res = await api().get(`${base}/patterns`).expect(200);

      expect(res.body.map((p: { name: string }) => p.name)).toEqual(SEEDED);
      for (const item of res.body) {
        expect(item).toMatchObject({ problemCount: 0, solvedCount: 0, reviewCount: 0 });
        expect(typeof item.description).toBe('string');
      }
      expect(Object.keys(res.body[0]).sort()).toEqual([
        'description',
        'id',
        'name',
        'problemCount',
        'reviewCount',
        'solvedCount',
        'sortOrder',
        'topicId',
      ]);
    });

    it('can be seeded again without changing anything (the migration can run twice)', async () => {
      const before = await prisma.topic.findMany({ where: { directionId: dsaDirectionId }, orderBy: { id: 'asc' } });

      await seedDsaPatterns(prisma);
      await seedDsaPatterns(prisma);

      const after = await prisma.topic.findMany({ where: { directionId: dsaDirectionId }, orderBy: { id: 'asc' } });
      expect(after).toEqual(before);
      expect(await prisma.dsaPattern.count()).toBe(14);
    });

    it('reuse a root topic of the same name that the user already made, and append after other topics', async () => {
      await truncateAll(prisma);
      await seedFixedDirections(prisma);
      const dsa = await prisma.learningDirection.findUniqueOrThrow({ where: { slug: 'dsa' } });
      const mine = await prisma.topic.create({ data: { directionId: dsa.id, name: 'Graphs', sortOrder: 0 } });
      await prisma.topic.create({ data: { directionId: dsa.id, name: 'My own', sortOrder: 1 } });

      await seedDsaPatterns(prisma);

      const graphs = await prisma.dsaPattern.findUniqueOrThrow({ where: { topicId: mine.id } });
      expect(graphs.topicId).toBe(mine.id);
      expect(await prisma.topic.count({ where: { directionId: dsa.id, name: 'Graphs' } })).toBe(1);
      expect(await prisma.dsaPattern.count()).toBe(14);
      const first = await prisma.topic.findFirstOrThrow({ where: { directionId: dsa.id, name: 'Arrays & Hashing' } });
      expect(first.sortOrder).toBe(2);
    });
  });

  // --------------------------------------------------------------- patterns

  describe('POST /dsa/patterns', () => {
    it('creates a root topic of dsa, appended last, with its pattern row, and logs it', async () => {
      const res = await api()
        .post(`${base}/patterns`)
        .send({ name: '  Monotonic Stack ', description: 'Next greater element' })
        .expect(201);

      expect(res.body).toMatchObject({
        name: 'Monotonic Stack',
        description: 'Next greater element',
        sortOrder: 14,
        problemCount: 0,
        solvedCount: 0,
        reviewCount: 0,
      });
      const topic = await prisma.topic.findUniqueOrThrow({ where: { id: res.body.topicId } });
      expect(topic).toMatchObject({ directionId: dsaDirectionId, parentTopicId: null, name: 'Monotonic Stack' });
      expect(await prisma.dsaPattern.count({ where: { id: res.body.id, topicId: topic.id } })).toBe(1);

      const log = await activity('DSA_PATTERN_CREATED');
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entityType: 'dsa_pattern',
        entityId: res.body.id,
        description: 'Added pattern "Monotonic Stack"',
        metadata: { topicId: topic.id },
      });

      const list = await api().get(`${base}/patterns`).expect(200);
      expect(list.body).toHaveLength(15);
      expect(list.body[14].name).toBe('Monotonic Stack');
    });

    it('stores an empty description as null', async () => {
      const res = await api().post(`${base}/patterns`).send({ name: 'Bit Tricks', description: '  ' }).expect(201);
      expect(res.body.description).toBeNull();
    });

    it('answers 409 CONFLICT when a root topic of dsa has the name, and creates nothing', async () => {
      const res = await api().post(`${base}/patterns`).send({ name: 'Graphs' }).expect(409);

      expect(res.body).toMatchObject({
        statusCode: 409,
        code: 'CONFLICT',
        message: 'A topic named "Graphs" already exists here',
      });
      expect(await prisma.dsaPattern.count()).toBe(14);
      expect(await activity('DSA_PATTERN_CREATED')).toHaveLength(0);
    });

    it('two patterns created at the same moment get different positions', async () => {
      const [a, b] = await Promise.all([
        api().post(`${base}/patterns`).send({ name: 'Alpha' }),
        api().post(`${base}/patterns`).send({ name: 'Beta' }),
      ]);

      expect([a.status, b.status]).toEqual([201, 201]);
      expect([a.body.sortOrder, b.body.sortOrder].sort((x, y) => x - y)).toEqual([14, 15]);
    });

    it('shows a rename and a reorder made through the topic routes', async () => {
      const topicId = await topicIdOf(pattern['Graphs']);

      await api().patch(`/api/topics/${topicId}`).send({ name: 'Graph Theory', description: 'BFS and DFS' }).expect(200);
      await api().post(`/api/topics/${topicId}/move`).send({ parentTopicId: null, position: 0 }).expect(200);

      const list = (await api().get(`${base}/patterns`).expect(200)).body;
      expect(list[0]).toMatchObject({
        id: pattern['Graphs'],
        name: 'Graph Theory',
        description: 'BFS and DFS',
        sortOrder: 0,
      });
      expect(list.map((p: { sortOrder: number }) => p.sortOrder)).toEqual(Array.from({ length: 14 }, (_, i) => i));
    });
  });

  // ------------------------------------------------- topic route rules (§6)

  describe('the topic routes of the dsa direction', () => {
    it('refuses a new topic in dsa with 409 DSA_TOPICS_ARE_PATTERNS, but not in other directions', async () => {
      const res = await api()
        .post(`/api/learning-directions/${dsaDirectionId}/topics`)
        .send({ name: 'Anything' })
        .expect(409);
      expect(res.body).toMatchObject({
        code: 'DSA_TOPICS_ARE_PATTERNS',
        message: 'Topics of Data Structures & Algorithms are its patterns. Add a pattern on the DSA page.',
      });
      expect(await prisma.topic.count({ where: { directionId: dsaDirectionId } })).toBe(14);

      const other = await prisma.learningDirection.findUniqueOrThrow({ where: { slug: 'system-design' } });
      await api().post(`/api/learning-directions/${other.id}/topics`).send({ name: 'Caching' }).expect(201);
    });

    it('refuses to move a pattern under another topic with 409 PATTERN_STAYS_TOP_LEVEL', async () => {
      const topicId = await topicIdOf(pattern['Graphs']);
      const parentId = await topicIdOf(pattern['Trees']);

      const res = await api()
        .post(`/api/topics/${topicId}/move`)
        .send({ parentTopicId: parentId, position: 0 })
        .expect(409);

      expect(res.body).toMatchObject({
        code: 'PATTERN_STAYS_TOP_LEVEL',
        message: 'A DSA pattern stays at the top level.',
      });
      expect((await prisma.topic.findUniqueOrThrow({ where: { id: topicId } })).parentTopicId).toBeNull();
    });

    it('still lets a topic of another direction move under a parent', async () => {
      const other = await prisma.learningDirection.findUniqueOrThrow({ where: { slug: 'system-design' } });
      const a = await prisma.topic.create({ data: { directionId: other.id, name: 'A' } });
      const b = await prisma.topic.create({ data: { directionId: other.id, name: 'B' } });

      await api().post(`/api/topics/${b.id}/move`).send({ parentTopicId: a.id, position: 0 }).expect(200);
    });

    it('refuses to delete a pattern that has problems, and keeps it', async () => {
      await makeProblem({ patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
      const topicId = await topicIdOf(pattern['Graphs']);

      const res = await api().delete(`/api/topics/${topicId}`).expect(409);

      expect(res.body).toMatchObject({
        code: 'PATTERN_HAS_PROBLEMS',
        message: 'This pattern still has problems. Move them to another pattern or delete them first.',
      });
      expect(await prisma.topic.count({ where: { id: topicId } })).toBe(1);
      expect(await prisma.dsaPattern.count({ where: { id: pattern['Graphs'] } })).toBe(1);
    });

    it('deletes a pattern without problems with its topic, detaches its sessions, and logs TOPIC_DELETED', async () => {
      const topicId = await topicIdOf(pattern['Tries']);
      const session = await prisma.learningSession.create({
        data: {
          directionId: dsaDirectionId,
          topicId,
          sessionType: 'MANUAL',
          startedAt: T('09:00'),
          endedAt: T('10:00'),
          durationSeconds: 3600,
        },
      });

      await api().delete(`/api/topics/${topicId}`).expect(204);

      expect(await prisma.topic.count({ where: { id: topicId } })).toBe(0);
      expect(await prisma.dsaPattern.count({ where: { id: pattern['Tries'] } })).toBe(0);
      expect((await prisma.learningSession.findUniqueOrThrow({ where: { id: session.id } })).topicId).toBeNull();
      expect(await activity('TOPIC_DELETED')).toHaveLength(1);
      expect((await api().get(`${base}/patterns`).expect(200)).body).toHaveLength(13);
    });

    it('lets the pattern go once its problems are deleted', async () => {
      const problem = await makeProblem({ patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
      const topicId = await topicIdOf(pattern['Graphs']);
      await api().delete(`/api/topics/${topicId}`).expect(409);

      await api().delete(`${base}/problems/${problem.id}`).expect(204);
      await api().delete(`/api/topics/${topicId}`).expect(204);
    });

    it('keeps the dsa direction fixed: it cannot be renamed or deleted', async () => {
      await api().patch(`/api/learning-directions/${dsaDirectionId}`).send({ name: 'DSA' }).expect(409);
      await api().delete(`/api/learning-directions/${dsaDirectionId}`).expect(409);
    });

    it('lists the dsa direction between cs-fundamentals and cyber-security', async () => {
      const res = await api().get('/api/learning-directions').expect(200);
      const slugs = res.body.map((d: { slug: string }) => d.slug);
      expect(slugs.indexOf('dsa')).toBe(slugs.indexOf('cs-fundamentals') + 1);
      expect(slugs.indexOf('cyber-security')).toBe(slugs.indexOf('dsa') + 1);
    });
  });

  // ---------------------------------------- pattern delete racing a link (§7)

  describe('deleting a pattern at the very moment a problem is linked to it', () => {
    it('delete first: the link gets 404 "Pattern not found", the pattern is gone, nothing half-written', async () => {
      const topicId = await topicIdOf(pattern['Tries']);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let deleted!: () => void;
      const deletedFlag = new Promise<void>((resolve) => (deleted = resolve));

      // The delete runs but is not committed yet: the pattern still looks alive to everyone else.
      const deleter = prisma.$transaction(async (tx) => {
        await tx.topic.delete({ where: { id: topicId } });
        deleted();
        await gate;
      });
      await deletedFlag;

      const creating = api()
        .post(`${base}/problems`)
        .send({ title: 'Late', difficulty: 'EASY', patternIds: [pattern['Tries']], primaryPatternId: pattern['Tries'] })
        .then((res) => res);
      await sleep(400);
      release();
      await deleter;
      const res = await creating;

      expect(res.status).toBe(404);
      expect(res.body).toMatchObject({ code: 'NOT_FOUND', message: 'Pattern not found' });
      expect(await prisma.dsaProblem.count()).toBe(0);
      expect(await prisma.dsaPattern.count({ where: { id: pattern['Tries'] } })).toBe(0);
    });

    it('link first: the delete gets 409 PATTERN_HAS_PROBLEMS, and the pattern and the problem stay', async () => {
      const topicId = await topicIdOf(pattern['Tries']);
      let release!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      let linked!: () => void;
      const linkedFlag = new Promise<void>((resolve) => (linked = resolve));

      // The link is written but not committed yet: the delete's own check cannot see it.
      const linker = prisma.$transaction(async (tx) => {
        const problem = await tx.dsaProblem.create({ data: { title: 'Early', difficulty: 'EASY' } });
        await tx.dsaPatternProblem.create({
          data: { patternId: pattern['Tries'], problemId: problem.id, isPrimary: true },
        });
        linked();
        await gate;
      });
      await linkedFlag;

      const deleting = api()
        .delete(`/api/topics/${topicId}`)
        .then((res) => res);
      await sleep(400);
      release();
      await linker;
      const res = await deleting;

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({ code: 'PATTERN_HAS_PROBLEMS' });
      expect(await prisma.topic.count({ where: { id: topicId } })).toBe(1);
      expect(await prisma.dsaPatternProblem.count({ where: { patternId: pattern['Tries'] } })).toBe(1);
    });

    it('recognises the real database error of a cascade stopped by a problem link', async () => {
      await makeProblem({ patternIds: [pattern['Tries']], primaryPatternId: pattern['Tries'] });

      const error = await errorOf(prisma.topic.delete({ where: { id: await topicIdOf(pattern['Tries']) } }));

      expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
      expect((error as Prisma.PrismaClientKnownRequestError).code).toBe('P2003');
      expect(isPatternLinkViolation(error)).toBe(true);
    });

    it('answers every one of several racing rounds with one of the two allowed outcomes, never a 500', async () => {
      for (let round = 0; round < 6; round += 1) {
        const created = await api().post(`${base}/patterns`).send({ name: `Race ${round}` }).expect(201);
        const [deleteRes, problemRes] = await Promise.all([
          api().delete(`/api/topics/${created.body.topicId}`),
          api()
            .post(`${base}/problems`)
            .send({
              title: `Racer ${round}`,
              difficulty: 'EASY',
              patternIds: [created.body.id],
              primaryPatternId: created.body.id,
            }),
        ]);

        const deleteFirst = deleteRes.status === 204 && problemRes.status === 404;
        const linkFirst = deleteRes.status === 409 && problemRes.status === 201;
        expect(deleteFirst || linkFirst, `round ${round}: ${deleteRes.status} / ${problemRes.status}`).toBe(true);
        if (linkFirst) expect(deleteRes.body.code).toBe('PATTERN_HAS_PROBLEMS');
      }
    });
  });

  // --------------------------------------------------------------- problems

  describe('problems', () => {
    it('creates a problem with two patterns, the primary first, and logs it', async () => {
      const res = await api()
        .post(`${base}/problems`)
        .send({
          title: '  Two Sum  ',
          difficulty: 'EASY',
          description: 'Find two numbers',
          platform: 'LeetCode',
          problemUrl: 'https://leetcode.com/problems/two-sum/',
          solutionUrl: '',
          patternIds: [pattern['Two Pointers'], pattern['Arrays & Hashing']],
          primaryPatternId: pattern['Arrays & Hashing'],
        })
        .expect(201);

      expect(res.body).toMatchObject({
        title: 'Two Sum',
        difficulty: 'EASY',
        status: 'NOT_STARTED',
        description: 'Find two numbers',
        platform: 'LeetCode',
        problemUrl: 'https://leetcode.com/problems/two-sum/',
        solutionUrl: null,
        attemptCount: 0,
        lastAttemptAt: null,
        lastResult: null,
        attempts: [],
      });
      expect(res.body.patterns.map((p: { name: string; isPrimary: boolean }) => [p.name, p.isPrimary])).toEqual([
        ['Arrays & Hashing', true],
        ['Two Pointers', false],
      ]);
      expect(res.body.patterns[0]).toEqual({
        id: pattern['Arrays & Hashing'],
        topicId: await topicIdOf(pattern['Arrays & Hashing']),
        name: 'Arrays & Hashing',
        isPrimary: true,
      });

      const log = await activity('DSA_PROBLEM_CREATED');
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entityType: 'dsa_problem',
        entityId: res.body.id,
        description: 'Added problem "Two Sum"',
        metadata: { difficulty: 'EASY' },
      });
    });

    it('takes a starting status on create', async () => {
      const problem = await makeProblem({ status: 'REVIEW' });
      expect(problem.status).toBe('REVIEW');
    });

    it('appends each problem at the end of its pattern (sortOrder max + 1)', async () => {
      const a = await makeProblem({
        patternIds: [pattern['Graphs'], pattern['Trees']],
        primaryPatternId: pattern['Graphs'],
      });
      const b = await makeProblem({ patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
      const c = await makeProblem({ patternIds: [pattern['Trees']], primaryPatternId: pattern['Trees'] });

      const order = async (patternId: string) =>
        (await prisma.dsaPatternProblem.findMany({ where: { patternId }, orderBy: { sortOrder: 'asc' } })).map(
          (row) => [row.problemId, row.sortOrder],
        );
      expect(await order(pattern['Graphs'])).toEqual([
        [a.id, 0],
        [b.id, 1],
      ]);
      expect(await order(pattern['Trees'])).toEqual([
        [a.id, 0],
        [c.id, 1],
      ]);
    });

    it('answers 404 "Pattern not found" for an unknown pattern and creates nothing', async () => {
      const res = await api()
        .post(`${base}/problems`)
        .send({
          title: 'X',
          difficulty: 'EASY',
          patternIds: [pattern['Graphs'], MISSING_ID],
          primaryPatternId: pattern['Graphs'],
        })
        .expect(404);

      expect(res.body).toMatchObject({ code: 'NOT_FOUND', message: 'Pattern not found' });
      expect(await prisma.dsaProblem.count()).toBe(0);
      expect(await prisma.dsaPatternProblem.count()).toBe(0);
      expect(await activity('DSA_PROBLEM_CREATED')).toHaveLength(0);
    });

    it('answers 409 PROBLEM_TITLE_TAKEN for the same title in another case, and creates nothing', async () => {
      await makeProblem({ title: 'Two Sum' });

      const res = await api()
        .post(`${base}/problems`)
        .send({
          title: 'tWo sUm',
          difficulty: 'HARD',
          patternIds: [pattern['Graphs']],
          primaryPatternId: pattern['Graphs'],
        })
        .expect(409);

      expect(res.body).toMatchObject({
        code: 'PROBLEM_TITLE_TAKEN',
        message: 'A problem with this title already exists.',
      });
      expect(await prisma.dsaProblem.count()).toBe(1);
      expect(await prisma.dsaPatternProblem.count({ where: { patternId: pattern['Graphs'] } })).toBe(0);
      expect(await activity('DSA_PROBLEM_CREATED')).toHaveLength(1);
    });

    it('answers 404 for an unknown problem', async () => {
      await api().get(`${base}/problems/${MISSING_ID}`).expect(404);
      await api().patch(`${base}/problems/${MISSING_ID}`).send({ title: 'x' }).expect(404);
      await api().delete(`${base}/problems/${MISSING_ID}`).expect(404);
    });

    describe('PATCH', () => {
      it('changes the plain fields and clears optional ones with null or an empty string', async () => {
        const problem = await makeProblem({
          description: 'old',
          platform: 'LeetCode',
          problemUrl: 'https://a.example/p',
        });

        const res = await api()
          .patch(`${base}/problems/${problem.id}`)
          .send({
            title: 'Renamed',
            difficulty: 'HARD',
            description: null,
            platform: '',
            solutionUrl: 'https://a.example/s',
          })
          .expect(200);

        expect(res.body).toMatchObject({
          title: 'Renamed',
          difficulty: 'HARD',
          description: null,
          platform: null,
          problemUrl: 'https://a.example/p',
          solutionUrl: 'https://a.example/s',
        });
      });

      it("lets a problem change only the case of its own title, but not take another problem's", async () => {
        const a = await makeProblem({ title: 'Two Sum' });
        await makeProblem({ title: 'Three Sum' });

        await api().patch(`${base}/problems/${a.id}`).send({ title: 'two sum' }).expect(200);
        const res = await api().patch(`${base}/problems/${a.id}`).send({ title: 'THREE SUM' }).expect(409);

        expect(res.body.code).toBe('PROBLEM_TITLE_TAKEN');
        expect((await problemOf(a.id)).title).toBe('two sum');
      });

      it('replaces the links: kept links keep their sortOrder, new ones are appended, removed ones go', async () => {
        const x = await makeProblem({
          patternIds: [pattern['Graphs'], pattern['Trees']],
          primaryPatternId: pattern['Graphs'],
        });
        const y = await makeProblem({ patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
        const z = await makeProblem({ patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
        // Graphs: x 0, y 1, z 2. Trees: x 0.

        // y keeps Graphs (sortOrder 1), gains Trees and Stack, and Stack becomes primary.
        const res = await api()
          .patch(`${base}/problems/${y.id}`)
          .send({
            patternIds: [pattern['Graphs'], pattern['Trees'], pattern['Stack']],
            primaryPatternId: pattern['Stack'],
          })
          .expect(200);

        expect(res.body.patterns.map((p: { name: string; isPrimary: boolean }) => [p.name, p.isPrimary])).toEqual([
          ['Stack', true],
          ['Trees', false],
          ['Graphs', false],
        ]);
        const rows = Object.fromEntries(
          (await links(y.id)).map((row) => [row.patternId, [row.sortOrder, row.isPrimary]]),
        );
        expect(rows).toEqual({
          [pattern['Graphs']]: [1, false],
          [pattern['Trees']]: [1, false], // appended after x (0)
          [pattern['Stack']]: [0, true],
        });

        // x drops Graphs and keeps Trees as primary: the Graphs link is gone, z's order is untouched.
        await api()
          .patch(`${base}/problems/${x.id}`)
          .send({ patternIds: [pattern['Trees']], primaryPatternId: pattern['Trees'] })
          .expect(200);
        expect((await links(x.id)).map((row) => [row.patternId, row.isPrimary, row.sortOrder])).toEqual([
          [pattern['Trees'], true, 0],
        ]);
        expect((await links(z.id))[0]?.sortOrder).toBe(2);
      });

      it('moves the primary alone to another linked pattern, always leaving exactly one', async () => {
        const problem = await makeProblem({
          patternIds: [pattern['Graphs'], pattern['Trees']],
          primaryPatternId: pattern['Graphs'],
        });

        const res = await api()
          .patch(`${base}/problems/${problem.id}`)
          .send({ primaryPatternId: pattern['Trees'] })
          .expect(200);

        expect(res.body.patterns.map((p: { name: string; isPrimary: boolean }) => [p.name, p.isPrimary])).toEqual([
          ['Trees', true],
          ['Graphs', false],
        ]);
        expect((await links(problem.id)).filter((row) => row.isPrimary)).toHaveLength(1);
      });

      it('answers 400 PRIMARY_PATTERN_NOT_LINKED for a primary alone that is not one of the patterns', async () => {
        const problem = await makeProblem();

        const res = await api()
          .patch(`${base}/problems/${problem.id}`)
          .send({ primaryPatternId: pattern['Trees'] })
          .expect(400);

        expect(res.body).toMatchObject({
          statusCode: 400,
          code: 'PRIMARY_PATTERN_NOT_LINKED',
          message: "The primary pattern must be one of the problem's patterns.",
        });
        expect((await links(problem.id)).map((row) => row.patternId)).toEqual([pattern['Arrays & Hashing']]);
      });

      it('answers 400 VALIDATION_FAILED for patternIds without a primary, or a primary outside them', async () => {
        const problem = await makeProblem();
        for (const body of [
          { patternIds: [pattern['Trees']] },
          { patternIds: [pattern['Trees']], primaryPatternId: pattern['Graphs'] },
        ]) {
          const res = await api().patch(`${base}/problems/${problem.id}`).send(body).expect(400);
          expect(res.body.code).toBe('VALIDATION_FAILED');
        }
      });

      it('answers 404 for an unknown pattern and changes nothing at all', async () => {
        const problem = await makeProblem({ title: 'Stays' });

        const res = await api()
          .patch(`${base}/problems/${problem.id}`)
          .send({ title: 'Changed', patternIds: [pattern['Trees'], MISSING_ID], primaryPatternId: pattern['Trees'] })
          .expect(404);

        expect(res.body.message).toBe('Pattern not found');
        const after = await problemOf(problem.id);
        expect(after.title).toBe('Stays');
        expect(after.patterns.map((p: { id: string }) => p.id)).toEqual([pattern['Arrays & Hashing']]);
      });

      it('moves updatedAt when only the links change', async () => {
        const problem = await makeProblem();
        const before = await prisma.dsaProblem.findUniqueOrThrow({ where: { id: problem.id } });

        await api()
          .patch(`${base}/problems/${problem.id}`)
          .send({ patternIds: [pattern['Trees']], primaryPatternId: pattern['Trees'] })
          .expect(200);

        const after = await prisma.dsaProblem.findUniqueOrThrow({ where: { id: problem.id } });
        expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
      });

      it('sets the status by hand to any value and logs only a real change', async () => {
        const problem = await makeProblem({ title: 'Two Sum' });

        await api().patch(`${base}/problems/${problem.id}`).send({ status: 'REVIEW' }).expect(200);
        await api().patch(`${base}/problems/${problem.id}`).send({ status: 'REVIEW' }).expect(200);
        await api().patch(`${base}/problems/${problem.id}`).send({ status: 'NOT_STARTED' }).expect(200);
        await api().patch(`${base}/problems/${problem.id}`).send({ title: 'Two Sum II' }).expect(200);

        const log = await activity('DSA_PROBLEM_STATUS_CHANGED');
        expect(log.map((row) => [row.description, row.metadata])).toEqual([
          ['Marked "Two Sum" as Review', { from: 'NOT_STARTED', to: 'REVIEW' }],
          ['Marked "Two Sum" as Not started', { from: 'REVIEW', to: 'NOT_STARTED' }],
        ]);
        expect(await statusOf(problem.id)).toBe('NOT_STARTED');
      });
    });

    describe('DELETE', () => {
      it('removes the problem, its attempts and its links, keeps the patterns, and logs the attempt count', async () => {
        const problem = await makeProblem({
          title: 'Two Sum',
          patternIds: [pattern['Graphs'], pattern['Trees']],
          primaryPatternId: pattern['Graphs'],
        });
        await attempt(problem.id).expect(201);
        await attempt(problem.id, { result: 'FAILED' }).expect(201);

        await api().delete(`${base}/problems/${problem.id}`).expect(204);

        expect(await prisma.dsaProblem.count()).toBe(0);
        expect(await prisma.dsaProblemAttempt.count()).toBe(0);
        expect(await prisma.dsaPatternProblem.count()).toBe(0);
        expect(await prisma.dsaPattern.count()).toBe(14);
        await api().get(`${base}/problems/${problem.id}`).expect(404);
        const log = await activity('DSA_PROBLEM_DELETED');
        expect(log).toHaveLength(1);
        expect(log[0]).toMatchObject({ description: 'Deleted problem "Two Sum"', metadata: { attemptCount: 2 } });
      });

      it('lets the title be used again afterwards', async () => {
        const problem = await makeProblem({ title: 'Two Sum' });
        await api().delete(`${base}/problems/${problem.id}`).expect(204);
        await makeProblem({ title: 'Two Sum' });
      });
    });
  });

  // --------------------------------------------------------------- attempts

  describe('attempts and the status rules', () => {
    it('a solved attempt makes a new problem SOLVED and returns the attempt with the updated problem', async () => {
      const problem = await makeProblem({ title: 'Two Sum' });
      clock.set('09:30');

      const res = await attempt(problem.id, {
        result: 'SOLVED',
        timeSpentSeconds: 900,
        approachNotes: ' hash map ',
        mistakes: '',
        solutionNotes: 'O(n)',
      }).expect(201);

      expect(res.body.attempt).toMatchObject({
        problemId: problem.id,
        result: 'SOLVED',
        timeSpentSeconds: 900,
        approachNotes: 'hash map',
        mistakes: null,
        solutionNotes: 'O(n)',
        attemptedAt: T('09:30').toISOString(),
      });
      expect(res.body.problem).toMatchObject({
        id: problem.id,
        status: 'SOLVED',
        attemptCount: 1,
        lastResult: 'SOLVED',
        lastAttemptAt: T('09:30').toISOString(),
      });
      expect(res.body.problem.attempts.map((a: { id: string }) => a.id)).toEqual([res.body.attempt.id]);

      const log = await activity('DSA_ATTEMPT_LOGGED');
      expect(log).toHaveLength(1);
      expect(log[0]).toMatchObject({
        entityType: 'dsa_problem',
        entityId: problem.id,
        description: 'Solved "Two Sum"',
        metadata: {
          attemptId: res.body.attempt.id,
          result: 'SOLVED',
          timeSpentSeconds: 900,
          statusFrom: 'NOT_STARTED',
          statusTo: 'SOLVED',
        },
      });
      // No notes in the activity log.
      expect(JSON.stringify(log[0])).not.toContain('hash map');
    });

    it('a failed attempt makes a new problem IN_PROGRESS and is described as not solved', async () => {
      const problem = await makeProblem({ title: 'Two Sum' });

      const res = await attempt(problem.id, { result: 'FAILED' }).expect(201);

      expect(res.body.problem.status).toBe('IN_PROGRESS');
      expect(res.body.attempt.timeSpentSeconds).toBeNull();
      const log = await activity('DSA_ATTEMPT_LOGGED');
      expect(log[0]?.description).toBe('Attempted "Two Sum" (not solved)');
      expect(log[0]?.metadata).toMatchObject({ result: 'FAILED', statusFrom: 'NOT_STARTED', statusTo: 'IN_PROGRESS' });
    });

    it('follows the whole life of a problem: in progress, solved, review, solved again', async () => {
      const problem = await makeProblem();
      const statuses: string[] = [];
      const steps = [
        ['09:00', 'FAILED'],
        ['10:00', 'SOLVED'],
        ['11:00', 'FAILED'],
        ['12:00', 'FAILED'],
        ['13:00', 'SOLVED'],
      ] as const;
      for (const [hhmm, result] of steps) {
        clock.set(hhmm);
        statuses.push((await attempt(problem.id, { result }).expect(201)).body.problem.status);
      }
      expect(statuses).toEqual(['IN_PROGRESS', 'SOLVED', 'REVIEW', 'REVIEW', 'SOLVED']);
    });

    it('a failed attempt after a hand-set status still means REVIEW when an earlier attempt solved it', async () => {
      const problem = await makeProblem();
      clock.set('09:00');
      await attempt(problem.id, { result: 'SOLVED' }).expect(201);
      await api().patch(`${base}/problems/${problem.id}`).send({ status: 'IN_PROGRESS' }).expect(200);
      clock.set('10:00');

      const res = await attempt(problem.id, { result: 'FAILED' }).expect(201);

      expect(res.body.problem.status).toBe('REVIEW');
    });

    it('a failed attempt on a problem the user marked SOLVED by hand means REVIEW', async () => {
      const problem = await makeProblem({ status: 'SOLVED' });

      expect((await attempt(problem.id, { result: 'FAILED' }).expect(201)).body.problem.status).toBe('REVIEW');
    });

    it('an attempt dated before the latest one leaves the status alone', async () => {
      const problem = await makeProblem();
      clock.set('12:00');
      await attempt(problem.id, { result: 'SOLVED' }).expect(201);
      expect(await statusOf(problem.id)).toBe('SOLVED');

      // Logged late: it happened yesterday, so it says nothing about the current state.
      const failed = await attempt(problem.id, { result: 'FAILED', attemptedAt: '2026-03-01T09:00:00Z' }).expect(201);
      expect(failed.body.problem.status).toBe('SOLVED');

      await api().patch(`${base}/problems/${problem.id}`).send({ status: 'IN_PROGRESS' }).expect(200);
      const solved = await attempt(problem.id, { result: 'SOLVED', attemptedAt: '2026-03-01T08:00:00Z' }).expect(201);
      expect(solved.body.problem.status).toBe('IN_PROGRESS');

      // The status was not rewritten by the two late attempts.
      const log = await activity('DSA_ATTEMPT_LOGGED');
      expect(log.map((row) => (row.metadata as { statusTo: string }).statusTo)).toEqual([
        'SOLVED',
        'SOLVED',
        'IN_PROGRESS',
      ]);
    });

    it('an attempt that ties with the latest one counts as the latest', async () => {
      clock.set('12:00'); // after every attempt below, or they would be "in the future"
      const problem = await makeProblem();
      await attempt(problem.id, { result: 'FAILED', attemptedAt: '2026-03-02T09:00:00Z' }).expect(201);

      const res = await attempt(problem.id, { result: 'SOLVED', attemptedAt: '2026-03-02T09:00:00Z' }).expect(201);

      expect(res.body.problem.status).toBe('SOLVED');
    });

    it('lists the attempts newest first and reports the latest in the summary fields', async () => {
      clock.set('12:00'); // after every attempt below, or they would be "in the future"
      const problem = await makeProblem();
      const first = await attempt(problem.id, { result: 'SOLVED', attemptedAt: '2026-03-02T09:00:00Z' }).expect(201);
      const second = await attempt(problem.id, { result: 'FAILED', attemptedAt: '2026-03-02T11:00:00Z' }).expect(201);
      const middle = await attempt(problem.id, { result: 'FAILED', attemptedAt: '2026-03-02T10:00:00Z' }).expect(201);

      const detail = await problemOf(problem.id);

      expect(detail.attempts.map((a: { id: string }) => a.id)).toEqual([
        second.body.attempt.id,
        middle.body.attempt.id,
        first.body.attempt.id,
      ]);
      expect(detail).toMatchObject({
        attemptCount: 3,
        lastResult: 'FAILED',
        lastAttemptAt: '2026-03-02T11:00:00.000Z',
      });
    });

    it('dates an attempt with the clock when no time is sent, and takes an offset', async () => {
      const problem = await makeProblem();
      clock.set('14:00');
      const now = await attempt(problem.id, { result: 'FAILED' }).expect(201);
      const offset = await attempt(problem.id, {
        result: 'FAILED',
        attemptedAt: '2026-03-02T10:00:00+02:00',
      }).expect(201);

      expect(now.body.attempt.attemptedAt).toBe('2026-03-02T14:00:00.000Z');
      expect(offset.body.attempt.attemptedAt).toBe('2026-03-02T08:00:00.000Z');
    });

    it('refuses a time more than five minutes ahead of the clock and writes nothing', async () => {
      const problem = await makeProblem();
      clock.set('10:00');

      const res = await attempt(problem.id, { result: 'SOLVED', attemptedAt: '2026-03-02T10:05:01Z' }).expect(400);

      expect(res.body).toMatchObject({
        statusCode: 400,
        code: 'INVALID_ATTEMPT_TIME',
        message: 'The attempt time cannot be in the future.',
      });
      expect(await prisma.dsaProblemAttempt.count()).toBe(0);
      expect(await statusOf(problem.id)).toBe('NOT_STARTED');
      expect(await activity('DSA_ATTEMPT_LOGGED')).toHaveLength(0);
    });

    it('allows exactly five minutes ahead (clock drift)', async () => {
      const problem = await makeProblem();
      clock.set('10:00');
      await attempt(problem.id, { result: 'SOLVED', attemptedAt: '2026-03-02T10:05:00Z' }).expect(201);
    });

    it('answers 404 for an unknown problem and writes nothing', async () => {
      await attempt(MISSING_ID).expect(404);
      expect(await prisma.dsaProblemAttempt.count()).toBe(0);
    });

    it('applies two attempts logged at the same moment one after the other', async () => {
      const problem = await makeProblem();

      const [a, b] = await Promise.all([
        attempt(problem.id, { result: 'FAILED' }),
        attempt(problem.id, { result: 'SOLVED' }),
      ]);

      expect([a.status, b.status]).toEqual([201, 201]);
      expect(await prisma.dsaProblemAttempt.count({ where: { problemId: problem.id } })).toBe(2);
      // One of them went first (NOT_STARTED -> something) and the other saw its result.
      const steps = (await activity('DSA_ATTEMPT_LOGGED')).map(
        (row) => row.metadata as { statusFrom: string; statusTo: string },
      );
      const first = steps.find((s) => s.statusFrom === 'NOT_STARTED');
      const second = steps.find((s) => s !== first);
      expect(first).toBeDefined();
      expect(second?.statusFrom).toBe(first?.statusTo);
      // FAILED first gives SOLVED at the end; SOLVED first gives REVIEW (the failed one saw it solved).
      expect(['SOLVED', 'REVIEW']).toContain(await statusOf(problem.id));
      expect(await statusOf(problem.id)).toBe(second?.statusTo);
    });

    it('three failed attempts at once end in one consistent status', async () => {
      const problem = await makeProblem();

      await Promise.all([
        attempt(problem.id, { result: 'FAILED' }),
        attempt(problem.id, { result: 'FAILED' }),
        attempt(problem.id, { result: 'FAILED' }),
      ]);

      expect(await statusOf(problem.id)).toBe('IN_PROGRESS');
      const froms = (await activity('DSA_ATTEMPT_LOGGED')).map(
        (row) => (row.metadata as { statusFrom: string }).statusFrom,
      );
      expect(froms.filter((from) => from === 'NOT_STARTED')).toHaveLength(1);
    });

    describe('PATCH and DELETE of an attempt', () => {
      it('edits time spent and the notes, and clears them with null', async () => {
        const problem = await makeProblem();
        const logged = await attempt(problem.id, { result: 'FAILED', timeSpentSeconds: 60, mistakes: 'x' }).expect(201);
        const id = logged.body.attempt.id;

        const res = await api()
          .patch(`${base}/attempts/${id}`)
          .send({ timeSpentSeconds: 120, approachNotes: ' two pointers ', mistakes: null })
          .expect(200);

        expect(res.body).toMatchObject({
          id,
          result: 'FAILED',
          timeSpentSeconds: 120,
          approachNotes: 'two pointers',
          mistakes: null,
          attemptedAt: logged.body.attempt.attemptedAt,
        });
        expect(await statusOf(problem.id)).toBe('IN_PROGRESS');
        expect(await activity('DSA_ATTEMPT_LOGGED')).toHaveLength(1);
      });

      it('refuses to change the result or the time, and a time spent outside 1..86400', async () => {
        const problem = await makeProblem();
        const id = (await attempt(problem.id).expect(201)).body.attempt.id;

        await api().patch(`${base}/attempts/${id}`).send({ result: 'FAILED' }).expect(400);
        await api().patch(`${base}/attempts/${id}`).send({ attemptedAt: '2026-03-02T10:00:00Z' }).expect(400);
        await api().patch(`${base}/attempts/${id}`).send({ timeSpentSeconds: 0 }).expect(400);
        await api().patch(`${base}/attempts/${id}`).send({ timeSpentSeconds: 86_401 }).expect(400);
        await api().patch(`${base}/attempts/${id}`).send({}).expect(400);

        const stored = await prisma.dsaProblemAttempt.findUniqueOrThrow({ where: { id } });
        expect(stored.result).toBe('SOLVED');
      });

      it('answers 404 for an unknown attempt', async () => {
        await api().patch(`${base}/attempts/${MISSING_ID}`).send({ mistakes: 'x' }).expect(404);
        await api().delete(`${base}/attempts/${MISSING_ID}`).expect(404);
      });

      it('deletes an attempt without touching the problem status', async () => {
        const problem = await makeProblem();
        const id = (await attempt(problem.id).expect(201)).body.attempt.id;
        expect(await statusOf(problem.id)).toBe('SOLVED');

        await api().delete(`${base}/attempts/${id}`).expect(204);

        const after = await problemOf(problem.id);
        expect(after).toMatchObject({ status: 'SOLVED', attemptCount: 0, lastResult: null, attempts: [] });
        await api().delete(`${base}/attempts/${id}`).expect(404);
      });
    });
  });

  // ---------------------------------------------------------------- summary

  describe('GET /dsa/summary', () => {
    it('is all zeros with every difficulty present and no success rate when nothing exists', async () => {
      const res = await api().get(`${base}/summary`).expect(200);

      expect(res.body).toEqual({
        totalProblems: 0,
        solved: 0,
        review: 0,
        inProgress: 0,
        notStarted: 0,
        byDifficulty: {
          EASY: { total: 0, solved: 0 },
          MEDIUM: { total: 0, solved: 0 },
          HARD: { total: 0, solved: 0 },
        },
        attempts: { total: 0, solved: 0, failed: 0 },
        successRate: null,
        timeSpentSeconds: 0,
      });
    });

    it('counts unique problems (one in three patterns once), REVIEW as solved, and sums attempts and time', async () => {
      const everywhere = await makeProblem({
        title: 'In three patterns',
        difficulty: 'EASY',
        status: 'SOLVED',
        patternIds: [pattern['Graphs'], pattern['Trees'], pattern['Stack']],
        primaryPatternId: pattern['Graphs'],
      });
      await makeProblem({ title: 'Review one', difficulty: 'MEDIUM', status: 'REVIEW' });
      await makeProblem({ title: 'In progress', difficulty: 'MEDIUM', status: 'IN_PROGRESS' });
      await makeProblem({ title: 'Fresh', difficulty: 'HARD' });
      await makeProblem({ title: 'Fresh too', difficulty: 'EASY' });
      // 3 attempts: 2 solved, 1 failed; 90 + 30 seconds, one unknown.
      await attempt(everywhere.id, {
        result: 'FAILED',
        timeSpentSeconds: 90,
        attemptedAt: '2026-03-01T09:00:00Z',
      }).expect(201);
      await attempt(everywhere.id, {
        result: 'SOLVED',
        timeSpentSeconds: 30,
        attemptedAt: '2026-03-01T10:00:00Z',
      }).expect(201);
      await attempt(everywhere.id, { result: 'SOLVED', attemptedAt: '2026-03-01T11:00:00Z' }).expect(201);

      const res = await api().get(`${base}/summary`).expect(200);

      expect(res.body).toEqual({
        totalProblems: 5,
        solved: 2,
        review: 1,
        inProgress: 1,
        notStarted: 2,
        byDifficulty: {
          EASY: { total: 2, solved: 1 },
          MEDIUM: { total: 2, solved: 1 },
          HARD: { total: 1, solved: 0 },
        },
        attempts: { total: 3, solved: 2, failed: 1 },
        successRate: 67,
        timeSpentSeconds: 120,
      });
    });

    it('does not count a deleted problem or its attempts any more', async () => {
      const problem = await makeProblem();
      await attempt(problem.id, { result: 'SOLVED', timeSpentSeconds: 60 }).expect(201);
      await api().delete(`${base}/problems/${problem.id}`).expect(204);

      const res = await api().get(`${base}/summary`).expect(200);

      expect(res.body.totalProblems).toBe(0);
      expect(res.body.attempts.total).toBe(0);
      expect(res.body.timeSpentSeconds).toBe(0);
    });
  });

  describe('GET /dsa/patterns counts', () => {
    it('counts a problem in each of its patterns, REVIEW as solved and as review', async () => {
      await makeProblem({
        status: 'SOLVED',
        patternIds: [pattern['Graphs'], pattern['Trees']],
        primaryPatternId: pattern['Graphs'],
      });
      await makeProblem({ status: 'REVIEW', patternIds: [pattern['Graphs']], primaryPatternId: pattern['Graphs'] });
      await makeProblem({
        status: 'IN_PROGRESS',
        patternIds: [pattern['Graphs']],
        primaryPatternId: pattern['Graphs'],
      });
      await makeProblem({ patternIds: [pattern['Trees']], primaryPatternId: pattern['Trees'] });

      const res = await api().get(`${base}/patterns`).expect(200);
      const byName = Object.fromEntries(res.body.map((p: { name: string }) => [p.name, p]));

      expect(byName['Graphs']).toMatchObject({ problemCount: 3, solvedCount: 2, reviewCount: 1 });
      expect(byName['Trees']).toMatchObject({ problemCount: 2, solvedCount: 1, reviewCount: 0 });
      expect(byName['Stack']).toMatchObject({ problemCount: 0, solvedCount: 0, reviewCount: 0 });
    });
  });

  // ------------------------------------------------------------------- list

  describe('GET /dsa/problems', () => {
    it('lists newest first with the summary fields and pages by pageSize', async () => {
      const ids: string[] = [];
      for (let i = 1; i <= 5; i += 1) ids.push((await makeProblem({ title: `P${i}` })).id);
      clock.set('10:00');
      await attempt(ids[0] as string, { result: 'FAILED' }).expect(201);

      const first = (await api().get(`${base}/problems?pageSize=2`).expect(200)).body;
      const third = (await api().get(`${base}/problems?pageSize=2&page=3`).expect(200)).body;

      expect(first).toMatchObject({ total: 5, page: 1, pageSize: 2 });
      expect(first.items.map((p: { title: string }) => p.title)).toEqual(['P5', 'P4']);
      expect(third.items.map((p: { title: string }) => p.title)).toEqual(['P1']);
      expect(third.items[0]).toMatchObject({
        status: 'IN_PROGRESS',
        attemptCount: 1,
        lastResult: 'FAILED',
        lastAttemptAt: T('10:00').toISOString(),
      });
      // The list rows are summaries: no attempts and no description.
      expect(first.items[0]).not.toHaveProperty('attempts');
      expect(first.items[0]).not.toHaveProperty('description');
      // Past the last page: empty, with the total.
      const beyond = (await api().get(`${base}/problems?pageSize=2&page=9`).expect(200)).body;
      expect(beyond).toMatchObject({ items: [], total: 5 });
    });

    it('filters by status and by difficulty, alone and together', async () => {
      await makeProblem({ title: 'A', difficulty: 'EASY', status: 'SOLVED' });
      await makeProblem({ title: 'B', difficulty: 'HARD', status: 'SOLVED' });
      await makeProblem({ title: 'C', difficulty: 'HARD', status: 'REVIEW' });

      const titles = async (query: string) =>
        (await api().get(`${base}/problems?${query}`).expect(200)).body.items
          .map((p: { title: string }) => p.title)
          .sort();

      expect(await titles('status=SOLVED')).toEqual(['A', 'B']);
      expect(await titles('difficulty=HARD')).toEqual(['B', 'C']);
      expect(await titles('status=SOLVED&difficulty=HARD')).toEqual(['B']);
      expect(await titles('status=NOT_STARTED')).toEqual([]);
    });

    it('searches title or platform without regard to case, and treats % and _ literally', async () => {
      await makeProblem({ title: 'Two Sum', platform: 'LeetCode' });
      await makeProblem({ title: 'Valid Parentheses', platform: 'NeetCode' });
      await makeProblem({ title: '100% sure', platform: null });
      await makeProblem({ title: 'snake_case', platform: null });
      await makeProblem({ title: 'snakeXcase', platform: null });

      const titles = async (search: string) =>
        (await api().get(`${base}/problems`).query({ search }).expect(200)).body.items
          .map((p: { title: string }) => p.title)
          .sort();

      expect(await titles('two')).toEqual(['Two Sum']);
      expect(await titles('LEETcode')).toEqual(['Two Sum']);
      expect(await titles('code')).toEqual(['Two Sum', 'Valid Parentheses']);
      expect(await titles('%')).toEqual(['100% sure']);
      expect(await titles('_')).toEqual(['snake_case']);
      expect(await titles('  paren  ')).toEqual(['Valid Parentheses']);
      expect(await titles('nothing like this')).toEqual([]);
    });

    it("with patternId: only that pattern's problems, in the pattern's order, then title", async () => {
      const c = await makeProblem({
        title: 'C',
        patternIds: [pattern['Graphs']],
        primaryPatternId: pattern['Graphs'],
      });
      const a = await makeProblem({
        title: 'A',
        patternIds: [pattern['Graphs']],
        primaryPatternId: pattern['Graphs'],
      });
      const b = await makeProblem({
        title: 'B',
        patternIds: [pattern['Trees'], pattern['Graphs']],
        primaryPatternId: pattern['Trees'],
      });
      await makeProblem({ title: 'Elsewhere', patternIds: [pattern['Stack']], primaryPatternId: pattern['Stack'] });
      // Graphs sortOrder: c 0, a 1, b 2. Give a the same number as c: the title then decides.
      await prisma.dsaPatternProblem.update({
        where: { patternId_problemId: { patternId: pattern['Graphs'], problemId: a.id } },
        data: { sortOrder: 0 },
      });

      const res = (await api().get(`${base}/problems?patternId=${pattern['Graphs']}`).expect(200)).body;

      expect(res.items.map((p: { id: string }) => p.id)).toEqual([a.id, c.id, b.id]);
      expect(res.total).toBe(3);
      // A problem in two patterns shows both on its row, whichever pattern is filtered.
      expect(res.items[2].patterns.map((p: { name: string }) => p.name)).toEqual(['Trees', 'Graphs']);
    });

    it('combines patternId with the other filters, pages them, and answers an empty page for an unknown pattern', async () => {
      for (let i = 1; i <= 4; i += 1) {
        await makeProblem({
          title: `G${i}`,
          difficulty: i % 2 === 0 ? 'HARD' : 'EASY',
          patternIds: [pattern['Graphs']],
          primaryPatternId: pattern['Graphs'],
        });
      }
      await makeProblem({
        title: 'T1',
        difficulty: 'HARD',
        patternIds: [pattern['Trees']],
        primaryPatternId: pattern['Trees'],
      });

      const hard = (
        await api().get(`${base}/problems?patternId=${pattern['Graphs']}&difficulty=HARD`).expect(200)
      ).body;
      expect(hard.items.map((p: { title: string }) => p.title)).toEqual(['G2', 'G4']);
      expect(hard.total).toBe(2);

      const paged = (
        await api().get(`${base}/problems?patternId=${pattern['Graphs']}&pageSize=3&page=2`).expect(200)
      ).body;
      expect(paged).toMatchObject({ total: 4, page: 2, pageSize: 3 });
      expect(paged.items.map((p: { title: string }) => p.title)).toEqual(['G4']);

      const search = (
        await api().get(`${base}/problems`).query({ patternId: pattern['Graphs'], search: 'g3' }).expect(200)
      ).body;
      expect(search.items.map((p: { title: string }) => p.title)).toEqual(['G3']);

      const unknown = (await api().get(`${base}/problems?patternId=${MISSING_ID}`).expect(200)).body;
      expect(unknown).toMatchObject({ items: [], total: 0 });
    });
  });
});
