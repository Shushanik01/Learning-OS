import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { SessionService } from './../src/auth/session.service.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const parentId = randomUUID();
const otherId = randomUUID();

/** Every files route, with the method and a body where one is needed. */
const ROUTES = ['notes', 'resources'].flatMap((parent) => {
  const base = `/api/${parent}/${parentId}/files`;
  return [
    { method: 'get', path: base, body: undefined },
    { method: 'post', path: `${base}/uploads`, body: { fileName: 'a.pdf', fileSize: 1, contentType: 'application/pdf' } },
    { method: 'post', path: `${base}/uploads/${otherId}/complete`, body: undefined },
    { method: 'delete', path: `${base}/uploads/${otherId}`, body: undefined },
    { method: 'get', path: `${base}/${otherId}/download`, body: undefined },
    { method: 'get', path: `${base}/${otherId}/download?disposition=inline`, body: undefined },
    { method: 'delete', path: `${base}/${otherId}`, body: undefined },
  ] as const;
});
const WRITES = ROUTES.filter((route) => route.method !== 'get');

describe('Files routes are protected (e2e)', () => {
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

  const send = (route: { method: string; path: string; body?: object }) => {
    const agent = request(app.getHttpServer());
    const call = route.method === 'get' ? agent.get(route.path) : route.method === 'post' ? agent.post(route.path) : agent.delete(route.path);
    return route.body ? call.send(route.body) : call;
  };

  it.each(ROUTES)('answers 401 for $method $path without a session cookie', async (route) => {
    const res = await send(route).redirects(0).expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it.each(WRITES)('answers 403 for $method $path with a foreign Origin', async (route) => {
    const res = await send(route).set('Origin', 'https://evil.example.com').expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it.each(WRITES)('answers 403 for $method $path with a session but without the CSRF token', async (route) => {
    const res = await send(route).set('Cookie', 'sid=some-session').expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN', message: 'Invalid CSRF token' });
  });

  it.each(WRITES)('answers 403 for $method $path with a wrong CSRF token', async (route) => {
    const res = await send(route)
      .set('Cookie', 'sid=some-session')
      .set('X-CSRF-Token', 'not-the-token')
      .expect(403);
    expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
  });
});
