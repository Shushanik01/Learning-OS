import type { DsaAttemptResult, DsaProblemStatus } from '../generated/prisma/enums.js';

export interface NextStatusInput {
  /** The problem's status before the attempt. */
  current: DsaProblemStatus;
  /** Solved before this attempt: status SOLVED or REVIEW, or an earlier attempt that solved it. */
  wasSolved: boolean;
  result: DsaAttemptResult;
  /** The new attempt is the latest one (a tie with the latest counts as latest). */
  isLatest: boolean;
}

/**
 * The status after logging an attempt (contract section 3, decision D3).
 *
 *  - An attempt dated before the latest one is old news: the status stays.
 *  - A solved attempt makes the problem SOLVED.
 *  - A failed attempt on a problem that was solved before means "needs another look": REVIEW.
 *  - A failed attempt on a problem never solved means "working on it": IN_PROGRESS.
 *
 * A pure function, so every row of the table is a one-line unit test.
 */
export function nextStatus({ current, wasSolved, result, isLatest }: NextStatusInput): DsaProblemStatus {
  if (!isLatest) return current;
  if (result === 'SOLVED') return 'SOLVED';
  return wasSolved ? 'REVIEW' : 'IN_PROGRESS';
}
