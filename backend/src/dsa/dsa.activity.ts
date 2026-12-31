import type { ActivityEntry } from '../activity/activity.service.js';
import type {
  DsaAttemptResult,
  DsaProblemDifficulty,
  DsaProblemStatus,
} from '../generated/prisma/enums.js';

// The Recent Activity lines of the DSA module (contract section 9). The metadata holds small
// facts only: never notes, mistakes or descriptions.

const STATUS_LABEL: Record<DsaProblemStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  SOLVED: 'Solved',
  REVIEW: 'Review',
};

export function statusLabel(status: DsaProblemStatus): string {
  return STATUS_LABEL[status];
}

export function patternCreatedEntry(patternId: string, topicId: string, name: string): ActivityEntry {
  return {
    actionType: 'DSA_PATTERN_CREATED',
    entityType: 'dsa_pattern',
    entityId: patternId,
    description: `Added pattern "${name}"`,
    metadata: { topicId },
  };
}

export function problemCreatedEntry(
  problemId: string,
  title: string,
  difficulty: DsaProblemDifficulty,
): ActivityEntry {
  return {
    actionType: 'DSA_PROBLEM_CREATED',
    entityType: 'dsa_problem',
    entityId: problemId,
    description: `Added problem "${title}"`,
    metadata: { difficulty },
  };
}

export function problemDeletedEntry(problemId: string, title: string, attemptCount: number): ActivityEntry {
  return {
    actionType: 'DSA_PROBLEM_DELETED',
    entityType: 'dsa_problem',
    entityId: problemId,
    description: `Deleted problem "${title}"`,
    metadata: { attemptCount },
  };
}

export function problemStatusChangedEntry(
  problemId: string,
  title: string,
  from: DsaProblemStatus,
  to: DsaProblemStatus,
): ActivityEntry {
  return {
    actionType: 'DSA_PROBLEM_STATUS_CHANGED',
    entityType: 'dsa_problem',
    entityId: problemId,
    description: `Marked "${title}" as ${statusLabel(to)}`,
    metadata: { from, to },
  };
}

export function attemptLoggedEntry(input: {
  problemId: string;
  title: string;
  attemptId: string;
  result: DsaAttemptResult;
  timeSpentSeconds: number | null;
  statusFrom: DsaProblemStatus;
  statusTo: DsaProblemStatus;
}): ActivityEntry {
  return {
    actionType: 'DSA_ATTEMPT_LOGGED',
    entityType: 'dsa_problem',
    entityId: input.problemId,
    description:
      input.result === 'SOLVED' ? `Solved "${input.title}"` : `Attempted "${input.title}" (not solved)`,
    metadata: {
      attemptId: input.attemptId,
      result: input.result,
      timeSpentSeconds: input.timeSpentSeconds,
      statusFrom: input.statusFrom,
      statusTo: input.statusTo,
    },
  };
}
