import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from './../src/auth/auth.guard.js';
import { SessionService } from './../src/auth/session.service.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const problemId = randomUUID();
const attemptId = randomUUID();
const patternId = randomUUID();
const BASE = '/api/dsa';

const NEW_PROBLEM = { title: 'Two Sum', difficulty: 'EASY', patternIds: [patternId], primaryPatternId: patternId };

/** Every DSA route, with the method and a body where one is needed. */
const ROUTES = [
  { method: 'get', path: `${BASE}/summary`, body: undefined },
  { method: 'get', path: `${BASE}/patterns`, body: undefined },
  { method: 'post', path: `${BASE}/patterns`, body: { name: 'Monotonic Stack' } },
  { method: 'get', path: `${BASE}/problems`, body: undefined },
  { method: 'post', path: `${BASE}/problems`, body: NEW_PROBLEM },
  { method: 'get', path: `${BASE}/problems/${problemId}`, body: undefined },
  { method: 'patch', path: `${BASE}/problems/${problemId}`, body: { title: 'x' } },
  { method: 'delete', path: `${BASE}/problems/${problemId}`, body: undefined },
  { method: 'post', path: `${BASE}/problems/${problemId}/attempts`, body: { result: 'SOLVED' } },
  { method: 'patch', path: `${BASE}/attempts/${attemptId}`, body: { mistakes: 'x' } },
  { method: 'delete', path: `${BASE}/attempts/${attemptId}`, body: undefined },
] as const;
const WRITES = ROUTES.filter((route) => route.method !== 'get');

function send(app: INestApplication<App>, route: { method: string; path: string; body?: object }) {
  const agent = request(app.getHttpServer());
  const call =
    route.method === 'get'
      ? agent.get(route.path)
      : route.method === 'post'
        ? agent.post(route.path)
        : route.method === 'patch'
          ? agent.patch(route.path)
          : agent.delete(route.path);
  return route.body ? call.send(route.body) : call;
}

describe('DSA routes are protected (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      // Any cookie value is a valid session, so the CSRF check can be reached.
      .overrideProvider(SessionService)
      .useValue({ validate: async () => ({ sessionId: 'session-1', userId: 'user-1', email: 'a@b.test' }) })
      .compile();
    app = moduleFixture.createNestApplication<INestApplication<App>>();
    configureHttp(app, { appOrigin: 'https://app.example.com' });
    await app.init();
    finalizeHttp(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(ROUTES)('answers 401 for $method $path without a session cookie', async (route) => {
    const res = await send(app, route).expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it.each(WRITES)('answers 403 for $method $path with a foreign Origin', async (route) => {
    const res = await send(app, route).set('Origin', 'https://evil.example.com').expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it.each(WRITES)('answers 403 for $method $path with a session but without the CSRF token', async (route) => {
    const res = await send(app, route).set('Cookie', 'sid=some-session').expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN', message: 'Invalid CSRF token' });
  });

  it.each(WRITES)('answers 403 for $method $path with a wrong CSRF token', async (route) => {
    const res = await send(app, route)
      .set('Cookie', 'sid=some-session')
      .set('X-CSRF-Token', 'not-the-token')
      .expect(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});

describe('DSA input validation and unknown ids (e2e)', () => {
  let app: INestApplication<App>;

  // The database finds nothing: the problem, its row lock and the attempt do not exist.
  const notFound = () =>
    new Prisma.PrismaClientKnownRequestError('Record not found', { code: 'P2025', clientVersion: 'test' });
  const prisma = {
    dsaProblem: { findUnique: async () => null },
    dsaProblemAttempt: {
      update: async () => {
        throw notFound();
      },
      delete: async () => {
        throw notFound();
      },
    },
    // An interactive transaction runs its callback; the row lock (SELECT ... FOR UPDATE) finds no row.
    $transaction: async (work: (tx: object) => Promise<unknown>) => work({ $queryRaw: async () => [] }),
  };

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(prisma)
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    app = moduleFixture.createNestApplication<INestApplication<App>>();
    configureHttp(app, { appOrigin: undefined });
    await app.init();
    finalizeHttp(app);
  });

  afterAll(async () => {
    await app.close();
  });

  const api = () => request(app.getHttpServer());

  it.each([
    ['a problem without a title', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, title: undefined }],
    ['a problem with a blank title', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, title: '   ' }],
    ['a problem with a title of 251 characters', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, title: 'x'.repeat(251) }],
    ['a problem without a difficulty', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, difficulty: undefined }],
    ['a problem with an unknown difficulty', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, difficulty: 'EXTREME' }],
    ['a problem without patterns', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, patternIds: [] }],
    ['a problem with a bad pattern id', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, patternIds: ['nope'] }],
    ['a problem with a primary outside the patterns', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, primaryPatternId: randomUUID() }],
    ['a problem with a javascript: url', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, problemUrl: 'javascript:alert(1)' }],
    ['a problem with an unknown key', 'post', `${BASE}/problems`, { ...NEW_PROBLEM, attempts: [] }],
    ['a problem patch with an empty body', 'patch', `${BASE}/problems/${problemId}`, {}],
    ['a problem patch with patternIds but no primary', 'patch', `${BASE}/problems/${problemId}`, { patternIds: [patternId] }],
    ['a problem patch with a bad id', 'patch', `${BASE}/problems/nope`, { title: 'x' }],
    ['a pattern without a name', 'post', `${BASE}/patterns`, {}],
    ['a pattern with an unknown key', 'post', `${BASE}/patterns`, { name: 'A', sortOrder: 1 }],
    ['an attempt without a result', 'post', `${BASE}/problems/${problemId}/attempts`, {}],
    ['an attempt with an unknown result', 'post', `${BASE}/problems/${problemId}/attempts`, { result: 'PARTIAL' }],
    ['an attempt time without an offset', 'post', `${BASE}/problems/${problemId}/attempts`, { result: 'SOLVED', attemptedAt: '2026-03-02T10:00:00' }],
    ['an attempt in the year 2100', 'post', `${BASE}/problems/${problemId}/attempts`, { result: 'SOLVED', attemptedAt: '2100-01-01T00:00:00Z' }],
    ['an attempt with 0 seconds', 'post', `${BASE}/problems/${problemId}/attempts`, { result: 'SOLVED', timeSpentSeconds: 0 }],
    ['an attempt with 86401 seconds', 'post', `${BASE}/problems/${problemId}/attempts`, { result: 'SOLVED', timeSpentSeconds: 86_401 }],
    ['an attempt with a bad problem id', 'post', `${BASE}/problems/nope/attempts`, { result: 'SOLVED' }],
    ['an attempt patch with an empty body', 'patch', `${BASE}/attempts/${attemptId}`, {}],
    ['an attempt patch with result', 'patch', `${BASE}/attempts/${attemptId}`, { result: 'SOLVED' }],
    ['an attempt patch with attemptedAt', 'patch', `${BASE}/attempts/${attemptId}`, { attemptedAt: '2026-03-02T10:00:00Z' }],
    ['an attempt patch with a bad id', 'patch', `${BASE}/attempts/nope`, { mistakes: 'x' }],
  ] as const)('answers 400 for %s', async (_name, method, path, body) => {
    const call = method === 'post' ? api().post(path) : api().patch(path);
    const res = await call.send(body).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
  });

  it.each([
    'page=0',
    'pageSize=0',
    'pageSize=101',
    'patternId=nope',
    'status=DONE',
    'difficulty=easy',
    `search=${'x'.repeat(201)}`,
    'sort=title',
  ])('answers 400 for the list query ?%s', async (query) => {
    const res = await api().get(`${BASE}/problems?${query}`).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['get problem', 'get', `${BASE}/problems/nope`],
    ['delete problem', 'delete', `${BASE}/problems/nope`],
    ['delete attempt', 'delete', `${BASE}/attempts/nope`],
  ] as const)('answers 400 for %s with an id that is not a uuid', async (_name, method, path) => {
    const res = await api()[method](path).expect(400);
    expect(res.body).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it.each([
    ['GET /problems/:id', () => api().get(`${BASE}/problems/${problemId}`)],
    ['PATCH /problems/:id', () => api().patch(`${BASE}/problems/${problemId}`).send({ title: 'Three Sum' })],
    ['DELETE /problems/:id', () => api().delete(`${BASE}/problems/${problemId}`)],
    ['POST /problems/:id/attempts', () => api().post(`${BASE}/problems/${problemId}/attempts`).send({ result: 'SOLVED' })],
    ['PATCH /attempts/:id', () => api().patch(`${BASE}/attempts/${attemptId}`).send({ mistakes: 'x' })],
    ['DELETE /attempts/:id', () => api().delete(`${BASE}/attempts/${attemptId}`)],
  ])('answers 404 NOT_FOUND for %s with an unknown id', async (_name, call) => {
    const res = await call().expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });
});
