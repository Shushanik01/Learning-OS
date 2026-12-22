import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  GoneException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { resolveError } from './global-exception.filter.js';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError(`internal text for ${code}`, {
    code,
    clientVersion: 'test',
  });

describe('resolveError', () => {
  it('keeps the status of an HttpException and gives it a stable code', () => {
    expect(resolveError(new NotFoundException('No such topic'))).toEqual({
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'No such topic',
    });
    expect(resolveError(new ConflictException()).code).toBe('CONFLICT');
    expect(resolveError(new ForbiddenException()).code).toBe('FORBIDDEN');
  });

  it('uses a specific code the thrower names, with its message', () => {
    expect(
      resolveError(
        new ConflictException({ code: 'STORAGE_QUOTA_EXCEEDED', message: 'Storage is full' }),
      ),
    ).toEqual({ statusCode: 409, code: 'STORAGE_QUOTA_EXCEEDED', message: 'Storage is full' });
    expect(
      resolveError(new ServiceUnavailableException({ code: 'STORAGE_NOT_CONFIGURED', message: 'No storage' })),
    ).toEqual({ statusCode: 503, code: 'STORAGE_NOT_CONFIGURED', message: 'No storage' });
  });

  it('ignores a malformed custom code and falls back to the status code', () => {
    for (const code of ['lower_case', 'X', 'HAS SPACE', 42, '<script>']) {
      expect(resolveError(new ConflictException({ code, message: 'm' })).code).toBe('CONFLICT');
    }
  });

  it('gives 410 and 503 their own codes', () => {
    expect(resolveError(new GoneException('Expired')).code).toBe('GONE');
    expect(resolveError(new ServiceUnavailableException('Down')).code).toBe('SERVICE_UNAVAILABLE');
  });

  it('turns a message array into VALIDATION_FAILED with per-field errors', () => {
    expect(
      resolveError(new BadRequestException(['email: Invalid email', 'name: Required'])),
    ).toEqual({
      statusCode: 400,
      code: 'VALIDATION_FAILED',
      message: 'Validation failed',
      errors: ['email: Invalid email', 'name: Required'],
    });
  });

  it.each([
    ['P2002', 409, 'CONFLICT'],
    ['P2003', 409, 'CONFLICT'],
    ['P2025', 404, 'NOT_FOUND'],
  ])('maps Prisma %s to %i %s', (code, statusCode, errorCode) => {
    const resolved = resolveError(prismaError(code));
    expect(resolved.statusCode).toBe(statusCode);
    expect(resolved.code).toBe(errorCode);
    expect(resolved.message).not.toContain('internal text');
  });

  it('answers 500 for an unmapped Prisma error without leaking its text', () => {
    const resolved = resolveError(prismaError('P2024'));
    expect(resolved).toEqual({
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'Internal server error',
    });
  });

  it('answers 500 for any unknown error without leaking its message', () => {
    const resolved = resolveError(new Error('password is hunter2'));
    expect(resolved.statusCode).toBe(500);
    expect(JSON.stringify(resolved)).not.toContain('hunter2');
    expect(resolveError('a thrown string').statusCode).toBe(500);
    expect(resolveError(undefined).statusCode).toBe(500);
  });

});
