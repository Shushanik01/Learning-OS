import {
  compareAttemptsNewestFirst,
  toAttemptResponse,
  toPatternResponse,
  toProblemResponse,
  toProblemSummary,
  toSummaryResponse,
  type AttemptRow,
  type ProblemDetailRow,
} from './dsa.mapper.js';

const at = (iso: string) => new Date(iso);

function attempt(over: Partial<AttemptRow> = {}): AttemptRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    problemId: 'problem-1',
    result: 'SOLVED',
    timeSpentSeconds: null,
    approachNotes: null,
    mistakes: null,
    solutionNotes: null,
    attemptedAt: at('2026-03-02T10:00:00Z'),
    createdAt: at('2026-03-02T10:00:00Z'),
    updatedAt: at('2026-03-02T10:00:00Z'),
    ...over,
  };
}

function link(id: string, name: string, sortOrder: number, isPrimary: boolean) {
  return { isPrimary, pattern: { id, topicId: `topic-${id}`, topic: { name, sortOrder } } };
}

function problem(over: Partial<ProblemDetailRow> = {}): ProblemDetailRow {
  const attempts = over.attempts ?? [];
  return {
    id: 'problem-1',
    title: 'Two Sum',
    description: null,
    difficulty: 'EASY',
    status: 'NOT_STARTED',
    platform: null,
    problemUrl: null,
    solutionUrl: null,
    createdAt: at('2026-03-01T00:00:00Z'),
    updatedAt: at('2026-03-01T00:00:00Z'),
    patterns: [],
    attempts,
    _count: { attempts: attempts.length },
    ...over,
  };
}

describe('toAttemptResponse', () => {
  it('converts the BIGINT time spent to a number and dates to ISO strings', () => {
    expect(toAttemptResponse(attempt({ timeSpentSeconds: 3600n, mistakes: 'off by one' }))).toEqual({
      id: '00000000-0000-4000-8000-000000000001',
      problemId: 'problem-1',
      result: 'SOLVED',
      timeSpentSeconds: 3600,
      approachNotes: null,
      mistakes: 'off by one',
      solutionNotes: null,
      attemptedAt: '2026-03-02T10:00:00.000Z',
      createdAt: '2026-03-02T10:00:00.000Z',
      updatedAt: '2026-03-02T10:00:00.000Z',
    });
  });

  it('keeps an unknown time spent as null (never 0)', () => {
    expect(toAttemptResponse(attempt()).timeSpentSeconds).toBeNull();
  });
});

describe('compareAttemptsNewestFirst', () => {
  it('orders by attemptedAt, then createdAt, then id, all descending', () => {
    const a = attempt({ id: 'a', attemptedAt: at('2026-03-02T10:00:00Z'), createdAt: at('2026-03-02T10:00:00Z') });
    const b = attempt({ id: 'b', attemptedAt: at('2026-03-02T11:00:00Z'), createdAt: at('2026-03-01T00:00:00Z') });
    const c = attempt({ id: 'c', attemptedAt: at('2026-03-02T10:00:00Z'), createdAt: at('2026-03-02T10:00:05Z') });
    const d = attempt({ id: 'd', attemptedAt: at('2026-03-02T10:00:00Z'), createdAt: at('2026-03-02T10:00:05Z') });

    const sorted = [a, d, c, b].sort(compareAttemptsNewestFirst).map((row) => row.id);

    // b: latest attemptedAt. c and d tie on both dates: the larger id (d) is first. a: oldest createdAt.
    expect(sorted).toEqual(['b', 'd', 'c', 'a']);
  });
});

describe('toProblemSummary', () => {
  it('has no attempts: count 0, no last attempt', () => {
    const summary = toProblemSummary(problem());
    expect(summary).toMatchObject({ attemptCount: 0, lastAttemptAt: null, lastResult: null });
  });

  it('reports the latest attempt by attemptedAt, not by the order the rows arrive in', () => {
    const summary = toProblemSummary(
      problem({
        attempts: [
          attempt({ id: 'old', result: 'SOLVED', attemptedAt: at('2026-03-01T10:00:00Z') }),
          attempt({ id: 'new', result: 'FAILED', attemptedAt: at('2026-03-05T10:00:00Z') }),
        ],
      }),
    );
    expect(summary.lastResult).toBe('FAILED');
    expect(summary.lastAttemptAt).toBe('2026-03-05T10:00:00.000Z');
    expect(summary.attemptCount).toBe(2);
  });

  it('breaks a tie of attemptedAt by createdAt, then by id', () => {
    const sameMoment = at('2026-03-05T10:00:00Z');
    const byCreated = toProblemSummary(
      problem({
        attempts: [
          attempt({ id: 'z', result: 'SOLVED', attemptedAt: sameMoment, createdAt: at('2026-03-05T10:00:01Z') }),
          attempt({ id: 'a', result: 'FAILED', attemptedAt: sameMoment, createdAt: at('2026-03-05T10:00:02Z') }),
        ],
      }),
    );
    expect(byCreated.lastResult).toBe('FAILED');

    const byId = toProblemSummary(
      problem({
        attempts: [
          attempt({ id: 'a', result: 'SOLVED', attemptedAt: sameMoment, createdAt: sameMoment }),
          attempt({ id: 'b', result: 'FAILED', attemptedAt: sameMoment, createdAt: sameMoment }),
        ],
      }),
    );
    expect(byId.lastResult).toBe('FAILED');
  });

  it('uses the count of the database, because a list row carries only the latest attempt', () => {
    const row = problem({ attempts: [attempt()] });
    row._count.attempts = 7;
    expect(toProblemSummary(row).attemptCount).toBe(7);
  });

  it('orders the patterns: the primary first, then by sortOrder, then name', () => {
    const summary = toProblemSummary(
      problem({
        patterns: [
          link('p-b', 'Binary Search', 3, false),
          link('p-a', 'Arrays', 5, false),
          link('p-main', 'Graphs', 9, true),
          link('p-c', 'Backtracking', 3, false),
        ],
      }),
    );
    expect(summary.patterns.map((p) => p.name)).toEqual(['Graphs', 'Backtracking', 'Binary Search', 'Arrays']);
    expect(summary.patterns[0]).toEqual({ id: 'p-main', topicId: 'topic-p-main', name: 'Graphs', isPrimary: true });
    expect(summary.patterns.filter((p) => p.isPrimary)).toHaveLength(1);
  });

  it('does not leak the fields of the full problem', () => {
    expect(Object.keys(toProblemSummary(problem())).sort()).toEqual(
      [
        'attemptCount',
        'createdAt',
        'difficulty',
        'id',
        'lastAttemptAt',
        'lastResult',
        'patterns',
        'platform',
        'problemUrl',
        'status',
        'title',
        'updatedAt',
      ].sort(),
    );
  });
});

describe('toProblemResponse', () => {
  it('adds the description, the solution url and the attempts, newest first', () => {
    const response = toProblemResponse(
      problem({
        description: 'Find two numbers',
        solutionUrl: 'https://example.com/s',
        attempts: [
          attempt({ id: 'a', attemptedAt: at('2026-03-01T10:00:00Z'), timeSpentSeconds: 120n }),
          attempt({ id: 'b', attemptedAt: at('2026-03-03T10:00:00Z') }),
        ],
      }),
    );
    expect(response.description).toBe('Find two numbers');
    expect(response.solutionUrl).toBe('https://example.com/s');
    expect(response.attempts.map((a) => a.id)).toEqual(['b', 'a']);
    expect(response.attempts[1]?.timeSpentSeconds).toBe(120);
    expect(response.attemptCount).toBe(2);
  });
});

describe('toPatternResponse', () => {
  it('renames the columns and turns the counts into numbers', () => {
    expect(
      toPatternResponse({
        id: 'p1',
        topic_id: 't1',
        name: 'Graphs',
        description: null,
        sort_order: 9,
        problem_count: 10n,
        solved_count: 4,
        review_count: 2n,
      }),
    ).toEqual({
      id: 'p1',
      topicId: 't1',
      name: 'Graphs',
      description: null,
      sortOrder: 9,
      problemCount: 10,
      solvedCount: 4,
      reviewCount: 2,
    });
  });
});

describe('toSummaryResponse', () => {
  const none = { total: 0, solved: 0, failed: 0, time_spent_seconds: 0 };

  it('is all zeros, with every difficulty present and no success rate, when there is nothing', () => {
    expect(toSummaryResponse([], none)).toEqual({
      totalProblems: 0,
      solved: 0,
      review: 0,
      inProgress: 0,
      notStarted: 0,
      byDifficulty: {
        EASY: { total: 0, solved: 0 },
        MEDIUM: { total: 0, solved: 0 },
        HARD: { total: 0, solved: 0 },
      },
      attempts: { total: 0, solved: 0, failed: 0 },
      successRate: null,
      timeSpentSeconds: 0,
    });
  });

  it('counts REVIEW as solved overall and per difficulty, and shows it separately too', () => {
    const summary = toSummaryResponse(
      [
        { difficulty: 'EASY', status: 'SOLVED', count: 3 },
        { difficulty: 'EASY', status: 'REVIEW', count: 1 },
        { difficulty: 'EASY', status: 'NOT_STARTED', count: 4 },
        { difficulty: 'MEDIUM', status: 'IN_PROGRESS', count: 2 },
        { difficulty: 'MEDIUM', status: 'REVIEW', count: 5n },
        { difficulty: 'HARD', status: 'NOT_STARTED', count: 1 },
      ],
      none,
    );
    expect(summary).toMatchObject({
      totalProblems: 16,
      solved: 9,
      review: 6,
      inProgress: 2,
      notStarted: 5,
      byDifficulty: {
        EASY: { total: 8, solved: 4 },
        MEDIUM: { total: 7, solved: 5 },
        HARD: { total: 1, solved: 0 },
      },
    });
  });

  it('rounds the success rate and converts the BIGINT time', () => {
    const summary = toSummaryResponse([], {
      total: 3,
      solved: 2,
      failed: 1,
      time_spent_seconds: 51_600n,
    });
    expect(summary.successRate).toBe(67);
    expect(summary.attempts).toEqual({ total: 3, solved: 2, failed: 1 });
    expect(summary.timeSpentSeconds).toBe(51_600);
  });

  it('rounds half up: 1 of 8 is 13 percent, 0 of 5 is 0 percent', () => {
    expect(toSummaryResponse([], { ...none, total: 8, solved: 1, failed: 7 }).successRate).toBe(13);
    expect(toSummaryResponse([], { ...none, total: 5, solved: 0, failed: 5 }).successRate).toBe(0);
  });
});
