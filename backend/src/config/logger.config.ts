import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Params } from 'nestjs-pino';
import type { DestinationStream } from 'pino';
import type { Env } from './env.js';


export const REDACT_PATHS = [
  'authorization',
  'cookie',
  '*.authorization',
  '*.cookie',
  '*.set-cookie',
  'password',
  '*.password',
  '*.passwordHash',
  '*.totp',
  '*.totpCode',
  '*.recoveryCode',
  '*.secret',
  '*.token',
];

type RequestWithId = IncomingMessage & { id?: string; originalUrl?: string };


export function createLoggerParams(
  nodeEnv: Env['NODE_ENV'],
  destination?: DestinationStream,
): Params {
  const options: NonNullable<Extract<Params['pinoHttp'], { level?: unknown }>> =
    {
      level:
        nodeEnv === 'test'
          ? 'silent'
          : nodeEnv === 'development'
            ? 'debug'
            : 'info',

      // cannot forge or inject ids. Also returned to the client; the exception
      // filter reuses req.id so an error body and its log line share one id.
      genReqId: (_req: IncomingMessage, res: ServerResponse) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },

      // Logs made while handling a request carry only req.id, not the whole req.
      quietReqLogger: true,

      customLogLevel: (_req, res, err) =>
        err || res.statusCode >= 500
          ? 'error'
          : res.statusCode >= 400
            ? 'warn'
            : 'info',

      serializers: {
        req: (req: RequestWithId) => ({
          id: req.id,
          method: req.method,
          // Path only: query strings can carry tokens.
          path: (req.originalUrl ?? req.url ?? '').split('?')[0],
        }),
        res: (res: ServerResponse) => ({ statusCode: res.statusCode }),
      },

      redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },

      transport:
        nodeEnv === 'development'
          ? { target: 'pino-pretty', options: { singleLine: true } }
          : undefined,
    };

  return { pinoHttp: destination ? [options, destination] : options };
}
