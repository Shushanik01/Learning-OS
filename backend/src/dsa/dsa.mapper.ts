import type { Prisma } from '../generated/prisma/client.js';
import type {
  DsaAttemptResult,
  DsaProblemDifficulty,
  DsaProblemStatus,
} from '../generated/prisma/enums.js';

// Responses are built field by field (contract: docs/architecture/dsa-api.md, section 4),
// so a column added to a table later is never exposed by accident.

/** Newest attempt first; the ties are broken the same way in the database queries. */
export const ATTEMPT_ORDER = [
  { attemptedAt: 'desc' },
  { createdAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.DsaProblemAttemptOrderByWithRelationInput[];

const PATTERN_LINKS = {
  select: {
    isPrimary: true,
    pattern: { select: { id: true, topicId: true, topic: { select: { name: true, sortOrder: true } } } },
  },
} satisfies Prisma.DsaProblem$patternsArgs;

/** What a list row needs: the patterns, the number of attempts and only the latest attempt. */
export const PROBLEM_SUMMARY_INCLUDE = {
  patterns: PATTERN_LINKS,
  attempts: {
    select: { id: true, result: true, attemptedAt: true, createdAt: true },
    orderBy: ATTEMPT_ORDER,
    take: 1,
  },
  _count: { select: { attempts: true } },
} satisfies Prisma.DsaProblemInclude;

/** The problem page: the same, with every attempt. */
export const PROBLEM_DETAIL_INCLUDE = {
  patterns: PATTERN_LINKS,
  attempts: { orderBy: ATTEMPT_ORDER },
  _count: { select: { attempts: true } },
} satisfies Prisma.DsaProblemInclude;

export type ProblemSummaryRow = Prisma.DsaProblemGetPayload<{ include: typeof PROBLEM_SUMMARY_INCLUDE }>;
export type ProblemDetailRow = Prisma.DsaProblemGetPayload<{ include: typeof PROBLEM_DETAIL_INCLUDE }>;
export type AttemptRow = Prisma.DsaProblemAttemptGetPayload<object>;

export interface DsaPatternRef {
  id: string;
  topicId: string;
  name: string;
  isPrimary: boolean;
}

export interface DsaProblemSummary {
  id: string;
  title: string;
  difficulty: DsaProblemDifficulty;
  status: DsaProblemStatus;
  platform: string | null;
  problemUrl: string | null;
  patterns: DsaPatternRef[];
  attemptCount: number;
  lastAttemptAt: string | null;
  lastResult: DsaAttemptResult | null;
  createdAt: string;
  updatedAt: string;
}

export interface DsaAttempt {
  id: string;
  problemId: string;
  result: DsaAttemptResult;
  timeSpentSeconds: number | null;
  approachNotes: string | null;
  mistakes: string | null;
  solutionNotes: string | null;
  attemptedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface DsaProblem extends DsaProblemSummary {
  description: string | null;
  solutionUrl: string | null;
  attempts: DsaAttempt[];
}

export interface DsaAttemptCreated {
  attempt: DsaAttempt;
  problem: DsaProblem;
}

export interface DsaPattern {
  id: string;
  topicId: string;
  name: string;
  description: string | null;
  sortOrder: number;
  problemCount: number;
  solvedCount: number;
  reviewCount: number;
}

/** One row of the pattern query (see PatternsService); counts may arrive as bigint. */
export interface PatternRow {
  id: string;
  topic_id: string;
  name: string;
  description: string | null;
  sort_order: number;
  problem_count: number | bigint;
  solved_count: number | bigint;
  review_count: number | bigint;
}

export function toPatternResponse(row: PatternRow): DsaPattern {
  return {
    id: row.id,
    topicId: row.topic_id,
    name: row.name,
    description: row.description,
    sortOrder: row.sort_order,
    problemCount: Number(row.problem_count),
    solvedCount: Number(row.solved_count),
    reviewCount: Number(row.review_count),
  };
}

type AttemptKey = Pick<AttemptRow, 'id' | 'attemptedAt' | 'createdAt'>;

/** attemptedAt DESC, createdAt DESC, id DESC: sorting with this puts the newest first. */
export function compareAttemptsNewestFirst(a: AttemptKey, b: AttemptKey): number {
  return (
    b.attemptedAt.getTime() - a.attemptedAt.getTime() ||
    b.createdAt.getTime() - a.createdAt.getTime() ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

/** The primary first, then by the pattern topic's sortOrder, name (the id makes it stable). */
export function sortPatternRefs(refs: DsaPatternRef[], sortOrders: ReadonlyMap<string, number>): DsaPatternRef[] {
  return [...refs].sort(
    (a, b) =>
      Number(b.isPrimary) - Number(a.isPrimary) ||
      (sortOrders.get(a.id) ?? 0) - (sortOrders.get(b.id) ?? 0) ||
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0) ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
}

export function toAttemptResponse(row: AttemptRow): DsaAttempt {
  return {
    id: row.id,
    problemId: row.problemId,
    result: row.result,
    // BIGINT arrives as a bigint; at most 86400, so Number() is exact.
    timeSpentSeconds: row.timeSpentSeconds === null ? null : Number(row.timeSpentSeconds),
    approachNotes: row.approachNotes,
    mistakes: row.mistakes,
    solutionNotes: row.solutionNotes,
    attemptedAt: row.attemptedAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toProblemSummary(row: ProblemSummaryRow): DsaProblemSummary {
  const sortOrders = new Map(row.patterns.map((link) => [link.pattern.id, link.pattern.topic.sortOrder]));
  const refs = row.patterns.map((link) => ({
    id: link.pattern.id,
    topicId: link.pattern.topicId,
    name: link.pattern.topic.name,
    isPrimary: link.isPrimary,
  }));
  const latest = [...row.attempts].sort(compareAttemptsNewestFirst)[0];

  return {
    id: row.id,
    title: row.title,
    difficulty: row.difficulty,
    status: row.status,
    platform: row.platform,
    problemUrl: row.problemUrl,
    patterns: sortPatternRefs(refs, sortOrders),
    attemptCount: row._count.attempts,
    lastAttemptAt: latest === undefined ? null : latest.attemptedAt.toISOString(),
    lastResult: latest === undefined ? null : latest.result,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function toProblemResponse(row: ProblemDetailRow): DsaProblem {
  return {
    ...toProblemSummary(row),
    description: row.description,
    solutionUrl: row.solutionUrl,
    attempts: [...row.attempts].sort(compareAttemptsNewestFirst).map(toAttemptResponse),
  };
}

// ---------------------------------------------------------------- summary

export type DsaSummaryDifficulty = { total: number; solved: number };

export interface DsaSummary {
  totalProblems: number;
  solved: number;
  review: number;
  inProgress: number;
  notStarted: number;
  byDifficulty: Record<DsaProblemDifficulty, DsaSummaryDifficulty>;
  attempts: { total: number; solved: number; failed: number };
  successRate: number | null;
  timeSpentSeconds: number;
}

/** `COUNT(*)` of problems grouped by difficulty and status. */
export interface ProblemGroupRow {
  difficulty: DsaProblemDifficulty;
  status: DsaProblemStatus;
  count: number | bigint;
}

/** The totals of all attempts. */
export interface AttemptTotalsRow {
  total: number | bigint;
  solved: number | bigint;
  failed: number | bigint;
  time_spent_seconds: number | bigint;
}

/**
 * Builds the summary from two small aggregate results. Solved = SOLVED + REVIEW: a REVIEW
 * problem was solved before (decision D2). Each problem is one row of the table, so a problem
 * in three patterns is counted once here.
 */
export function toSummaryResponse(groups: ProblemGroupRow[], totals: AttemptTotalsRow): DsaSummary {
  const byStatus: Record<DsaProblemStatus, number> = { NOT_STARTED: 0, IN_PROGRESS: 0, SOLVED: 0, REVIEW: 0 };
  const byDifficulty: Record<DsaProblemDifficulty, DsaSummaryDifficulty> = {
    EASY: { total: 0, solved: 0 },
    MEDIUM: { total: 0, solved: 0 },
    HARD: { total: 0, solved: 0 },
  };
  for (const group of groups) {
    const count = Number(group.count);
    byStatus[group.status] += count;
    byDifficulty[group.difficulty].total += count;
    if (group.status === 'SOLVED' || group.status === 'REVIEW') byDifficulty[group.difficulty].solved += count;
  }

  const attempts = {
    total: Number(totals.total),
    solved: Number(totals.solved),
    failed: Number(totals.failed),
  };
  return {
    totalProblems: byStatus.NOT_STARTED + byStatus.IN_PROGRESS + byStatus.SOLVED + byStatus.REVIEW,
    solved: byStatus.SOLVED + byStatus.REVIEW,
    review: byStatus.REVIEW,
    inProgress: byStatus.IN_PROGRESS,
    notStarted: byStatus.NOT_STARTED,
    byDifficulty,
    attempts,
    successRate: attempts.total === 0 ? null : Math.round((100 * attempts.solved) / attempts.total),
    timeSpentSeconds: Number(totals.time_spent_seconds),
  };
}
