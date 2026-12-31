import type { DsaAttemptResult, DsaDifficulty, DsaProblemStatus } from './dsaApi.ts'

export const DIFFICULTY_LABELS: Record<DsaDifficulty, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
}

export const STATUS_LABELS: Record<DsaProblemStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  SOLVED: 'Solved',
  REVIEW: 'Review',
}

export const RESULT_LABELS: Record<DsaAttemptResult, string> = {
  SOLVED: 'Solved',
  FAILED: 'Not solved',
}

/** Free text on the server; these are only suggestions for the platform field. */
export const PLATFORM_SUGGESTIONS = [
  'LeetCode',
  'NeetCode',
  'HackerRank',
  'Codeforces',
  'AtCoder',
  'GeeksforGeeks',
] as const

export function plural(count: number, singular: string, pluralForm = `${singular}s`) {
  return `${count} ${count === 1 ? singular : pluralForm}`
}
