import { validateResourceUrl } from '../resources/resource-url.ts'
import type {
  CreateDsaProblemRequest,
  DsaDifficulty,
  DsaProblem,
  DsaProblemFields,
  DsaProblemStatus,
} from './dsaApi.ts'

// The problem form's rules, kept out of the component so they can be tested without rendering.
// They mirror section 5 of docs/architecture/dsa-api.md; the server checks everything again.

export const TITLE_MAX = 250
export const DESCRIPTION_MAX = 10000
export const PLATFORM_MAX = 50
export const MAX_PATTERNS = 20

export interface ProblemFormValues {
  title: string
  difficulty: DsaDifficulty
  status: DsaProblemStatus
  platform: string
  problemUrl: string
  solutionUrl: string
  description: string
  /** Always in the order of the pattern list, so "the first remaining pattern" is what the user sees. */
  patternIds: string[]
  /** One of `patternIds`, or '' while none is checked. */
  primaryPatternId: string
}

export type ProblemFormField = 'title' | 'platform' | 'problemUrl' | 'solutionUrl' | 'description' | 'patterns'
export type ProblemFormErrors = Partial<Record<ProblemFormField, string>>

/** A new problem; when the list is filtered by a pattern, that pattern is already picked (and primary). */
export function blankValues(initialPatternId?: string): ProblemFormValues {
  return {
    title: '',
    difficulty: 'EASY',
    status: 'NOT_STARTED',
    platform: '',
    problemUrl: '',
    solutionUrl: '',
    description: '',
    patternIds: initialPatternId ? [initialPatternId] : [],
    primaryPatternId: initialPatternId ?? '',
  }
}

export function problemToValues(problem: DsaProblem): ProblemFormValues {
  const primary = problem.patterns.find((pattern) => pattern.isPrimary)
  return {
    title: problem.title,
    difficulty: problem.difficulty,
    status: problem.status,
    platform: problem.platform ?? '',
    problemUrl: problem.problemUrl ?? '',
    solutionUrl: problem.solutionUrl ?? '',
    description: problem.description ?? '',
    patternIds: problem.patterns.map((pattern) => pattern.id),
    primaryPatternId: primary?.id ?? '',
  }
}

/**
 * Checks or unchecks one pattern. The primary pattern always stays one of the checked ones:
 * the first pattern that gets checked becomes primary, and unchecking the primary hands it to the
 * first pattern that is still checked.
 */
export function togglePattern(
  values: ProblemFormValues,
  patternId: string,
  checked: boolean,
  orderedIds: readonly string[],
): ProblemFormValues {
  const chosen = new Set(values.patternIds)
  if (checked) chosen.add(patternId)
  else chosen.delete(patternId)
  const patternIds = orderedIds.filter((id) => chosen.has(id))

  let primaryPatternId = values.primaryPatternId
  if (!patternIds.includes(primaryPatternId)) primaryPatternId = patternIds[0] ?? ''
  return { ...values, patternIds, primaryPatternId }
}

export function validateProblem(values: ProblemFormValues): ProblemFormErrors {
  const errors: ProblemFormErrors = {}
  const title = values.title.trim()
  if (!title) errors.title = 'Title is required.'
  else if (title.length > TITLE_MAX) errors.title = `The title is too long (at most ${TITLE_MAX} characters).`

  if (values.platform.trim().length > PLATFORM_MAX) {
    errors.platform = `The platform is too long (at most ${PLATFORM_MAX} characters).`
  }
  const problemUrl = validateResourceUrl(values.problemUrl)
  if (problemUrl) errors.problemUrl = problemUrl
  const solutionUrl = validateResourceUrl(values.solutionUrl)
  if (solutionUrl) errors.solutionUrl = solutionUrl
  if (values.description.trim().length > DESCRIPTION_MAX) {
    errors.description = `The description is too long (at most ${DESCRIPTION_MAX} characters).`
  }

  if (values.patternIds.length === 0) errors.patterns = 'Pick at least one pattern.'
  else if (values.patternIds.length > MAX_PATTERNS) errors.patterns = `Pick at most ${MAX_PATTERNS} patterns.`
  else if (!values.patternIds.includes(values.primaryPatternId)) errors.patterns = 'Pick a primary pattern.'
  return errors
}

const orNull = (text: string) => text.trim() || null

/** The body of "create": empty optional fields are left out; the status stays the server's default. */
export function buildCreateRequest(values: ProblemFormValues): CreateDsaProblemRequest {
  const request: CreateDsaProblemRequest = {
    title: values.title.trim(),
    difficulty: values.difficulty,
    patternIds: values.patternIds,
    primaryPatternId: values.primaryPatternId,
  }
  if (values.description.trim()) request.description = values.description.trim()
  if (values.platform.trim()) request.platform = values.platform.trim()
  if (values.problemUrl.trim()) request.problemUrl = values.problemUrl.trim()
  if (values.solutionUrl.trim()) request.solutionUrl = values.solutionUrl.trim()
  return request
}

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((id) => b.includes(id))

/**
 * Only the fields the user changed, compared with the values the form was OPENED with (not with the
 * live problem: the status select on the page can change it while the form is open, and a stale
 * copy would silently undo that). Patterns and primary travel together, as the API wants.
 */
export function buildChanges(initial: ProblemFormValues, values: ProblemFormValues): DsaProblemFields {
  const changes: DsaProblemFields = {}
  if (values.title.trim() !== initial.title) changes.title = values.title.trim()
  if (values.difficulty !== initial.difficulty) changes.difficulty = values.difficulty
  if (values.status !== initial.status) changes.status = values.status
  if (values.description.trim() !== initial.description) changes.description = orNull(values.description)
  if (values.platform.trim() !== initial.platform) changes.platform = orNull(values.platform)
  if (values.problemUrl.trim() !== initial.problemUrl) changes.problemUrl = orNull(values.problemUrl)
  if (values.solutionUrl.trim() !== initial.solutionUrl) changes.solutionUrl = orNull(values.solutionUrl)
  if (
    !sameSet(values.patternIds, initial.patternIds) ||
    values.primaryPatternId !== initial.primaryPatternId
  ) {
    changes.patternIds = values.patternIds
    changes.primaryPatternId = values.primaryPatternId
  }
  return changes
}
