import { Prisma } from '../generated/prisma/client.js';
import { dsaError, isPatternLinkViolation, isTitleTakenViolation, translateDsaError } from './dsa.errors.js';

function prismaError(code: string, cause?: object): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: 'test',
    meta: cause ? { driverAdapterError: { cause } } : undefined,
  });
}

const titleTaken = prismaError('P2002', {
  originalCode: '23505',
  originalMessage: 'duplicate key value violates unique constraint "dsa_problems_title_lower_key"',
  constraint: { index: 'dsa_problems_title_lower_key' },
});
const linkFk = prismaError('P2003', {
  originalCode: '23503',
  originalMessage:
    'insert or update on table "dsa_pattern_problems" violates foreign key constraint "dsa_pattern_problems_pattern_id_fkey"',
});
const restrictFk = prismaError('P2003', {
  originalCode: '23503',
  originalMessage:
    'update or delete on table "dsa_patterns" violates RESTRICT setting of foreign key constraint "dsa_pattern_problems_pattern_id_fkey" on table "dsa_pattern_problems"',
});

describe('dsaError', () => {
  it.each([
    [dsaError.problemTitleTaken(), 409, 'PROBLEM_TITLE_TAKEN', 'A problem with this title already exists.'],
    [
      dsaError.patternHasProblems(),
      409,
      'PATTERN_HAS_PROBLEMS',
      'This pattern still has problems. Move them to another pattern or delete them first.',
    ],
    [
      dsaError.primaryPatternNotLinked(),
      400,
      'PRIMARY_PATTERN_NOT_LINKED',
      "The primary pattern must be one of the problem's patterns.",
    ],
    [dsaError.invalidAttemptTime(), 400, 'INVALID_ATTEMPT_TIME', 'The attempt time cannot be in the future.'],
    [
      dsaError.topicsArePatterns(),
      409,
      'DSA_TOPICS_ARE_PATTERNS',
      'Topics of Data Structures & Algorithms are its patterns. Add a pattern on the DSA page.',
    ],
    [dsaError.patternStaysTopLevel(), 409, 'PATTERN_STAYS_TOP_LEVEL', 'A DSA pattern stays at the top level.'],
  ])('carries the contract code and message (%#)', (error, status, code, message) => {
    expect(error.getStatus()).toBe(status);
    expect(error.getResponse()).toEqual({ code, message });
  });
});

describe('constraint recognisers', () => {
  it('recognises the title index and the pattern link foreign key, and only those', () => {
    expect(isTitleTakenViolation(titleTaken)).toBe(true);
    expect(isPatternLinkViolation(titleTaken)).toBe(false);
    expect(isPatternLinkViolation(linkFk)).toBe(true);
    expect(isTitleTakenViolation(linkFk)).toBe(false);
  });

  it('recognises the foreign key when a RESTRICT stops the cascade of a pattern delete', () => {
    expect(isPatternLinkViolation(restrictFk)).toBe(true);
  });

  it('ignores the same codes on other constraints', () => {
    const otherUnique = prismaError('P2002', {
      originalCode: '23505',
      originalMessage: 'duplicate key value violates unique constraint "dsa_problems_pkey"',
      constraint: { index: 'dsa_problems_pkey' },
    });
    const otherFk = prismaError('P2003', {
      originalCode: '23503',
      originalMessage: 'violates foreign key constraint "topics_direction_id_fkey"',
    });
    expect(isTitleTakenViolation(otherUnique)).toBe(false);
    expect(isPatternLinkViolation(otherFk)).toBe(false);
    expect(isTitleTakenViolation(new Error('x'))).toBe(false);
  });
});

describe('translateDsaError', () => {
  it('turns a title clash into 409 PROBLEM_TITLE_TAKEN', () => {
    expect(translateDsaError(titleTaken)).toMatchObject({ response: { code: 'PROBLEM_TITLE_TAKEN' } });
  });

  it('turns a link to a vanished pattern into 404 "Pattern not found"', () => {
    const error = translateDsaError(linkFk) as { getStatus(): number; message: string };
    expect(error.getStatus()).toBe(404);
    expect(error.message).toBe('Pattern not found');
  });

  it('turns a transaction timeout, conflict or deadlock into 409 with the retry message', () => {
    for (const code of ['P2028', 'P2034']) {
      const error = translateDsaError(prismaError(code)) as { getStatus(): number; message: string };
      expect(error.getStatus()).toBe(409);
      expect(error.message).toBe('This problem is being changed right now. Try again in a moment.');
    }
  });

  it('returns anything else unchanged', () => {
    const other = new Error('boom');
    expect(translateDsaError(other)).toBe(other);
  });
});
