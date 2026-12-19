import { Body, Controller, Get, INestApplication, Post, Req } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { configureHttp, finalizeHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const APP_ORIGIN = 'https://app.example.com';

const TextSchema = z.strictObject({ text: z.string() });

@Controller('things')
class UserApiController {
  @Get()
  list() {
    return { ok: true };
  }

  @Post()
  create(@Body({ schema: TextSchema }) dto: z.infer<typeof TextSchema>) {
    return { length: dto.text.length };
  }
}

@Controller('internal/jobs')
class JobsController {
  @Get('ping')
  ping(@Req() req: { id?: unknown }) {
    return { job: true, requestId: req.id };
  }
}

async function createApp(appOrigin: string | undefined) {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [UserApiController, JobsController],
  })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(AuthGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  configureHttp(app, { appOrigin });
  await app.init();
  finalizeHttp(app);
  return app;
}

describe('API prefix (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp(undefined);
  });

  afterAll(async () => {
    await app.close();
  });

  it('serves user routes under /api and not outside it', async () => {
    await request(app.getHttpServer()).get('/api/things').expect(200);
    const res = await request(app.getHttpServer()).get('/things').expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('keeps /internal/jobs/* outside the prefix', async () => {
    const res = await request(app.getHttpServer()).get('/internal/jobs/ping').expect(200);
    expect(res.body.job).toBe(true);
    await request(app.getHttpServer()).get('/api/internal/jobs/ping').expect(404);
  });

  it('still logs and identifies requests outside the prefix', async () => {
    const res = await request(app.getHttpServer()).get('/internal/jobs/ping').expect(200);
    expect(res.body.requestId).toEqual(expect.any(String));
  });

  it('answers a missing route in the common JSON shape, inside and outside the prefix', async () => {
    for (const path of ['/api/nope', '/nope', '/things']) {
      const res = await request(app.getHttpServer()).get(path).expect(404);
      expect(res.headers['content-type']).toMatch(/application\/json/);
      expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
      expect(res.body.requestId).toBe(res.headers['x-request-id']);
    }
  });
});

describe('JSON body limit (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp(undefined);
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts the largest valid note: 200 000 two-byte characters', async () => {
    // Armenian letters take 2 bytes in UTF-8, so this body is about 400 kB,
    // four times Express's default limit.
    const res = await request(app.getHttpServer())
      .post('/api/things')
      .send({ text: 'ա'.repeat(200_000) })
      .expect(201);
    expect(res.body.length).toBe(200_000);
  });

  it('answers a body over 1 MB with 413 in the common JSON shape', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/things')
      .send({ text: 'x'.repeat(1_100_000) })
      .expect(413);
    expect(res.body).toMatchObject({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
  });
});

describe('CORS (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    app = await createApp(APP_ORIGIN);
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers the preflight for the app origin with credentials', async () => {
    const res = await request(app.getHttpServer())
      .options('/api/things')
      .set('Origin', APP_ORIGIN)
      .set('Access-Control-Request-Method', 'POST')
      .set('Access-Control-Request-Headers', 'content-type')
      .expect(204);

    expect(res.headers['access-control-allow-origin']).toBe(APP_ORIGIN);
    expect(res.headers['access-control-allow-credentials']).toBe('true');
    expect(res.headers['access-control-allow-methods']).toContain('POST');
    expect(res.headers['access-control-allow-headers']).toMatch(/content-type/i);
    expect(res.headers['access-control-max-age']).toBe('600');
  });

  it('adds the origin and exposes X-Request-Id on real responses', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/things')
      .set('Origin', APP_ORIGIN)
      .expect(200);

    expect(res.headers['access-control-allow-origin']).toBe(APP_ORIGIN);
    expect(res.headers['access-control-expose-headers']).toContain('X-Request-Id');
    expect(res.headers.vary).toMatch(/Origin/i);
  });

  it('gives any other origin no CORS permission', async () => {
    for (const origin of ['https://evil.example.com', 'http://app.example.com', `${APP_ORIGIN}.evil.com`]) {
      const res = await request(app.getHttpServer())
        .get('/api/things')
        .set('Origin', origin)
        .expect(200);
      // Without Allow-Origin the browser blocks the response, whatever else is set.
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('never answers with a wildcard', async () => {
    const res = await request(app.getHttpServer()).get('/api/things').expect(200);
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
  });

  it('allows no origin at all when APP_ORIGIN is not set', async () => {
    const open = await createApp(undefined);
    try {
      const res = await request(open.getHttpServer())
        .get('/api/things')
        .set('Origin', APP_ORIGIN)
        .expect(200);
      expect(res.headers['access-control-allow-origin']).toBeUndefined();
    } finally {
      await open.close();
    }
  });
});
