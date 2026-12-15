import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { AppModule } from './app.module.js';
import type { Env } from './config/env.js';
import { configureHttp, finalizeHttp } from './config/http.js';
import { setupSwagger } from './config/swagger.js';

async function bootstrap() {
  // Buffer startup logs until the pino logger is ready, so they share its format.
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(Logger));

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  configureHttp(app, { appOrigin: config.get('APP_ORIGIN', { infer: true }) });
  setupSwagger(app, config.get('NODE_ENV', { infer: true }));
  await app.init();
  finalizeHttp(app);
  await app.listen(config.get('PORT', { infer: true }));
}
await bootstrap();
