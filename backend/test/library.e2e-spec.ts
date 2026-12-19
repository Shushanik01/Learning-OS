import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// The real AuthGuard stays in place here: these tests prove that the library
// routes are protected without anyone having to remember to protect them.
describe('Library routes are protected (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue({})
      .compile();
    app = moduleFixture.createNestApplication<INestApplication<App>>();
    configureHttp(app, { appOrigin: 'https://app.example.com' });
    await app.init();
    finalizeHttp(app);
  });

  afterAll(async () => {
    await app.close();
  });

  it.each(['/api/notes', '/api/resources', '/api/tags', `/api/notes/${randomUUID()}`])(
    'answers 401 for GET %s without a session cookie',
    async (path) => {
      const res = await request(app.getHttpServer()).get(path).expect(401);
      expect(res.body).toMatchObject({ statusCode: 401, code: 'UNAUTHORIZED' });
    },
  );

  it.each(['/api/tags', '/api/notes', '/api/resources'])(
    'answers 403 for POST %s with a foreign Origin',
    async (path) => {
      const res = await request(app.getHttpServer())
        .post(path)
        .set('Origin', 'https://evil.example.com')
        .send({ name: 'x', title: 'x' })
        .expect(403);
      expect(res.body).toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
    },
  );
});
