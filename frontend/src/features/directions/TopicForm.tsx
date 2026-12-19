import { type FormEvent, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import {
  TOPIC_DIFFICULTIES,
  TOPIC_STATUSES,
  type Topic,
  type TopicDifficulty,
  type TopicFields,
  type TopicStatus,
} from './directionsApi.ts'
import { DIFFICULTY_LABELS, TOPIC_STATUS_LABELS } from './labels.ts'
import { type TopicFormValues, topicChanges, topicToFormValues } from './topicFormValues.ts'
import './directions.css'

interface TopicFormProps {
  /** Accessible name of the form, e.g. "Add subtopic to Graphs". */
  label: string
  submitLabel: string
  /** Pass the topic to edit; leave out to create one. */
  topic?: Topic
  /**
   * `changes` holds only what the user edited in this form (see topicChanges).
   * Resolves with the API error to show next to the form, or undefined on success.
   */
  onSubmit: (values: TopicFormValues, changes: TopicFields) => Promise<unknown>
  onCancel: () => void
}

/** Shared by "Add topic", "Add subtopic" and "Edit": the fields are the same. */
export function TopicForm({ label, submitLabel, topic, onSubmit, onCancel }: TopicFormProps) {
  // Frozen at mount: later changes of the topic must not leak into this form's diff.
  const [initial] = useState(() => topicToFormValues(topic))
  const [name, setName] = useState(initial.name)
  const [description, setDescription] = useState(initial.description)
  const [difficulty, setDifficulty] = useState<TopicDifficulty | ''>(initial.difficulty)
  const [status, setStatus] = useState<TopicStatus>(initial.status)
  const [error, setError] = useState<unknown>(null)
  const [nameMissing, setNameMissing] = useState(false)
  const [saving, setSaving] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!name.trim()) {
      setNameMissing(true)
      return
    }
    setNameMissing(false)
    setSaving(true)
    const values = { name: name.trim(), description: description.trim(), difficulty, status }
    const failure = await onSubmit(values, topicChanges(initial, values))
    setSaving(false)
    setError(failure ?? null)
  }

  return (
    <form className="dir-form" aria-label={label} noValidate onSubmit={(event) => void submit(event)}>
      <label>
        Name
        <input
          type="text"
          value={name}
          maxLength={200}
          autoFocus
          aria-invalid={nameMissing}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {nameMissing && <p role="alert" className="form-error">Name is required.</p>}
      <label>
        Description
        <textarea value={description} maxLength={5000} rows={3} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <div className="dir-form-row">
        <label>
          Difficulty
          <select value={difficulty} onChange={(e) => setDifficulty(e.target.value as TopicDifficulty | '')}>
            <option value="">No difficulty</option>
            {TOPIC_DIFFICULTIES.map((value) => (
              <option key={value} value={value}>{DIFFICULTY_LABELS[value]}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value as TopicStatus)}>
            {TOPIC_STATUSES.map((value) => (
              <option key={value} value={value}>{TOPIC_STATUS_LABELS[value]}</option>
            ))}
          </select>
        </label>
      </div>
      {error !== null && <ApiErrorMessage error={error} />}
      <div className="dir-form-actions">
        <button type="submit" disabled={saving}>{saving ? 'Saving…' : submitLabel}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}
