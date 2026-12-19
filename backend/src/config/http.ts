import {
  type ArgumentsHost,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { GlobalExceptionFilter } from '../common/filters/global-exception.filter.js';
import type { Env } from './env.js';

export const API_PREFIX = 'api';

// The scheduler calls /internal/jobs/* directly, never through the proxy (api-routing.md, A4).
export const UNPREFIXED_ROUTES = ['internal/{*path}'];

type CorsOptions = NonNullable<Parameters<INestApplication['enableCors']>[0]>;

/**
 * Exactly one origin, APP_ORIGIN. Never `*` or a reflected Origin, because
 * credentials (the session cookie) are allowed. Without APP_ORIGIN no origin
 * is allowed.
 */
export function buildCorsOptions(appOrigin: Env['APP_ORIGIN']): CorsOptions {
  if (appOrigin === undefined) return { origin: false };

  return {
    origin: [appOrigin],
    credentials: true,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
    // Only what the client sends.
    allowedHeaders: ['Content-Type', 'Accept', 'X-CSRF-Token'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  };
}

/**
 * Express's default JSON limit is 100 kB. A note may hold up to 200 000
 * characters, and one character can take up to 4 bytes in UTF-8 (Armenian
 * letters take 2), so 1 MB fits the largest valid note. Anything bigger gets 413.
 */
export const JSON_BODY_LIMIT = '1mb';

export function configureHttp(
  app: INestApplication,
  options: { appOrigin: Env['APP_ORIGIN'] },
): void {
  // Registered before app.init(), so Nest does not add its default JSON parser.
  (app as NestExpressApplication).useBodyParser('json', { limit: JSON_BODY_LIMIT });
  app.setGlobalPrefix(API_PREFIX, { exclude: UNPREFIXED_ROUTES });
  app.enableCors(buildCorsOptions(options.appOrigin));
}

// Call after app.init(). Nest answers "no such route" only under the global
// prefix; anything else would get Express's HTML page instead of the JSON error.
export function finalizeHttp(app: INestApplication): void {
  const filter = new GlobalExceptionFilter(app.get(HttpAdapterHost));
  app.getHttpAdapter().use((req: { method: string; url: string }, res: unknown) => {
    const path = req.url.split('?')[0];
    const host = {
      switchToHttp: () => ({ getRequest: () => req, getResponse: () => res }),
    } as ArgumentsHost;
    filter.catch(new NotFoundException(`Cannot ${req.method} ${path}`), host);
  });
}
