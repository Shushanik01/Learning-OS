import { formatShortDay, toTimeInput } from '../sessions/time.ts'
import type { DsaProblemSummary } from './dsaApi.ts'
import { plural, RESULT_LABELS } from './labels.ts'

/** "3 attempts · last: Solved" */
export function attemptsText(problem: Pick<DsaProblemSummary, 'attemptCount' | 'lastResult'>): string {
  if (problem.attemptCount === 0) return 'No attempts yet'
  const count = plural(problem.attemptCount, 'attempt')
  return problem.lastResult ? `${count} · last: ${RESULT_LABELS[problem.lastResult]}` : count
}

/** `Tue 22 Dec 2026, 10:00` in local time. */
export function formatAttemptTime(iso: string): string {
  const date = new Date(iso)
  return `${formatShortDay(iso)} ${date.getFullYear()}, ${toTimeInput(date)}`
}
