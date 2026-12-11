import { Controller, Get, INestApplication, Logger as NestLogger } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { Logger, LoggerModule } from 'nestjs-pino';
import { Writable } from 'node:stream';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { GlobalExceptionFilter } from './../src/common/filters/global-exception.filter.js';
import { createLoggerParams } from './../src/config/logger.config.js';

type Line = Record<string, any>;

@Controller('test-logging')
class TestLoggingController {
  private readonly logger = new NestLogger('TestLoggingController');

  @Get('ok')
  ok() {
    this.logger.log({ login: { email: 'a@b.co', password: 'hunter2' } }, 'attempt');
    return { ok: true };
  }

  @Get('boom')
  boom() {
    throw new Error('database exploded');
  }
}

describe('Structured logging (e2e)', () => {
  let app: INestApplication<App>;
  const lines: Line[] = [];

  beforeAll(async () => {
    // Production settings, with the JSON output captured instead of printed.
    const destination = new Writable({
      write(chunk, _encoding, done) {
        lines.push(JSON.parse(String(chunk)));
        done();
      },
    });
    const moduleFixture = await Test.createTestingModule({
      imports: [LoggerModule.forRoot(createLoggerParams('production', destination))],
      controllers: [TestLoggingController],
      providers: [{ provide: APP_FILTER, useClass: GlobalExceptionFilter }],
    }).compile();

    app = moduleFixture.createNestApplication({ bufferLogs: true });
    app.useLogger(app.get(Logger));
    await app.init();
  });

  beforeEach(() => {
    lines.length = 0;
  });

  afterAll(async () => {
    await app.close();
  });

  // pino-http's own line ("request completed", or "request errored" for 5xx).
  const completed = () => lines.filter((l) => l.responseTime !== undefined);
  // pino-http writes its line when the response finishes, which can be just
  // after the client has already received it.
  const completedLine = () => vi.waitFor(() => completed()[0]!);

  it('writes one JSON line per request with method, path, status and duration', async () => {
    const res = await request(app.getHttpServer()).get('/test-logging/ok').expect(200);

    const line = await completedLine();
    expect(completed()).toHaveLength(1);
    expect(line).toMatchObject({
      level: 30,
      req: { id: res.headers['x-request-id'], method: 'GET', path: '/test-logging/ok' },
      res: { statusCode: 200 },
    });
    expect(typeof line.responseTime).toBe('number');
  });

  it('logs 4xx as warn and 5xx as error', async () => {
    await request(app.getHttpServer()).get('/nope').expect(404);
    expect((await completedLine()).level).toBe(40);

    lines.length = 0;
    await request(app.getHttpServer()).get('/test-logging/boom').expect(500);
    expect((await completedLine()).level).toBe(50);
  });

  it('never logs headers, cookies or the query string', async () => {
    await request(app.getHttpServer())
      .get('/test-logging/ok?token=s3cret')
      .set('Cookie', 'sid=cookie-value')
      .set('Authorization', 'Bearer bearer-value')
      .expect(200);
    await completedLine();

    const output = JSON.stringify(lines);
    for (const secret of ['s3cret', 'cookie-value', 'bearer-value']) {
      expect(output).not.toContain(secret);
    }
  });

  it('redacts secrets that are logged by hand', async () => {
    await request(app.getHttpServer()).get('/test-logging/ok').expect(200);
    await completedLine();

    const attempt = lines.find((l) => l.msg === 'attempt');
    expect(attempt?.login).toEqual({ email: 'a@b.co', password: '[REDACTED]' });
    expect(JSON.stringify(lines)).not.toContain('hunter2');
  });

  it('logs an unexpected error once with its stack and the id sent to the client', async () => {
    const res = await request(app.getHttpServer()).get('/test-logging/boom').expect(500);

    // The filter's line: the only one that carries an explicit requestId.
    const failure = lines.find((l) => l.requestId);
    expect(failure).toMatchObject({
      level: 50,
      requestId: res.body.requestId,
      path: '/test-logging/boom',
      err: { message: 'database exploded' },
    });
    expect(failure?.err.stack).toContain('database exploded');
    expect(lines.filter((l) => l.requestId)).toHaveLength(1);
    // The same id appears on the request's own log line, so one id finds both.
    expect((await completedLine()).req.id).toBe(res.body.requestId);
    expect(JSON.stringify(res.body)).not.toContain('database exploded');
  });
});
