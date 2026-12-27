import { Prisma } from '../generated/prisma/client.js';
import { dbViolationOf, isDbViolation } from './db-errors.js';

/** The shape Prisma 7 gives for errors that come through the pg driver adapter (seen in the DB tests). */
function prismaError(code: string, cause: object): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: 'test',
    meta: { driverAdapterError: { name: 'DriverAdapterError', cause } },
  });
}

describe('dbViolationOf', () => {
  it('reads the index name of a unique violation', () => {
    const error = prismaError('P2002', {
      originalCode: '23505',
      originalMessage: 'duplicate key value violates unique constraint "some_key"',
      constraint: { index: 'some_key' },
    });
    expect(dbViolationOf(error)).toEqual({ sqlState: '23505', constraint: 'some_key' });
  });

  it('reads the constraint name out of the message of an exclusion violation (23P01)', () => {
    const error = prismaError('P2039', {
      originalCode: '23P01',
      originalMessage: 'conflicting key value violates exclusion constraint "some_excl"',
    });
    expect(dbViolationOf(error)).toEqual({ sqlState: '23P01', constraint: 'some_excl' });
    expect(isDbViolation(error, '23P01', 'some_excl')).toBe(true);
    expect(isDbViolation(error, '23P01', 'another_excl')).toBe(false);
    expect(isDbViolation(error, '23505', 'some_excl')).toBe(false);
  });

  it('knows nothing about other errors', () => {
    expect(dbViolationOf(new Error('x'))).toBeUndefined();
    expect(dbViolationOf(undefined)).toBeUndefined();
    const noCause = new Prisma.PrismaClientKnownRequestError('x', { code: 'P2025', clientVersion: 't' });
    expect(dbViolationOf(noCause)).toBeUndefined();
    expect(isDbViolation(noCause, '23505', 'a')).toBe(false);
  });
});
