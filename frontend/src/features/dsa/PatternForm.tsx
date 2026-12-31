import { type FormEvent, useId, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import type { DsaPattern } from './dsaApi.ts'
import '../library/lib.css'
import './dsa.css'

export const PATTERN_NAME_MAX = 200
export const PATTERN_DESCRIPTION_MAX = 5000

export interface PatternFormValues {
  name: string
  description: string
}

interface Problem {
  field: 'name' | 'description'
  text: string
}

interface PatternFormProps {
  /** Accessible name of the form, e.g. "Add pattern" or "Edit Two Pointers". */
  label: string
  submitLabel: string
  /** Pass the pattern to edit; leave out to add one. */
  pattern?: DsaPattern
  /** Resolves with the API error to show in the form, or undefined on success. */
  onSubmit: (values: PatternFormValues) => Promise<unknown>
  onCancel: () => void
}

/** Name and description: the only two things a pattern has of its own (it is a topic). */
export function PatternForm({ label, submitLabel, pattern, onSubmit, onCancel }: PatternFormProps) {
  const [name, setName] = useState(pattern?.name ?? '')
  const [description, setDescription] = useState(pattern?.description ?? '')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [serverError, setServerError] = useState<unknown>(null)
  const [saving, setSaving] = useState(false)
  const errorId = useId()

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmed = { name: name.trim(), description: description.trim() }
    const found: Problem | null =
      !trimmed.name ? { field: 'name', text: 'Name is required.' }
      : trimmed.name.length > PATTERN_NAME_MAX
        ? { field: 'name', text: `The name is too long (at most ${PATTERN_NAME_MAX} characters).` }
      : trimmed.description.length > PATTERN_DESCRIPTION_MAX
        ? { field: 'description', text: `The description is too long (at most ${PATTERN_DESCRIPTION_MAX} characters).` }
      : null
    setProblem(found)
    if (found) return
    setSaving(true)
    setServerError(null)
    const failure = await onSubmit(trimmed)
    setSaving(false)
    setServerError(failure ?? null)
  }

  return (
    <form className="lib-form dsa-form" aria-label={label} noValidate onSubmit={(event) => void submit(event)}>
      <label>
        Name
        <input
          type="text"
          value={name}
          autoFocus
          aria-invalid={problem?.field === 'name' ? true : undefined}
          aria-describedby={problem?.field === 'name' ? errorId : undefined}
          onChange={(event) => setName(event.target.value)}
        />
      </label>
      <label>
        Description (optional)
        <textarea
          rows={3}
          value={description}
          aria-invalid={problem?.field === 'description' ? true : undefined}
          aria-describedby={problem?.field === 'description' ? errorId : undefined}
          onChange={(event) => setDescription(event.target.value)}
        />
      </label>
      {problem && (
        <p id={errorId} role="alert" className="form-error">
          {problem.text}
        </p>
      )}
      {serverError !== null && <ApiErrorMessage error={serverError} />}
      <div className="lib-actions">
        <button type="submit" disabled={saving}>
          {saving ? 'Saving…' : submitLabel}
        </button>
        <button type="button" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
