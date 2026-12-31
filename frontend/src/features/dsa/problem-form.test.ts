import { describe, expect, it } from 'vitest'
import {
  blankValues,
  buildChanges,
  buildCreateRequest,
  type ProblemFormValues,
  problemToValues,
  togglePattern,
  validateProblem,
} from './problem-form.ts'
import { ARRAYS, makeProblem, POINTERS, TWO_SUM, WINDOW } from './dsa-test-utils.ts'

const ORDER = [ARRAYS, POINTERS, WINDOW]

const valid = (patch: Partial<ProblemFormValues> = {}): ProblemFormValues => ({
  ...blankValues(ARRAYS),
  title: 'Two Sum',
  ...patch,
})

describe('togglePattern', () => {
  it('makes the first checked pattern primary', () => {
    const values = togglePattern(blankValues(), POINTERS, true, ORDER)
    expect(values.patternIds).toEqual([POINTERS])
    expect(values.primaryPatternId).toBe(POINTERS)
  })

  it('keeps the primary when another pattern is checked, and lists patterns in the list order', () => {
    const values = togglePattern(togglePattern(blankValues(), WINDOW, true, ORDER), ARRAYS, true, ORDER)
    expect(values.patternIds).toEqual([ARRAYS, WINDOW])
    expect(values.primaryPatternId).toBe(WINDOW)
  })

  it('hands the primary to the first remaining pattern when the primary is unchecked', () => {
    const start = { ...blankValues(), patternIds: [ARRAYS, POINTERS, WINDOW], primaryPatternId: POINTERS }
    const values = togglePattern(start, POINTERS, false, ORDER)
    expect(values.patternIds).toEqual([ARRAYS, WINDOW])
    expect(values.primaryPatternId).toBe(ARRAYS)
  })

  it('leaves no primary when the last pattern is unchecked', () => {
    const values = togglePattern(blankValues(ARRAYS), ARRAYS, false, ORDER)
    expect(values.patternIds).toEqual([])
    expect(values.primaryPatternId).toBe('')
  })

  it('does not touch the primary when another pattern is unchecked', () => {
    const start = { ...blankValues(), patternIds: [ARRAYS, POINTERS], primaryPatternId: POINTERS }
    expect(togglePattern(start, ARRAYS, false, ORDER).primaryPatternId).toBe(POINTERS)
  })
})

describe('validateProblem', () => {
  it('accepts a title with one pattern', () => {
    expect(validateProblem(valid())).toEqual({})
  })

  it('requires a title', () => {
    expect(validateProblem(valid({ title: '   ' })).title).toBe('Title is required.')
  })

  it('limits the title to 250 characters', () => {
    expect(validateProblem(valid({ title: 'a'.repeat(251) })).title).toMatch(/too long/)
    expect(validateProblem(valid({ title: 'a'.repeat(250) })).title).toBeUndefined()
  })

  it('requires at least one pattern and a primary among them', () => {
    expect(validateProblem(valid({ patternIds: [], primaryPatternId: '' })).patterns).toBe('Pick at least one pattern.')
    expect(validateProblem(valid({ patternIds: [ARRAYS], primaryPatternId: POINTERS })).patterns).toBe('Pick a primary pattern.')
  })

  it('allows at most 20 patterns', () => {
    const many = Array.from({ length: 21 }, (_, index) => `p${index}`)
    expect(validateProblem(valid({ patternIds: many, primaryPatternId: 'p0' })).patterns).toMatch(/at most 20/)
  })

  it('accepts only http(s) addresses in both URL fields', () => {
    const errors = validateProblem(valid({ problemUrl: 'javascript:alert(1)', solutionUrl: 'ftp://x.test/a' }))
    expect(errors.problemUrl).toMatch(/http/)
    expect(errors.solutionUrl).toMatch(/http/)
    expect(validateProblem(valid({ problemUrl: 'https://leetcode.com/problems/two-sum/' }))).toEqual({})
  })

  it('limits platform and description', () => {
    expect(validateProblem(valid({ platform: 'p'.repeat(51) })).platform).toMatch(/at most 50/)
    expect(validateProblem(valid({ description: 'd'.repeat(10001) })).description).toMatch(/at most 10000/)
  })
})

describe('buildCreateRequest', () => {
  it('trims and leaves empty optional fields out', () => {
    expect(buildCreateRequest(valid({ title: '  Two Sum ', platform: ' LeetCode ' }))).toEqual({
      title: 'Two Sum',
      difficulty: 'EASY',
      platform: 'LeetCode',
      patternIds: [ARRAYS],
      primaryPatternId: ARRAYS,
    })
  })
})

describe('buildChanges', () => {
  const problem = makeProblem({
    id: TWO_SUM,
    title: 'Two Sum',
    platform: 'LeetCode',
    status: 'SOLVED',
    patternIds: [ARRAYS, POINTERS],
  })
  const initial = problemToValues(problem)

  it('is empty when nothing changed', () => {
    expect(buildChanges(initial, { ...initial })).toEqual({})
  })

  it('sends only the changed fields, and null for a cleared one', () => {
    expect(buildChanges(initial, { ...initial, title: 'Two Sum II', platform: ' ' })).toEqual({
      title: 'Two Sum II',
      platform: null,
    })
  })

  it('sends patterns and primary together when either changes', () => {
    expect(buildChanges(initial, { ...initial, primaryPatternId: POINTERS })).toEqual({
      patternIds: [ARRAYS, POINTERS],
      primaryPatternId: POINTERS,
    })
    expect(buildChanges(initial, { ...initial, patternIds: [ARRAYS], primaryPatternId: ARRAYS })).toEqual({
      patternIds: [ARRAYS],
      primaryPatternId: ARRAYS,
    })
  })

  it('does not call a different order of the same patterns a change', () => {
    expect(buildChanges(initial, { ...initial, patternIds: [POINTERS, ARRAYS] })).toEqual({})
  })
})
