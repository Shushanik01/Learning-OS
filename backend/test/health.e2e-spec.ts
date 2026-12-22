import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { configureHttp } from './../src/config/http.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

// A plain object, not vi.fn(): a vi.fn() that rejects makes Vitest report the
// rejection as an unhandled error even though the app handles it (the same
// code run in plain Node reports nothing).
let databaseUp = true;
let queries = 0;
const fakePrisma = {
  // Terminus first tries the MongoDB command; on a SQL client Prisma rejects it
  // with this exact message (checked against the real generated client), and
  // terminus then falls back to SELECT 1.
  $runCommandRaw: async () => {
    throw new Error(
      'The postgresql provider does not support $runCommandRaw. Use the mongodb provider.',
    );
  },
  $queryRawUnsafe: async () => {
    queries += 1;
    if (!databaseUp) throw new Error('connection refused');
    return [{ '?column?': 1 }];
  },
};

describe('Health (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(fakePrisma)
      .compile();

    app = moduleFixture.createNestApplication();
    configureHttp(app, { appOrigin: undefined });
    await app.init();
  });

  beforeEach(() => {
    databaseUp = true;
    queries = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  it('live answers 200 without querying the database', async () => {
    databaseUp = false;
    const res = await request(app.getHttpServer()).get('/api/health/live').expect(200);
    expect(res.body.status).toBe('ok');
    expect(queries).toBe(0);
  });

  it('ready answers 200 when the database responds', async () => {
    const res = await request(app.getHttpServer()).get('/api/health/ready').expect(200);
    expect(res.body.info.database.status).toBe('up');
    expect(queries).toBe(1);
  });

  it('ready answers 503 in the common error shape when the database is down', async () => {
    databaseUp = false;
    const res = await request(app.getHttpServer()).get('/api/health/ready').expect(503);
    expect(res.body).toMatchObject({ statusCode: 503, code: 'SERVICE_UNAVAILABLE' });
    expect(JSON.stringify(res.body)).not.toContain('connection refused');
  });
});
