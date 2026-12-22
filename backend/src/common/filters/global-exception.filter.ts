import {type ArgumentsHost, Catch, type ExceptionFilter, HttpException,HttpStatus, Logger,} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { Prisma } from '../../generated/prisma/client.js';

export interface ErrorResponseBody {
  statusCode: number;
  code: string;
  message: string;
  errors?: string[];
  requestId: string;
}

type ResolvedError = Omit<ErrorResponseBody, 'requestId'>;

const CODE_BY_STATUS: Record<number, string> = {
  [HttpStatus.BAD_REQUEST]: 'BAD_REQUEST',
  [HttpStatus.UNAUTHORIZED]: 'UNAUTHORIZED',
  [HttpStatus.FORBIDDEN]: 'FORBIDDEN',
  [HttpStatus.NOT_FOUND]: 'NOT_FOUND',
  [HttpStatus.METHOD_NOT_ALLOWED]: 'METHOD_NOT_ALLOWED',
  [HttpStatus.CONFLICT]: 'CONFLICT',
  [HttpStatus.GONE]: 'GONE',
  [HttpStatus.PAYLOAD_TOO_LARGE]: 'PAYLOAD_TOO_LARGE',
  [HttpStatus.UNPROCESSABLE_ENTITY]: 'UNPROCESSABLE_ENTITY',
  [HttpStatus.TOO_MANY_REQUESTS]: 'TOO_MANY_REQUESTS',
  [HttpStatus.SERVICE_UNAVAILABLE]: 'SERVICE_UNAVAILABLE',
};

/**
 * A thrower may name a more specific code than the status gives, so the client
 * can react to it, e.g.
 * `new ConflictException({ code: 'STORAGE_QUOTA_EXCEEDED', message: '...' })`.
 * Only SCREAMING_SNAKE_CASE is accepted; anything else falls back to the status code.
 */
const CUSTOM_CODE = /^[A-Z][A-Z0-9_]{2,59}$/;

function customCode(response: unknown): string | undefined {
  if (typeof response !== 'object' || response === null) return undefined;
  const code = (response as { code?: unknown }).code;
  return typeof code === 'string' && CUSTOM_CODE.test(code) ? code : undefined;
}

const INTERNAL_ERROR: ResolvedError = {
  statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
  code: 'INTERNAL_ERROR',
  message: 'Internal server error',
};

function codeFor(status: number): string {
  return (
    CODE_BY_STATUS[status] ??
    (status >= 500 ? 'INTERNAL_ERROR' : `HTTP_${status}`)
  );
}

function fromPrisma(
  error: Prisma.PrismaClientKnownRequestError,
): ResolvedError | undefined {
  switch (error.code) {
    case 'P2002': // unique constraint (incl. tags_name_lower_key, topic sibling name)
      return {
        statusCode: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'A record with these values already exists',
      };
    case 'P2003': // foreign key / RESTRICT (e.g. deleting a note that still has files)
      return {
        statusCode: HttpStatus.CONFLICT,
        code: 'CONFLICT',
        message: 'The operation conflicts with related records',
      };
    case 'P2025': // record required by the operation was not found
      return {
        statusCode: HttpStatus.NOT_FOUND,
        code: 'NOT_FOUND',
        message: 'Record not found',
      };
    default:
      return undefined;
  }
}

export function resolveError(exception: unknown): ResolvedError {
  if (exception instanceof HttpException) {
    const statusCode = exception.getStatus();
    const response = exception.getResponse();
    const raw =
      typeof response === 'string'
        ? response
        : ((response as { message?: unknown }).message ?? exception.message);

    // Nest convention: a message array is a list of validation problems.
    if (Array.isArray(raw)) {
      return {
        statusCode,
        code: statusCode === 400 ? 'VALIDATION_FAILED' : codeFor(statusCode),
        message: 'Validation failed',
        errors: raw.map(String),
      };
    }
    return {
      statusCode,
      code: customCode(response) ?? codeFor(statusCode),
      message: typeof raw === 'string' ? raw : exception.message,
    };
  }

  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    return fromPrisma(exception) ?? INTERNAL_ERROR;
  }

  // Unknown error: never reveal what it was.
  return INTERNAL_ERROR;
}

@Catch()
export class GlobalExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalExceptionFilter.name);

  constructor(private readonly httpAdapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const { httpAdapter } = this.httpAdapterHost;
    const ctx = host.switchToHttp();
    const request = ctx.getRequest<unknown>();
    const response = ctx.getResponse<unknown>();

    // The request logger (see config/logger.config.ts) assigns req.id, so the id
    // in the error body is the id on every log line of this request.
    const assigned = (request as { id?: unknown }).id;
    const requestId = typeof assigned === 'string' ? assigned : randomUUID();
    const resolved = resolveError(exception);

    // Only server errors are logged here, with the stack. Client errors (4xx)
    // are already logged by the request logger with their status and path.
    if (resolved.statusCode >= 500) {
      this.logger.error({
        err:
          exception instanceof Error ? exception : new Error(String(exception)),
        requestId,
        method: httpAdapter.getRequestMethod(request),
        path: String(httpAdapter.getRequestUrl(request)).split('?')[0],
        statusCode: resolved.statusCode,
      });
    }

    if (httpAdapter.isHeadersSent(response)) {
      httpAdapter.end(response);
      return;
    }
    httpAdapter.setHeader(response, 'X-Request-Id', requestId);
    const body: ErrorResponseBody = { ...resolved, requestId };
    httpAdapter.reply(response, body, resolved.statusCode);
  }
}
