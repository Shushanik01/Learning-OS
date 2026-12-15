import {
  type ArgumentsHost,
  type INestApplication,
  NotFoundException,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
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
    // Only what the client sends. Add the CSRF header here when it is decided.
    allowedHeaders: ['Content-Type', 'Accept'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600,
  };
}

export function configureHttp(
  app: INestApplication,
  options: { appOrigin: Env['APP_ORIGIN'] },
): void {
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
