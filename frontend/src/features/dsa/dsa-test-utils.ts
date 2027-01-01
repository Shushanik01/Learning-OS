import { fakeServer, json } from '../library/test-utils.tsx'
import type {
  DsaAttempt,
  DsaPattern,
  DsaProblem,
  DsaProblemStatus,
  DsaProblemSummary,
  DsaSummary,
} from './dsaApi.ts'

// A small in-memory copy of the DSA backend for the tests. Writes change its state, so the refetch
// that follows a write returns new data: that is what proves the cache tags refresh the right queries.

/** Ids that pass the server's uuid check (the filters in the URL only accept uuids). */
export const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

export const DSA_DIRECTION = {
  id: 'dsa-direction',
  slug: 'dsa',
  isFixed: true,
  name: 'Data Structures & Algorithms',
  description: null,
  color: null,
  status: 'ACTIVE',
  createdAt: '2026-12-31T00:00:00.000Z',
  updatedAt: '2026-12-31T00:00:00.000Z',
  progress: {
    totalTopics: 3,
    leafTopics: 3,
    completedLeafTopics: 0,
    percent: 0,
    byStatus: { NOT_STARTED: 3, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
  },
}

export const ARRAYS = uuid(1)
export const POINTERS = uuid(2)
export const WINDOW = uuid(3)

type PatternBase = Pick<DsaPattern, 'id' | 'topicId' | 'name' | 'description'>

const PATTERNS: PatternBase[] = [
  { id: ARRAYS, topicId: 'topic-arrays', name: 'Arrays & Hashing', description: 'Hash maps and sets.' },
  { id: POINTERS, topicId: 'topic-pointers', name: 'Two Pointers', description: null },
  { id: WINDOW, topicId: 'topic-window', name: 'Sliding Window', description: null },
]

export function makeAttempt(problemId: string, overrides: Partial<DsaAttempt> = {}): DsaAttempt {
  return {
    id: 'attempt-1',
    problemId,
    result: 'SOLVED',
    timeSpentSeconds: 25 * 60,
    approachNotes: null,
    mistakes: null,
    solutionNotes: null,
    attemptedAt: new Date(2026, 11, 20, 18, 30).toISOString(),
    createdAt: '2026-12-20T18:30:00.000Z',
    updatedAt: '2026-12-20T18:30:00.000Z',
    ...overrides,
  }
}

export interface ProblemSeed {
  id: string
  title: string
  difficulty?: DsaProblem['difficulty']
  status?: DsaProblemStatus
  platform?: string | null
  problemUrl?: string | null
  solutionUrl?: string | null
  description?: string | null
  /** The first id is the primary pattern. */
  patternIds?: string[]
  attempts?: DsaAttempt[]
}

export function makeProblem(seed: ProblemSeed): DsaProblem {
  const patternIds = seed.patternIds ?? [ARRAYS]
  return {
    id: seed.id,
    title: seed.title,
    difficulty: seed.difficulty ?? 'EASY',
    status: seed.status ?? 'NOT_STARTED',
    platform: seed.platform ?? null,
    problemUrl: seed.problemUrl ?? null,
    solutionUrl: seed.solutionUrl ?? null,
    description: seed.description ?? null,
    patterns: patternIds.map((id, index) => {
      const pattern = PATTERNS.find((candidate) => candidate.id === id)
      return { id, topicId: pattern?.topicId ?? 'x', name: pattern?.name ?? 'x', isPrimary: index === 0 }
    }),
    attemptCount: 0,
    lastAttemptAt: null,
    lastResult: null,
    attempts: seed.attempts ?? [],
    createdAt: '2026-12-20T10:00:00.000Z',
    updatedAt: '2026-12-20T10:00:00.000Z',
  }
}

export const TWO_SUM = uuid(101)
export const SUBSTRING = uuid(102)
export const ANAGRAM = uuid(103)

export function defaultProblems(): DsaProblem[] {
  return [
    makeProblem({
      id: TWO_SUM,
      title: 'Two Sum',
      difficulty: 'EASY',
      status: 'SOLVED',
      platform: 'LeetCode',
      problemUrl: 'https://leetcode.com/problems/two-sum/',
      description: 'Find two numbers.\nReturn their indices.',
      patternIds: [ARRAYS, POINTERS],
      attempts: [
        makeAttempt(TWO_SUM, { id: 'a-new', result: 'SOLVED', attemptedAt: new Date(2026, 11, 21, 9, 0).toISOString(), approachNotes: 'Use a hash map.' }),
        makeAttempt(TWO_SUM, { id: 'a-old', result: 'FAILED', timeSpentSeconds: null, attemptedAt: new Date(2026, 11, 20, 18, 30).toISOString() }),
      ],
    }),
    makeProblem({
      id: SUBSTRING,
      title: 'Longest Substring Without Repeating Characters',
      difficulty: 'MEDIUM',
      status: 'IN_PROGRESS',
      problemUrl: 'javascript:alert(1)',
      patternIds: [WINDOW],
      attempts: [makeAttempt(SUBSTRING, { id: 'a-3', result: 'FAILED' })],
    }),
    makeProblem({ id: ANAGRAM, title: 'Valid Anagram', difficulty: 'EASY', status: 'NOT_STARTED', patternIds: [ARRAYS] }),
  ]
}

const SOLVED: readonly DsaProblemStatus[] = ['SOLVED', 'REVIEW']
const byNewest = (a: DsaAttempt, b: DsaAttempt) => b.attemptedAt.localeCompare(a.attemptedAt)

/** A problem as the server derives it: attempts sorted, counts and last result recomputed. */
function derive(problem: DsaProblem): DsaProblem {
  const attempts = [...problem.attempts].sort(byNewest)
  return {
    ...problem,
    attempts,
    attemptCount: attempts.length,
    lastAttemptAt: attempts[0]?.attemptedAt ?? null,
    lastResult: attempts[0]?.result ?? null,
  }
}

function toSummary(problem: DsaProblem): DsaProblemSummary {
  const { description: _d, solutionUrl: _s, attempts: _a, ...summary } = problem
  return summary
}

export interface DsaBackendOptions {
  problems?: DsaProblem[]
  /** Answers the problem list with this instead of the real thing (error states). */
  problemsResponse?: () => Response
}

/** Starts the fake server. Returns the recorded calls and the live state, for assertions. */
export function startDsaBackend(options: DsaBackendOptions = {}) {
  const state = {
    patterns: PATTERNS.map((pattern) => ({ ...pattern })),
    problems: (options.problems ?? defaultProblems()).map(derive),
    created: 0,
  }
  const bodyOf = (request: Request) => request.clone().json() as Promise<Record<string, unknown>>
  const find = (id: string) => state.problems.find((problem) => problem.id === id)
  const notFound = (what: string) => json(404, { statusCode: 404, code: 'NOT_FOUND', message: `${what} not found`, requestId: 'r1' })

  const titleTaken = () =>
    json(409, { statusCode: 409, code: 'PROBLEM_TITLE_TAKEN', message: 'A problem with this title already exists.', requestId: 'r1' })

  function patternsWithCounts(): DsaPattern[] {
    return state.patterns.map((pattern, index) => {
      const linked = state.problems.filter((problem) => problem.patterns.some((ref) => ref.id === pattern.id))
      return {
        ...pattern,
        sortOrder: index,
        problemCount: linked.length,
        solvedCount: linked.filter((problem) => SOLVED.includes(problem.status)).length,
        reviewCount: linked.filter((problem) => problem.status === 'REVIEW').length,
      }
    })
  }

  function summary(): DsaSummary {
    const all = state.problems
    const attempts = all.flatMap((problem) => problem.attempts)
    const solvedAttempts = attempts.filter((attempt) => attempt.result === 'SOLVED').length
    const byDifficulty = (difficulty: DsaProblem['difficulty']) => {
      const ofDifficulty = all.filter((problem) => problem.difficulty === difficulty)
      return { total: ofDifficulty.length, solved: ofDifficulty.filter((problem) => SOLVED.includes(problem.status)).length }
    }
    return {
      totalProblems: all.length,
      solved: all.filter((problem) => SOLVED.includes(problem.status)).length,
      review: all.filter((problem) => problem.status === 'REVIEW').length,
      inProgress: all.filter((problem) => problem.status === 'IN_PROGRESS').length,
      notStarted: all.filter((problem) => problem.status === 'NOT_STARTED').length,
      byDifficulty: { EASY: byDifficulty('EASY'), MEDIUM: byDifficulty('MEDIUM'), HARD: byDifficulty('HARD') },
      attempts: { total: attempts.length, solved: solvedAttempts, failed: attempts.length - solvedAttempts },
      successRate: attempts.length === 0 ? null : Math.round((100 * solvedAttempts) / attempts.length),
      timeSpentSeconds: attempts.reduce((sum, attempt) => sum + (attempt.timeSpentSeconds ?? 0), 0),
    }
  }

  /** The status rule of the contract (section 3), as far as the tests need it. */
  function applyAttempt(problem: DsaProblem, attempt: DsaAttempt) {
    const latest = problem.attempts.map((existing) => existing.attemptedAt).sort().at(-1)
    const wasSolved = SOLVED.includes(problem.status) || problem.attempts.some((existing) => existing.result === 'SOLVED')
    problem.attempts.push(attempt)
    if (latest === undefined || attempt.attemptedAt >= latest) {
      problem.status = attempt.result === 'SOLVED' ? 'SOLVED' : wasSolved ? 'REVIEW' : 'IN_PROGRESS'
    }
  }

  const calls = fakeServer({
    'GET /api/learning-directions/by-slug/dsa': () => json(200, DSA_DIRECTION),
    'GET /api/learning-sessions/active': () => json(200, { session: null, serverTime: new Date().toISOString() }),
    'POST /api/learning-sessions/start': () => json(201, {}),

    'GET /api/dsa/summary': () => json(200, summary()),
    'GET /api/dsa/patterns': () => json(200, patternsWithCounts()),
    'POST /api/dsa/patterns': async (request) => {
      const body = await bodyOf(request)
      state.created += 1
      const pattern = {
        id: uuid(200 + state.created),
        topicId: `topic-new-${state.created}`,
        name: String(body.name),
        description: (body.description as string | undefined) ?? null,
      }
      state.patterns.push(pattern)
      return json(201, patternsWithCounts().at(-1))
    },

    'GET /api/dsa/problems': (request) => {
      if (options.problemsResponse) return options.problemsResponse()
      const query = new URL(request.url).searchParams
      const search = query.get('search')?.toLowerCase()
      const page = Number(query.get('page') ?? 1)
      const pageSize = Number(query.get('pageSize') ?? 20)
      const matching = state.problems.filter(
        (problem) =>
          (!query.get('patternId') || problem.patterns.some((ref) => ref.id === query.get('patternId'))) &&
          (!query.get('status') || problem.status === query.get('status')) &&
          (!query.get('difficulty') || problem.difficulty === query.get('difficulty')) &&
          (!search || problem.title.toLowerCase().includes(search) || problem.platform?.toLowerCase().includes(search)),
      )
      return json(200, {
        items: matching.slice((page - 1) * pageSize, page * pageSize).map(toSummary),
        total: matching.length,
        page,
        pageSize,
      })
    },
    'POST /api/dsa/problems': async (request) => {
      const body = await bodyOf(request)
      if (String(body.title).toLowerCase() === 'duplicate') return titleTaken()
      state.created += 1
      const ids = body.patternIds as string[]
      const problem = makeProblem({
        id: uuid(300 + state.created),
        title: String(body.title),
        difficulty: body.difficulty as DsaProblem['difficulty'],
        platform: (body.platform as string | undefined) ?? null,
        problemUrl: (body.problemUrl as string | undefined) ?? null,
        description: (body.description as string | undefined) ?? null,
        patternIds: [body.primaryPatternId as string, ...ids.filter((id) => id !== body.primaryPatternId)],
      })
      state.problems.unshift(derive(problem))
      return json(201, problem)
    },
    'GET /api/dsa/problems/:id': (_request, { id }) => {
      const problem = find(id)
      return problem ? json(200, problem) : notFound('Problem')
    },
    'PATCH /api/dsa/problems/:id': async (request, { id }) => {
      const problem = find(id)
      if (!problem) return notFound('Problem')
      const { patternIds, primaryPatternId, ...rest } = await bodyOf(request)
      if (String(rest.title).toLowerCase() === 'duplicate') return titleTaken()
      Object.assign(problem, rest)
      if (patternIds) {
        problem.patterns = (patternIds as string[]).map((patternId) => {
          const pattern = state.patterns.find((candidate) => candidate.id === patternId)
          return { id: patternId, topicId: pattern?.topicId ?? 'x', name: pattern?.name ?? 'x', isPrimary: patternId === primaryPatternId }
        })
      }
      return json(200, problem)
    },
    'DELETE /api/dsa/problems/:id': (_request, { id }) => {
      if (!find(id)) return notFound('Problem')
      state.problems = state.problems.filter((problem) => problem.id !== id)
      return new Response(null, { status: 204 })
    },
    'POST /api/dsa/problems/:id/attempts': async (request, { id }) => {
      const problem = find(id)
      if (!problem) return notFound('Problem')
      const body = await bodyOf(request)
      state.created += 1
      const attempt = makeAttempt(id, {
        id: `attempt-new-${state.created}`,
        result: body.result as DsaAttempt['result'],
        attemptedAt: (body.attemptedAt as string | undefined) ?? new Date().toISOString(),
        timeSpentSeconds: (body.timeSpentSeconds as number | null | undefined) ?? null,
        approachNotes: (body.approachNotes as string | null | undefined) ?? null,
        mistakes: (body.mistakes as string | null | undefined) ?? null,
        solutionNotes: (body.solutionNotes as string | null | undefined) ?? null,
      })
      applyAttempt(problem, attempt)
      Object.assign(problem, derive(problem))
      return json(201, { attempt, problem })
    },
    'PATCH /api/dsa/attempts/:id': async (request, { id }) => {
      const attempt = state.problems.flatMap((problem) => problem.attempts).find((candidate) => candidate.id === id)
      if (!attempt) return notFound('Attempt')
      Object.assign(attempt, await bodyOf(request))
      return json(200, attempt)
    },
    'DELETE /api/dsa/attempts/:id': (_request, { id }) => {
      const problem = state.problems.find((candidate) => candidate.attempts.some((attempt) => attempt.id === id))
      if (!problem) return notFound('Attempt')
      problem.attempts = problem.attempts.filter((attempt) => attempt.id !== id)
      Object.assign(problem, derive(problem)) // the status stays as it was (D6)
      return new Response(null, { status: 204 })
    },

    // A pattern is a topic: renaming, moving and deleting use the topic routes.
    'PATCH /api/topics/:id': async (request, { id }) => {
      const pattern = state.patterns.find((candidate) => candidate.topicId === id)
      if (!pattern) return notFound('Topic')
      Object.assign(pattern, await bodyOf(request))
      return json(200, pattern)
    },
    'POST /api/topics/:id/move': async (request, { id }) => {
      const from = state.patterns.findIndex((candidate) => candidate.topicId === id)
      if (from < 0) return notFound('Topic')
      const { position } = await bodyOf(request)
      const [moved] = state.patterns.splice(from, 1)
      state.patterns.splice(position as number, 0, moved)
      return json(200, moved)
    },
    'DELETE /api/topics/:id': (_request, { id }) => {
      const pattern = state.patterns.find((candidate) => candidate.topicId === id)
      if (!pattern) return notFound('Topic')
      if (state.problems.some((problem) => problem.patterns.some((ref) => ref.id === pattern.id))) {
        return json(409, {
          statusCode: 409,
          code: 'PATTERN_HAS_PROBLEMS',
          message: 'This pattern still has problems. Move them to another pattern or delete them first.',
          requestId: 'r1',
        })
      }
      state.patterns = state.patterns.filter((candidate) => candidate.id !== pattern.id)
      return new Response(null, { status: 204 })
    },
  })

  return { calls, state }
}

export type DsaBackend = ReturnType<typeof startDsaBackend>

/** The JSON body of the n-th recorded call to `key`. */
export async function bodyOfCall(calls: DsaBackend['calls'], key: string, n = 0): Promise<unknown> {
  const matching = calls.filter((call) => call.key === key)
  return matching[n]?.request.clone().json()
}

export const callsTo = (calls: DsaBackend['calls'], key: string) => calls.filter((call) => call.key === key)
