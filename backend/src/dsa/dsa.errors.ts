import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { isDbViolation, isTransactionConflict } from '../common/db-errors.js';
import { PATTERN_LINK_FK, PROBLEM_TITLE_INDEX } from './dsa.constants.js';

/**
 * The errors of the DSA API. The `code` values and messages are part of the contract
 * (docs/architecture/dsa-api.md, section 6); the frontend switches on the code and shows
 * the message as it is. The global exception filter copies `code` into the response body.
 */
export const dsaError = {
  problemTitleTaken: () =>
    new ConflictException({
      code: 'PROBLEM_TITLE_TAKEN',
      message: 'A problem with this title already exists.',
    }),
  patternHasProblems: () =>
    new ConflictException({
      code: 'PATTERN_HAS_PROBLEMS',
      message: 'This pattern still has problems. Move them to another pattern or delete them first.',
    }),
  primaryPatternNotLinked: () =>
    new BadRequestException({
      code: 'PRIMARY_PATTERN_NOT_LINKED',
      message: "The primary pattern must be one of the problem's patterns.",
    }),
  invalidAttemptTime: () =>
    new BadRequestException({
      code: 'INVALID_ATTEMPT_TIME',
      message: 'The attempt time cannot be in the future.',
    }),
  topicsArePatterns: () =>
    new ConflictException({
      code: 'DSA_TOPICS_ARE_PATTERNS',
      message: 'Topics of Data Structures & Algorithms are its patterns. Add a pattern on the DSA page.',
    }),
  patternStaysTopLevel: () =>
    new ConflictException({
      code: 'PATTERN_STAYS_TOP_LEVEL',
      message: 'A DSA pattern stays at the top level.',
    }),
  /** A transaction that timed out or lost a conflict: the client can simply call again. */
  busy: () => new ConflictException('This problem is being changed right now. Try again in a moment.'),
  patternNotFound: () => new NotFoundException('Pattern not found'),
  problemNotFound: () => new NotFoundException('Problem not found'),
  attemptNotFound: () => new NotFoundException('Attempt not found'),
};

/** Unique violation on "one problem title, whatever the case" (SQLSTATE 23505). */
export function isTitleTakenViolation(error: unknown): boolean {
  return isDbViolation(error, '23505', PROBLEM_TITLE_INDEX);
}

/** Foreign key violation on a link to a pattern that is missing or still has problems (23503). */
export function isPatternLinkViolation(error: unknown): boolean {
  return isDbViolation(error, '23503', PATTERN_LINK_FK);
}

/**
 * Turns the database's answers into the contract's errors; anything else is returned
 * unchanged. Used for writes that touch problems, links or attempts.
 *
 * A foreign key violation on the pattern link means the pattern was deleted between our
 * check and the insert (the delete direction is mapped in TopicsService.remove).
 */
export function translateDsaError(error: unknown): unknown {
  if (isTitleTakenViolation(error)) return dsaError.problemTitleTaken();
  if (isPatternLinkViolation(error)) return dsaError.patternNotFound();
  if (isTransactionConflict(error)) return dsaError.busy();
  return error;
}
