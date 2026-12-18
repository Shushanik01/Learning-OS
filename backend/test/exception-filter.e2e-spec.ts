import { Body, ConflictException, Controller, Get, INestApplication, Logger, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { Prisma } from './../src/generated/prisma/client.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const ThingSchema = z.strictObject({ name: z.string().min(1) });

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('SELECT secret FROM users', {
    code,
    clientVersion: 'test',
  });

@Controller('test-errors')
class TestErrorsController {
  @Post()
  create(@Body({ schema: ThingSchema }) dto: z.infer<typeof ThingSchema>) {
    return dto;
  }

  @Get('conflict')
  conflict() {
    throw new ConflictException('Name taken');
  }

  @Get('prisma-unique')
  prismaUnique() {
    throw prismaError('P2002');
  }

  @Get('prisma-missing')
  prismaMissing() {
    throw prismaError('P2025');
  }

  @Get('boom')
  boom() {
    throw new Error('connection string postgres://user:hunter2@host/db');
  }
}

describe('GlobalExceptionFilter (e2e)', () => {
  let app: INestApplication<App>;
  const errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
  const warnLog = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestErrorsController],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    errorLog.mockClear();
    warnLog.mockClear();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers a validation failure with VALIDATION_FAILED and per-field errors', async () => {
    const res = await request(app.getHttpServer())
      .post('/test-errors')
      .send({ name: '' })
      .expect(400);
    expect(res.body).toMatchObject({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      errors: [expect.stringMatching(/^name: /)],
    });
  });

  it('uses the same shape for an explicit HttpException', async () => {
    const res = await request(app.getHttpServer()).get('/test-errors/conflict').expect(409);
    expect(res.body).toMatchObject({ statusCode: 409, code: 'CONFLICT', message: 'Name taken' });
  });

  it('uses the same shape for an unknown route', async () => {
    const res = await request(app.getHttpServer()).get('/nope').expect(404);
    expect(res.body).toMatchObject({ statusCode: 404, code: 'NOT_FOUND' });
  });

  it('answers malformed JSON with 400, not 500', async () => {
    const res = await request(app.getHttpServer())
      .post('/test-errors')
      .set('Content-Type', 'application/json')
      .send('{"name": ')
      .expect(400);
    expect(res.body).toMatchObject({ statusCode: 400, code: 'BAD_REQUEST' });
  });

  it('answers an oversized body with 413 in the same shape', async () => {
    const res = await request(app.getHttpServer())
      .post('/test-errors')
      .send({ name: 'x'.repeat(200_000) })
      .expect(413);
    expect(res.body).toMatchObject({ statusCode: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('translates Prisma unique and not-found errors without leaking the query', async () => {
    const unique = await request(app.getHttpServer()).get('/test-errors/prisma-unique').expect(409);
    expect(unique.body.code).toBe('CONFLICT');
    expect(JSON.stringify(unique.body)).not.toContain('SELECT');

    await request(app.getHttpServer()).get('/test-errors/prisma-missing').expect(404);
  });

  it('hides an unexpected error from the client but logs it with its stack', async () => {
    const res = await request(app.getHttpServer()).get('/test-errors/boom').expect(500);
    expect(res.body).toMatchObject({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
    expect(JSON.stringify(res.body)).not.toContain('hunter2');

    expect(errorLog).toHaveBeenCalledTimes(1);
    const [entry] = errorLog.mock.calls[0];
    expect(entry).toMatchObject({
      requestId: res.body.requestId,
      method: 'GET',
      path: '/test-errors/boom',
      statusCode: 500,
    });
    expect(entry.err.stack).toContain('Error:');
  });

  it('leaves client errors to the request logger', async () => {
    await request(app.getHttpServer()).get('/nope').expect(404);
    expect(errorLog).not.toHaveBeenCalled();
    expect(warnLog).not.toHaveBeenCalled();
  });

  it('sends the requestId in the body and the X-Request-Id header, ignoring a client one', async () => {
    const res = await request(app.getHttpServer())
      .get('/nope')
      .set('X-Request-Id', 'attacker-chosen')
      .expect(404);
    expect(res.headers['x-request-id']).toBe(res.body.requestId);
    expect(res.body.requestId).not.toBe('attacker-chosen');
    expect(res.body.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
