import { Body, Controller, INestApplication, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { z } from 'zod';
import { AppModule } from './../src/app.module.js';
import { AuthGuard } from '../src/auth/auth.guard.js';
import { setupSwagger } from './../src/config/swagger.js';
import { PrismaService } from './../src/prisma/prisma.service.js';

const CreateThingSchema = z.strictObject({ name: z.string().min(1).max(20) });

@Controller('test-swagger')
class TestSwaggerController {
  @Post()
  create(@Body({ schema: CreateThingSchema }) dto: z.infer<typeof CreateThingSchema>) {
    return dto;
  }
}

async function createApp(nodeEnv: 'development' | 'production') {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
    controllers: [TestSwaggerController],
  })
    .overrideProvider(PrismaService)
    .useValue({})
    .overrideProvider(AuthGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  const enabled = setupSwagger(app, nodeEnv);
  await app.init();
  return { app, enabled };
}

describe('Swagger (e2e)', () => {
  it('serves the docs outside production, built from the Zod schema', async () => {
    const { app, enabled } = await createApp('development');
    try {
      expect(enabled).toBe(true);
      await request(app.getHttpServer()).get('/api/docs').expect(200);

      const res = await request(app.getHttpServer()).get('/api/docs-json').expect(200);
      expect(res.body.info.title).toBe('Learning OS API');
      const schema = res.body.paths['/test-swagger'].post.requestBody.content['application/json'].schema;
      expect(JSON.stringify(schema)).toContain('maxLength');
      expect(JSON.stringify(schema)).toContain('"additionalProperties":false');
    } finally {
      await app.close();
    }
  });

  it('does not expose the docs in production', async () => {
    const { app, enabled } = await createApp('production');
    try {
      expect(enabled).toBe(false);
      await request(app.getHttpServer()).get('/api/docs').expect(404);
      await request(app.getHttpServer()).get('/api/docs-json').expect(404);
    } finally {
      await app.close();
    }
  });
});
