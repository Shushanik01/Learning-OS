import { Prisma } from '../generated/prisma/client.js';
import {
  isOneOpenViolation,
  isOverlapViolation,
  isTransactionConflict,
  sessionsError,
} from './sessions.errors.js';

function prismaError(code: string, cause?: object): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError('failed', {
    code,
    clientVersion: 'test',
    meta: cause ? { driverAdapterError: { cause } } : undefined,
  });
}

describe('constraint recognisers', () => {
  const overlap = prismaError('P2039', {
    originalCode: '23P01',
    originalMessage: 'conflicting key value violates exclusion constraint "learning_sessions_no_overlap_excl"',
  });
  const oneOpen = prismaError('P2002', {
    originalCode: '23505',
    originalMessage: 'duplicate key value violates unique constraint "learning_sessions_one_open_key"',
    constraint: { index: 'learning_sessions_one_open_key' },
  });

  it('recognises the exclusion violation and the one-open unique violation, and only those', () => {
    expect(isOverlapViolation(overlap)).toBe(true);
    expect(isOneOpenViolation(overlap)).toBe(false);
    expect(isOneOpenViolation(oneOpen)).toBe(true);
    expect(isOverlapViolation(oneOpen)).toBe(false);
  });

  it('ignores a unique violation of another index', () => {
    const other = prismaError('P2002', {
      originalCode: '23505',
      originalMessage: 'duplicate key value violates unique constraint "learning_sessions_pkey"',
      constraint: { index: 'learning_sessions_pkey' },
    });
    expect(isOneOpenViolation(other)).toBe(false);
  });

  it('recognises transaction conflicts (timeout, write conflict or deadlock)', () => {
    expect(isTransactionConflict(prismaError('P2028'))).toBe(true);
    expect(isTransactionConflict(prismaError('P2034'))).toBe(true);
    expect(isTransactionConflict(prismaError('P2002'))).toBe(false);
    expect(isTransactionConflict(new Error('x'))).toBe(false);
  });
});

describe('sessionsError', () => {
  it.each([
    ['alreadyActive', 409, 'SESSION_ALREADY_ACTIVE', 'A learning session is already running. Stop it before starting a new one.'],
    ['overlap', 409, 'SESSION_OVERLAP', 'This time overlaps another learning session.'],
    ['notRunning', 409, 'SESSION_NOT_RUNNING', 'Only a running session can be paused.'],
    ['notPaused', 409, 'SESSION_NOT_PAUSED', 'Only a paused session can be resumed.'],
    ['alreadyCompleted', 409, 'SESSION_ALREADY_COMPLETED', 'This session has already been stopped.'],
    ['invalidEndTime', 400, 'INVALID_END_TIME', 'The end time must be between the session start and now.'],
    ['invalidTimeRange', 400, 'INVALID_TIME_RANGE', 'A logged session must end in the past.'],
    ['timerTimesLocked', 400, 'TIMER_TIMES_LOCKED', 'The times of a timer session cannot be changed. Delete it and log it by hand instead.'],
  ] as const)('%s has the contract status, code and message', (name, status, code, message) => {
    const error = sessionsError[name]();
    expect(error.getStatus()).toBe(status);
    expect(error.getResponse()).toEqual({ code, message });
  });
});
