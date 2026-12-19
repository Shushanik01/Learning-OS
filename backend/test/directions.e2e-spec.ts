import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const APP_ORIGIN = 'https://app.example.com';
const ID = '00000000-0000-4000-8000-000000000000';

// The real AuthGuard stays in place: these tests prove that the direction and
// topic routes are not reachable without a session. No database is needed
// because the guard answers before any service runs.
describe('Directions and topics are protected (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    app = moduleFixture.createNestApplication<INestApplication<App>>();
    configureHttp(app, { appOrigin: APP_ORIGIN });
    await app.init();
    finalizeHttp(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it.each([
    ['/api/learning-directions'],
    [`/api/learning-directions/${ID}`],
    ['/api/learning-directions/by-slug/mathematics'],
    [`/api/learning-directions/${ID}/topics`],
    [`/api/topics/${ID}`],
  ])('answers 401 to GET %s without a session cookie', async (path) => {
    const res = await request(app.getHttpServer()).get(path).expect(401);
    expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
  });

  it.each([
    ['post', '/api/learning-directions', { name: 'X' }],
    ['patch', `/api/learning-directions/${ID}`, { name: 'X' }],
    ['delete', `/api/learning-directions/${ID}`, undefined],
    ['post', `/api/learning-directions/${ID}/topics`, { name: 'X' }],
    ['patch', `/api/topics/${ID}`, { name: 'X' }],
    ['post', `/api/topics/${ID}/move`, { parentTopicId: null, position: 0 }],
    ['delete', `/api/topics/${ID}`, undefined],
  ] as const)('answers 403 to %s %s from a foreign Origin', async (method, path, body) => {
    const res = await request(app.getHttpServer())
      [method](path)
      .set('Origin', 'https://evil.example.com')
      .send(body)
      .expect(403);
    expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });
});
