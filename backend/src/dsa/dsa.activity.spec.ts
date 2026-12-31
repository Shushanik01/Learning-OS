import {
  attemptLoggedEntry,
  patternCreatedEntry,
  problemCreatedEntry,
  problemDeletedEntry,
  problemStatusChangedEntry,
  statusLabel,
} from './dsa.activity.js';

describe('DSA activity entries', () => {
  it('describes a new pattern', () => {
    expect(patternCreatedEntry('p1', 't1', 'Monotonic Stack')).toEqual({
      actionType: 'DSA_PATTERN_CREATED',
      entityType: 'dsa_pattern',
      entityId: 'p1',
      description: 'Added pattern "Monotonic Stack"',
      metadata: { topicId: 't1' },
    });
  });

  it('describes a new and a deleted problem without anything but small facts', () => {
    expect(problemCreatedEntry('x', 'Two Sum', 'EASY')).toEqual({
      actionType: 'DSA_PROBLEM_CREATED',
      entityType: 'dsa_problem',
      entityId: 'x',
      description: 'Added problem "Two Sum"',
      metadata: { difficulty: 'EASY' },
    });
    expect(problemDeletedEntry('x', 'Two Sum', 3)).toEqual({
      actionType: 'DSA_PROBLEM_DELETED',
      entityType: 'dsa_problem',
      entityId: 'x',
      description: 'Deleted problem "Two Sum"',
      metadata: { attemptCount: 3 },
    });
  });

  it.each([
    ['NOT_STARTED', 'Not started'],
    ['IN_PROGRESS', 'In progress'],
    ['SOLVED', 'Solved'],
    ['REVIEW', 'Review'],
  ] as const)('labels the status %s as "%s"', (status, label) => {
    expect(statusLabel(status)).toBe(label);
  });

  it('describes a status change with the label of the new status', () => {
    expect(problemStatusChangedEntry('x', 'Two Sum', 'SOLVED', 'REVIEW')).toEqual({
      actionType: 'DSA_PROBLEM_STATUS_CHANGED',
      entityType: 'dsa_problem',
      entityId: 'x',
      description: 'Marked "Two Sum" as Review',
      metadata: { from: 'SOLVED', to: 'REVIEW' },
    });
  });

  it('says "Solved" for a solved attempt and "(not solved)" for a failed one', () => {
    const base = {
      problemId: 'x',
      title: 'Two Sum',
      attemptId: 'a1',
      timeSpentSeconds: 600,
      statusFrom: 'NOT_STARTED',
      statusTo: 'SOLVED',
    } as const;

    expect(attemptLoggedEntry({ ...base, result: 'SOLVED' })).toEqual({
      actionType: 'DSA_ATTEMPT_LOGGED',
      entityType: 'dsa_problem',
      entityId: 'x',
      description: 'Solved "Two Sum"',
      metadata: { attemptId: 'a1', result: 'SOLVED', timeSpentSeconds: 600, statusFrom: 'NOT_STARTED', statusTo: 'SOLVED' },
    });
    expect(attemptLoggedEntry({ ...base, result: 'FAILED', timeSpentSeconds: null }).description).toBe(
      'Attempted "Two Sum" (not solved)',
    );
  });
});
