import {
  CreateAttemptSchema,
  CreatePatternSchema,
  CreateProblemSchema,
  ProblemListQuerySchema,
  UpdateAttemptSchema,
  UpdateProblemSchema,
} from './dsa.schemas.js';

const P1 = '4f9d3c5e-2b1a-4c8d-9e7f-0a1b2c3d4e5f';
const P2 = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const validProblem = { title: 'Two Sum', difficulty: 'EASY', patternIds: [P1], primaryPatternId: P1 };

describe('CreateProblemSchema', () => {
  it('accepts the smallest valid problem and leaves the optional fields out', () => {
    const parsed = CreateProblemSchema.parse(validProblem);
    expect(parsed).toEqual(validProblem);
  });

  it('trims the title and turns empty optional text into null', () => {
    const parsed = CreateProblemSchema.parse({
      ...validProblem,
      title: '  Two Sum  ',
      description: '   ',
      platform: '',
      problemUrl: '',
      solutionUrl: '  ',
    });
    expect(parsed.title).toBe('Two Sum');
    expect(parsed.description).toBeNull();
    expect(parsed.platform).toBeNull();
    expect(parsed.problemUrl).toBeNull();
    expect(parsed.solutionUrl).toBeNull();
  });

  it.each([
    ['a missing title', { ...validProblem, title: undefined }],
    ['a blank title', { ...validProblem, title: '   ' }],
    ['a title of 251 characters', { ...validProblem, title: 'x'.repeat(251) }],
    ['a missing difficulty', { ...validProblem, difficulty: undefined }],
    ['an unknown difficulty', { ...validProblem, difficulty: 'EXTREME' }],
    ['an unknown status', { ...validProblem, status: 'DONE' }],
    ['a description of 10001 characters', { ...validProblem, description: 'x'.repeat(10_001) }],
    ['a platform of 51 characters', { ...validProblem, platform: 'x'.repeat(51) }],
    ['a javascript: problem url', { ...validProblem, problemUrl: 'javascript:alert(1)' }],
    ['a solution url without a host', { ...validProblem, solutionUrl: 'https:///x' }],
    ['no patterns', { ...validProblem, patternIds: [] }],
    ['21 patterns', { ...validProblem, patternIds: Array.from({ length: 21 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`) }],
    ['a pattern id that is not a uuid', { ...validProblem, patternIds: ['nope'] }],
    ['the same pattern twice', { ...validProblem, patternIds: [P1, P1] }],
    ['a missing primary', { ...validProblem, primaryPatternId: undefined }],
    ['a primary that is not in patternIds', { ...validProblem, primaryPatternId: P2 }],
    ['an unknown key', { ...validProblem, slug: 'two-sum' }],
  ])('refuses %s', (_name, body) => {
    expect(CreateProblemSchema.safeParse(body).success).toBe(false);
  });

  it('reports the primary problem on primaryPatternId', () => {
    const result = CreateProblemSchema.safeParse({ ...validProblem, primaryPatternId: P2 });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(['primaryPatternId']);
  });

  it('accepts 20 patterns, a status and the url fields', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const parsed = CreateProblemSchema.parse({
      ...validProblem,
      patternIds: ids,
      primaryPatternId: ids[19],
      status: 'REVIEW',
      problemUrl: 'https://leetcode.com/problems/two-sum/',
    });
    expect(parsed.patternIds).toHaveLength(20);
    expect(parsed.status).toBe('REVIEW');
  });

  it('lower-cases pattern ids and compares them that way', () => {
    const parsed = CreateProblemSchema.parse({
      ...validProblem,
      patternIds: [P1.toUpperCase()],
      primaryPatternId: P1,
    });
    expect(parsed.patternIds).toEqual([P1]);
  });
});

describe('UpdateProblemSchema', () => {
  it('needs at least one key', () => {
    expect(UpdateProblemSchema.safeParse({}).success).toBe(false);
    expect(UpdateProblemSchema.safeParse({ title: 'x' }).success).toBe(true);
  });

  it('lets text fields be cleared with null or an empty string', () => {
    const parsed = UpdateProblemSchema.parse({ description: null, platform: '', solutionUrl: ' ' });
    expect(parsed).toEqual({ description: null, platform: null, solutionUrl: null });
  });

  it('needs primaryPatternId together with patternIds', () => {
    expect(UpdateProblemSchema.safeParse({ patternIds: [P1] }).success).toBe(false);
    expect(UpdateProblemSchema.safeParse({ patternIds: [P1], primaryPatternId: P1 }).success).toBe(true);
  });

  it('refuses a primary outside patternIds, but accepts a primary alone', () => {
    expect(UpdateProblemSchema.safeParse({ patternIds: [P1], primaryPatternId: P2 }).success).toBe(false);
    expect(UpdateProblemSchema.safeParse({ primaryPatternId: P2 }).success).toBe(true);
  });

  it('refuses an empty patternIds, a duplicate and an unknown key', () => {
    expect(UpdateProblemSchema.safeParse({ patternIds: [], primaryPatternId: P1 }).success).toBe(false);
    expect(UpdateProblemSchema.safeParse({ patternIds: [P1, P1], primaryPatternId: P1 }).success).toBe(false);
    expect(UpdateProblemSchema.safeParse({ attempts: [] }).success).toBe(false);
  });

  it('sets the status by hand to any of the four values', () => {
    for (const status of ['NOT_STARTED', 'IN_PROGRESS', 'SOLVED', 'REVIEW']) {
      expect(UpdateProblemSchema.safeParse({ status }).success).toBe(true);
    }
    expect(UpdateProblemSchema.safeParse({ status: null }).success).toBe(false);
  });
});

describe('ProblemListQuerySchema', () => {
  it('defaults to page 1 and 20 per page', () => {
    expect(ProblemListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('reads query strings: numbers, enums, a trimmed search', () => {
    const parsed = ProblemListQuerySchema.parse({
      patternId: P1,
      status: 'REVIEW',
      difficulty: 'HARD',
      search: '  two  ',
      page: '2',
      pageSize: '100',
    });
    expect(parsed).toEqual({
      patternId: P1,
      status: 'REVIEW',
      difficulty: 'HARD',
      search: 'two',
      page: 2,
      pageSize: 100,
    });
  });

  it.each([
    { page: '0' },
    { pageSize: '0' },
    { pageSize: '101' },
    { patternId: 'nope' },
    { status: 'DONE' },
    { difficulty: 'easy' },
    { search: 'x'.repeat(201) },
    { sort: 'title' },
  ])('refuses %j', (query) => {
    expect(ProblemListQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('CreatePatternSchema', () => {
  it('trims the name and turns an empty description into null', () => {
    expect(CreatePatternSchema.parse({ name: '  Monotonic Stack ', description: '' })).toEqual({
      name: 'Monotonic Stack',
      description: null,
    });
  });

  it.each([
    {},
    { name: '   ' },
    { name: 'x'.repeat(201) },
    { name: 'A', description: 'x'.repeat(5001) },
    { name: 'A', sortOrder: 3 },
  ])('refuses %j', (body) => {
    expect(CreatePatternSchema.safeParse(body).success).toBe(false);
  });
});

describe('CreateAttemptSchema', () => {
  it('needs a result; everything else is optional', () => {
    expect(CreateAttemptSchema.safeParse({}).success).toBe(false);
    expect(CreateAttemptSchema.safeParse({ result: 'SOLVED' }).success).toBe(true);
    expect(CreateAttemptSchema.safeParse({ result: 'PARTIAL' }).success).toBe(false);
  });

  it('turns attemptedAt into a Date and trims notes', () => {
    const parsed = CreateAttemptSchema.parse({
      result: 'FAILED',
      attemptedAt: '2026-03-02T10:00:00+02:00',
      approachNotes: '  hash map  ',
      mistakes: '',
    });
    expect(parsed.attemptedAt).toEqual(new Date('2026-03-02T08:00:00Z'));
    expect(parsed.approachNotes).toBe('hash map');
    expect(parsed.mistakes).toBeNull();
  });

  it.each(['2026-03-02T10:00:00', 'yesterday', '1999-12-31T23:59:59Z', '2100-01-01T00:00:00Z'])(
    'refuses the attempt time %s',
    (attemptedAt) => {
      expect(CreateAttemptSchema.safeParse({ result: 'SOLVED', attemptedAt }).success).toBe(false);
    },
  );

  it('accepts time spent from 1 to 86400 seconds, or null', () => {
    for (const timeSpentSeconds of [1, 86_400, null]) {
      expect(CreateAttemptSchema.safeParse({ result: 'SOLVED', timeSpentSeconds }).success).toBe(true);
    }
    for (const timeSpentSeconds of [0, -1, 86_401, 1.5, '60']) {
      expect(CreateAttemptSchema.safeParse({ result: 'SOLVED', timeSpentSeconds }).success).toBe(false);
    }
  });

  it('refuses notes over 10000 characters and unknown keys', () => {
    expect(CreateAttemptSchema.safeParse({ result: 'SOLVED', solutionNotes: 'x'.repeat(10_001) }).success).toBe(false);
    expect(CreateAttemptSchema.safeParse({ result: 'SOLVED', problemId: P1 }).success).toBe(false);
  });
});

describe('UpdateAttemptSchema', () => {
  it('accepts only time spent and the three notes, at least one', () => {
    expect(UpdateAttemptSchema.safeParse({}).success).toBe(false);
    expect(UpdateAttemptSchema.safeParse({ timeSpentSeconds: 90 }).success).toBe(true);
    expect(UpdateAttemptSchema.safeParse({ mistakes: null }).success).toBe(true);
    expect(UpdateAttemptSchema.safeParse({ approachNotes: ' a ', solutionNotes: 'b' }).success).toBe(true);
  });

  it('refuses result and attemptedAt: they are fixed once logged', () => {
    expect(UpdateAttemptSchema.safeParse({ result: 'SOLVED' }).success).toBe(false);
    expect(UpdateAttemptSchema.safeParse({ attemptedAt: '2026-03-02T10:00:00Z' }).success).toBe(false);
    expect(UpdateAttemptSchema.safeParse({ mistakes: 'x', result: 'FAILED' }).success).toBe(false);
  });

  it('keeps the time spent rule', () => {
    expect(UpdateAttemptSchema.safeParse({ timeSpentSeconds: 0 }).success).toBe(false);
    expect(UpdateAttemptSchema.safeParse({ timeSpentSeconds: 86_401 }).success).toBe(false);
  });
});
