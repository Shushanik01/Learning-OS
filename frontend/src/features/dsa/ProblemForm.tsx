import { type FormEvent, useEffect, useId, useRef, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import {
  type CreateDsaProblemRequest,
  DSA_DIFFICULTIES,
  DSA_STATUSES,
  type DsaDifficulty,
  type DsaPattern,
  type DsaProblem,
  type DsaProblemFields,
  type DsaProblemStatus,
} from './dsaApi.ts'
import { DIFFICULTY_LABELS, PLATFORM_SUGGESTIONS, STATUS_LABELS } from './labels.ts'
import {
  blankValues,
  buildChanges,
  buildCreateRequest,
  problemToValues,
  type ProblemFormErrors,
  type ProblemFormField,
  togglePattern,
  validateProblem,
} from './problem-form.ts'
import '../library/lib.css'
import './dsa.css'

interface CommonProps {
  /** Accessible name of the form. */
  label: string
  patterns: DsaPattern[]
  onCancel: () => void
}

interface CreateProps extends CommonProps {
  problem?: undefined
  /** The list's pattern filter: that pattern starts checked and primary. */
  initialPatternId?: string
  /** Resolves with the API error to show in the form, or undefined on success. */
  onCreate: (request: CreateDsaProblemRequest) => Promise<unknown>
}

interface EditProps extends CommonProps {
  problem: DsaProblem
  /** Gets only the changed fields (an empty object when nothing changed). Same result as onCreate. */
  onUpdate: (changes: DsaProblemFields) => Promise<unknown>
}

/** One form for adding and editing a problem: the fields and the checks are the same. */
export function ProblemForm(props: CreateProps | EditProps) {
  const { label, patterns, onCancel, problem } = props
  const editing = problem !== undefined
  // Frozen at mount: the diff of an edit is against what the form was opened with.
  const [initial] = useState(() =>
    props.problem ? problemToValues(props.problem) : blankValues(props.initialPatternId),
  )
  const [values, setValues] = useState(initial)
  const [errors, setErrors] = useState<ProblemFormErrors>({})
  const [serverError, setServerError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  // Counts failed submits, so focus moves to the first invalid field each time (also on a repeat).
  const [failedSubmits, setFailedSubmits] = useState(0)
  const form = useRef<HTMLFormElement>(null)
  const ids = useId()
  const orderedIds = patterns.map((pattern) => pattern.id)

  useEffect(() => {
    if (failedSubmits > 0) form.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [failedSubmits])

  function set(patch: Partial<typeof values>) {
    setValues((current) => ({ ...current, ...patch }))
    setServerError(null)
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const found = validateProblem(values)
    setErrors(found)
    if (Object.keys(found).length > 0) {
      setFailedSubmits((count) => count + 1)
      return
    }
    setSaving(true)
    setServerError(null)
    const failure = props.problem
      ? await props.onUpdate(buildChanges(initial, values))
      : await props.onCreate(buildCreateRequest(values))
    setSaving(false)
    setServerError(failure ?? null)
  }

  const errorProps = (field: ProblemFormField) => ({
    'aria-invalid': errors[field] ? (true as const) : undefined,
    'aria-describedby': errors[field] ? `${ids}-${field}-error` : undefined,
  })
  const fieldError = (field: ProblemFormField) =>
    errors[field] && (
      <p id={`${ids}-${field}-error`} role="alert" className="form-error">
        {errors[field]}
      </p>
    )

  return (
    <form ref={form} className="lib-form dsa-form" aria-label={label} noValidate onSubmit={(event) => void submit(event)}>
      <label>
        Title
        <input
          type="text"
          value={values.title}
          autoFocus
          {...errorProps('title')}
          onChange={(event) => set({ title: event.target.value })}
        />
      </label>
      {fieldError('title')}

      <div className="dsa-field-row">
        <label>
          Difficulty
          <select value={values.difficulty} onChange={(event) => set({ difficulty: event.target.value as DsaDifficulty })}>
            {DSA_DIFFICULTIES.map((value) => (
              <option key={value} value={value}>
                {DIFFICULTY_LABELS[value]}
              </option>
            ))}
          </select>
        </label>
        {/* A new problem always starts as "Not started"; the status then follows the attempts. */}
        {editing && (
          <label>
            Status
            <select value={values.status} onChange={(event) => set({ status: event.target.value as DsaProblemStatus })}>
              {DSA_STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          Platform (optional)
          <input
            type="text"
            list={`${ids}-platforms`}
            value={values.platform}
            {...errorProps('platform')}
            onChange={(event) => set({ platform: event.target.value })}
          />
        </label>
        <datalist id={`${ids}-platforms`}>
          {PLATFORM_SUGGESTIONS.map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </div>
      {fieldError('platform')}

      <fieldset className="lib-fieldset dsa-patterns-fieldset">
        <legend>Patterns</legend>
        {patterns.length === 0 ? (
          <p className="lib-note">No patterns yet. Add a pattern on the Patterns tab first.</p>
        ) : (
          <ul className="dsa-pattern-picks">
            {patterns.map((pattern, index) => {
              const checked = values.patternIds.includes(pattern.id)
              return (
                <li key={pattern.id} className="dsa-pattern-pick">
                  <label className="lib-option">
                    <input
                      type="checkbox"
                      checked={checked}
                      {...(index === 0 ? errorProps('patterns') : {})}
                      onChange={(event) => {
                        setValues((current) => togglePattern(current, pattern.id, event.target.checked, orderedIds))
                        setServerError(null)
                      }}
                    />
                    {pattern.name}
                  </label>
                  <label className="lib-option dsa-primary-pick">
                    <input
                      type="radio"
                      name={`${ids}-primary`}
                      checked={values.primaryPatternId === pattern.id}
                      disabled={!checked}
                      aria-label={`Primary: ${pattern.name}`}
                      onChange={() => set({ primaryPatternId: pattern.id })}
                    />
                    Primary
                  </label>
                </li>
              )
            })}
          </ul>
        )}
        <p className="lib-note">Pick every pattern the problem uses and mark the main one as primary.</p>
      </fieldset>
      {fieldError('patterns')}

      <label>
        Problem URL (optional)
        <input
          type="text"
          inputMode="url"
          value={values.problemUrl}
          {...errorProps('problemUrl')}
          onChange={(event) => set({ problemUrl: event.target.value })}
        />
      </label>
      {fieldError('problemUrl')}
      <label>
        Solution URL (optional)
        <input
          type="text"
          inputMode="url"
          value={values.solutionUrl}
          {...errorProps('solutionUrl')}
          onChange={(event) => set({ solutionUrl: event.target.value })}
        />
      </label>
      {fieldError('solutionUrl')}
      <label>
        Description (optional)
        <textarea
          rows={4}
          value={values.description}
          {...errorProps('description')}
          onChange={(event) => set({ description: event.target.value })}
        />
      </label>
      {fieldError('description')}

      {serverError !== null && <ApiErrorMessage error={serverError} />}
      <div className="lib-actions">
        <button type="submit" disabled={saving}>
          {saving ? 'Saving…' : editing ? 'Save' : 'Add problem'}
        </button>
        <button type="button" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
