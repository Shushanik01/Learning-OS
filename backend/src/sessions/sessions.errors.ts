import { BadRequestException, ConflictException } from '@nestjs/common';
import { isDbViolation, isTransactionConflict } from '../common/db-errors.js';

export { isTransactionConflict };

/**
 * The errors of the sessions API. The `code` values and messages are part of the contract
 * (docs/architecture/sessions-api.md, section 6); the frontend switches on the code and shows
 * the message as it is. The global exception filter copies `code` into the response body.
 */
export const sessionsError = {
  alreadyActive: () =>
    new ConflictException({
      code: 'SESSION_ALREADY_ACTIVE',
      message: 'A learning session is already running. Stop it before starting a new one.',
    }),
  overlap: () =>
    new ConflictException({
      code: 'SESSION_OVERLAP',
      message: 'This time overlaps another learning session.',
    }),
  notRunning: () =>
    new ConflictException({
      code: 'SESSION_NOT_RUNNING',
      message: 'Only a running session can be paused.',
    }),
  notPaused: () =>
    new ConflictException({
      code: 'SESSION_NOT_PAUSED',
      message: 'Only a paused session can be resumed.',
    }),
  alreadyCompleted: () =>
    new ConflictException({
      code: 'SESSION_ALREADY_COMPLETED',
      message: 'This session has already been stopped.',
    }),
  invalidEndTime: () =>
    new BadRequestException({
      code: 'INVALID_END_TIME',
      message: 'The end time must be between the session start and now.',
    }),
  invalidTimeRange: () =>
    new BadRequestException({
      code: 'INVALID_TIME_RANGE',
      message: 'A logged session must end in the past.',
    }),
  timerTimesLocked: () =>
    new BadRequestException({
      code: 'TIMER_TIMES_LOCKED',
      message: 'The times of a timer session cannot be changed. Delete it and log it by hand instead.',
    }),
  /** A transaction that timed out or lost a conflict: the client can simply call again. */
  busy: () => new ConflictException('This session is being changed right now. Try again in a moment.'),
};

/** Names of the hand-written constraints (see the migration). */
export const ONE_OPEN_INDEX = 'learning_sessions_one_open_key';
export const NO_OVERLAP_CONSTRAINT = 'learning_sessions_no_overlap_excl';

/** Unique violation on "at most one open session" (SQLSTATE 23505). */
export function isOneOpenViolation(error: unknown): boolean {
  return isDbViolation(error, '23505', ONE_OPEN_INDEX);
}

/** Exclusion violation on "no two sessions overlap" (SQLSTATE 23P01). */
export function isOverlapViolation(error: unknown): boolean {
  return isDbViolation(error, '23P01', NO_OVERLAP_CONSTRAINT);
}
