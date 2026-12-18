import { Body, Controller, Get, INestApplication, Param, Post, Query } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const CreateThingSchema = z.strictObject({ name: z.string().min(1).max(20) });
const ListQuerySchema = z.strictObject({ page: z.coerce.number().int().min(1) });

@Controller('test-validation')
class TestValidationController {
  @Post()
  create(@Body({ schema: CreateThingSchema }) dto: z.infer<typeof CreateThingSchema>) {
    return { received: dto };
  }

  @Get()
  list(@Query({ schema: ListQuerySchema }) query: z.infer<typeof ListQuerySchema>) {
    return { page: query.page, type: typeof query.page };
  }

  @Get('unvalidated')
  unvalidated(@Body() body: unknown) {
    return { body };
  }

  @Get(':id')
  one(@Param('id', { schema: z.uuid() }) id: string) {
    return { id };
  }
}

describe('Global ZodValidationPipe (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [TestValidationController],
    })
      .overrideProvider(PrismaService)
      .useValue({})
      .overrideProvider(AuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('accepts a valid body', async () => {
    const res = await request(app.getHttpServer())
      .post('/test-validation')
      .send({ name: 'ok' })
      .expect(201);
    expect(res.body).toEqual({ received: { name: 'ok' } });
  });

  it('answers 400 with a per-field message for an invalid body', async () => {
    const res = await request(app.getHttpServer())
      .post('/test-validation')
      .send({ name: '' })
      .expect(400);
    expect(res.body.errors).toEqual([expect.stringMatching(/^name: /)]);
  });

  it('answers 400 for an undeclared property', async () => {
    await request(app.getHttpServer())
      .post('/test-validation')
      .send({ name: 'ok', role: 'admin' })
      .expect(400);
  });

  it('answers 400 for an empty body', async () => {
    await request(app.getHttpServer()).post('/test-validation').expect(400);
  });

  it('coerces and validates query parameters', async () => {
    const ok = await request(app.getHttpServer())
      .get('/test-validation?page=3')
      .expect(200);
    expect(ok.body).toEqual({ page: 3, type: 'number' });

    await request(app.getHttpServer()).get('/test-validation?page=abc').expect(400);
    await request(app.getHttpServer()).get('/test-validation?page=0').expect(400);
    await request(app.getHttpServer()).get('/test-validation').expect(400);
  });

  it('validates route params', async () => {
    const id = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';
    await request(app.getHttpServer()).get(`/test-validation/${id}`).expect(200);
    await request(app.getHttpServer()).get('/test-validation/42').expect(400);
  });

  it('answers 500 for a route that reads input without declaring a schema', async () => {
    await request(app.getHttpServer()).get('/test-validation/unvalidated').expect(500);
  });
});
