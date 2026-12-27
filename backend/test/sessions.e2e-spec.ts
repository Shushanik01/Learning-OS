import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from './../src/auth/auth.guard.js';
import { SessionService } from './../src/auth/session.service.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const id = randomUUID();
const directionId = randomUUID();
const BASE = '/api/learning-sessions';

/** Every sessions route, with the method and a body where one is needed. */
const ROUTES = [
  { method: 'get', path: `${BASE}/active`, body: undefined },
  { method: 'get', path: BASE, body: undefined },
  { method: 'get', path: `${BASE}/${id}`, body: undefined },
  { method: 'post', path: `${BASE}/start`, body: { directionId } },
  { method: 'post', path: `${BASE}/${id}/pause`, body: undefined },
  { method: 'post', path: `${BASE}/${id}/resume`, body: undefined },
  { method: 'post', path: `${BASE}/${id}/stop`, body: undefined },
  { method: 'post', path: BASE, body: { directionId, startedAt: '2026-03-02T10:00:00Z', durationMinutes: 30 } },
  { method: 'patch', path: `${BASE}/${id}`, body: { title: 'x' } },
  { method: 'delete', path: `${BASE}/${id}`, body: undefined },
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

describe('Sessions routes are protected (e2e)', () => {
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

describe('Sessions input validation and routing (e2e)', () => {
  let app: INestApplication<App>;
  const findFirst = vi.fn(async () => null);

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      // Only the open-session lookup of GET /active is ever reached: bad input stops earlier.
      .overrideProvider(PrismaService)
      .useValue({ learningSession: { findFirst } })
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

  it('serves GET /active as its own route and not as an :id', async () => {
    const res = await api().get(`${BASE}/active`).expect(200);
    expect(res.body.session).toBeNull();
    expect(typeof res.body.serverTime).toBe('string');
    expect(Number.isNaN(Date.parse(res.body.serverTime))).toBe(false);
    expect(findFirst).toHaveBeenCalled();
  });

  it('reads a real id on the :id route (a non-uuid is a 400, so "active" is not one)', async () => {
    const res = await api().get(`${BASE}/not-a-uuid`).expect(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['start without a direction', 'post', `${BASE}/start`, {}],
    ['start with a bad direction id', 'post', `${BASE}/start`, { directionId: 'nope' }],
    ['start with an unknown key', 'post', `${BASE}/start`, { directionId, startedAt: '2026-03-02T10:00:00Z' }],
    ['start with a too long title', 'post', `${BASE}/start`, { directionId, title: 'x'.repeat(201) }],
    ['start with too long notes', 'post', `${BASE}/start`, { directionId, notes: 'x'.repeat(5001) }],
    ['stop with a time without an offset', 'post', `${BASE}/${id}/stop`, { endedAt: '2026-03-02T10:00:00' }],
    ['stop with an unknown key', 'post', `${BASE}/${id}/stop`, { at: 'now' }],
    ['stop with a bad id', 'post', `${BASE}/nope/stop`, {}],
    ['pause with a bad id', 'post', `${BASE}/nope/pause`, undefined],
    ['manual without a duration', 'post', BASE, { directionId, startedAt: '2026-03-02T10:00:00Z' }],
    ['manual with 0 minutes', 'post', BASE, { directionId, startedAt: '2026-03-02T10:00:00Z', durationMinutes: 0 }],
    ['manual with 1441 minutes', 'post', BASE, { directionId, startedAt: '2026-03-02T10:00:00Z', durationMinutes: 1441 }],
    ['manual with fractional minutes', 'post', BASE, { directionId, startedAt: '2026-03-02T10:00:00Z', durationMinutes: 1.5 }],
    ['manual with a bad start', 'post', BASE, { directionId, startedAt: 'tomorrow', durationMinutes: 30 }],
    ['stop at the year 0000', 'post', `${BASE}/${id}/stop`, { endedAt: '0000-01-01T00:00:00Z' }],
    ['manual in the year 0000', 'post', BASE, { directionId, startedAt: '0000-01-01T00:00:00Z', durationMinutes: 30 }],
    ['manual in the year 2100', 'post', BASE, { directionId, startedAt: '2100-01-01T00:00:00Z', durationMinutes: 30 }],
    ['patch with a start in the year 1999', 'patch', `${BASE}/${id}`, { startedAt: '1999-12-31T23:59:59Z' }],
    ['patch with an empty body', 'patch', `${BASE}/${id}`, {}],
    ['patch with a null direction', 'patch', `${BASE}/${id}`, { directionId: null }],
    ['patch with an unknown key', 'patch', `${BASE}/${id}`, { type: 'MANUAL' }],
  ] as const)('answers 400 for %s', async (_name, method, path, body) => {
    const call = method === 'post' ? api().post(path) : api().patch(path);
    const res = await (body === undefined ? call : call.send(body)).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
  });

  it.each([
    'page=0',
    'pageSize=0',
    'pageSize=101',
    'type=OTHER',
    'directionId=nope',
    'from=yesterday',
    'from=0000-01-01T00:00:00Z',
    'to=2100-01-01T00:00:00Z',
    'to=2026-03-02T10:00:00',
    'from=2026-03-02T10:00:00Z&to=2026-03-02T10:00:00Z',
    'from=2026-03-03T10:00:00Z&to=2026-03-02T10:00:00Z',
    'sort=title',
  ])('answers 400 for the list query ?%s', async (query) => {
    const res = await api().get(`${BASE}?${query}`).expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'VALIDATION_FAILED' });
  });
});
