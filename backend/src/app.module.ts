import { Module } from '@nestjs/common';
import { APP_FILTER, APP_PIPE } from '@nestjs/core';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { LoggerModule } from 'nestjs-pino';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter.js';
import { ZodValidationPipe } from './common/pipes/zod-validation.pipe.js';
import { type Env, validateEnv } from './config/env.js';
import { createLoggerParams } from './config/logger.config.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { AuthModule } from './auth/auth.module.js';
import { HealthModule } from './health/health.module.js';
import { ActivityModule } from './activity/activity.module.js';
import { DirectionsModule } from './directions/directions.module.js';
import { LibraryModule } from './library/library.module.js';
import { FilesModule } from './files/files.module.js';
import { StorageModule } from './storage/storage.module.js';
import { SessionsModule } from './sessions/sessions.module.js';
import { DsaModule } from './dsa/dsa.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    LoggerModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) =>
        createLoggerParams(config.get('NODE_ENV', { infer: true })),
    }),
    PrismaModule,
    AuthModule,
    HealthModule,
    ActivityModule,
    DirectionsModule,
    LibraryModule,
    StorageModule,
    FilesModule,
    SessionsModule,
    DsaModule,
  ],
  providers: [
    { provide: APP_PIPE, useClass: ZodValidationPipe },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
  ],
})
export class AppModule {}
