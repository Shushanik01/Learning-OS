import type { DsaProblemStatus } from '../generated/prisma/enums.js';
import { nextStatus } from './next-status.js';

const ALL: DsaProblemStatus[] = ['NOT_STARTED', 'IN_PROGRESS', 'SOLVED', 'REVIEW'];

describe('nextStatus', () => {
  describe('a latest attempt', () => {
    it.each(ALL)('SOLVED always gives SOLVED (from %s, solved before or not)', (current) => {
      expect(nextStatus({ current, wasSolved: false, result: 'SOLVED', isLatest: true })).toBe('SOLVED');
      expect(nextStatus({ current, wasSolved: true, result: 'SOLVED', isLatest: true })).toBe('SOLVED');
    });

    it.each(ALL)('FAILED on a problem never solved gives IN_PROGRESS (from %s)', (current) => {
      expect(nextStatus({ current, wasSolved: false, result: 'FAILED', isLatest: true })).toBe('IN_PROGRESS');
    });

    it.each(ALL)('FAILED on a problem solved before gives REVIEW (from %s)', (current) => {
      expect(nextStatus({ current, wasSolved: true, result: 'FAILED', isLatest: true })).toBe('REVIEW');
    });
  });

  describe('an older attempt logged late', () => {
    it.each(ALL)('leaves %s alone, whatever the result', (current) => {
      for (const result of ['SOLVED', 'FAILED'] as const) {
        for (const wasSolved of [true, false]) {
          expect(nextStatus({ current, wasSolved, result, isLatest: false })).toBe(current);
        }
      }
    });
  });
});
