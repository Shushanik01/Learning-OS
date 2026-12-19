import { type FormEvent, useState } from 'react'
import { ApiErrorMessage } from '../../components/ApiErrorMessage.tsx'
import {
  DIRECTION_STATUSES,
  type Direction,
  type DirectionFields,
  type DirectionStatus,
  useUpdateDirectionMutation,
} from './directionsApi.ts'
import { DIRECTION_STATUS_LABELS } from './labels.ts'
import './directions.css'

const HEX_COLOR = /^#[0-9A-Fa-f]{6}$/
// <input type="color"> cannot be empty, so it needs something to show when there is no colour.
const PICKER_FALLBACK = '#808080'

interface DirectionEditFormProps {
  direction: Direction
  onDone: () => void
}

export function DirectionEditForm({ direction, onDone }: DirectionEditFormProps) {
  const [updateDirection, { isLoading, error }] = useUpdateDirectionMutation()
  // Frozen at mount: the diff below is against what the form opened with, not against
  // the live direction, so a change made elsewhere meanwhile is never reverted.
  const [initial] = useState(() => ({
    name: direction.name,
    description: direction.description ?? '',
    color: direction.color ?? '',
    status: direction.status,
  }))
  const [name, setName] = useState(initial.name)
  const [description, setDescription] = useState(initial.description)
  const [color, setColor] = useState(initial.color)
  const [status, setStatus] = useState<DirectionStatus>(initial.status)
  const [problem, setProblem] = useState<string | null>(null)

  async function submit(event: FormEvent) {
    event.preventDefault()
    const trimmedColor = color.trim()
    if (trimmedColor && !HEX_COLOR.test(trimmedColor)) {
      setProblem('Colour must be a HEX value such as #1a2b3c.')
      return
    }
    if (!direction.isFixed && !name.trim()) {
      setProblem('Name is required.')
      return
    }
    setProblem(null)

    // Only fields the user changed are sent; a fixed direction never sends a name.
    const changes: DirectionFields = {}
    if (!direction.isFixed && name.trim() !== initial.name) changes.name = name.trim()
    if (description.trim() !== initial.description) changes.description = description.trim() || null
    if (trimmedColor !== initial.color) changes.color = trimmedColor || null
    if (status !== initial.status) changes.status = status

    if (Object.keys(changes).length === 0) {
      onDone()
      return
    }
    const result = await updateDirection({ id: direction.id, ...changes })
    if (!result.error) onDone()
  }

  return (
    <form className="dir-form" aria-label="Edit direction" noValidate onSubmit={(event) => void submit(event)}>
      <label>
        Name
        <input
          type="text"
          value={name}
          maxLength={150}
          disabled={direction.isFixed}
          autoFocus={!direction.isFixed}
          aria-describedby={direction.isFixed ? 'dir-name-hint' : undefined}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      {direction.isFixed && (
        <p id="dir-name-hint" className="topic-hint">This is a fixed section, so its name cannot be changed.</p>
      )}
      <label>
        Description
        <textarea
          value={description}
          maxLength={5000}
          rows={3}
          autoFocus={direction.isFixed}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <div className="dir-form-row">
        <label>
          Colour (HEX)
          <input
            type="text"
            value={color}
            placeholder="#1a2b3c"
            maxLength={7}
            spellCheck={false}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <label>
          Colour picker
          <input
            type="color"
            value={HEX_COLOR.test(color) ? color : PICKER_FALLBACK}
            onChange={(e) => setColor(e.target.value)}
          />
        </label>
        <button type="button" onClick={() => setColor('')} disabled={color === ''}>
          Clear colour
        </button>
      </div>
      <label>
        Status
        <select value={status} onChange={(e) => setStatus(e.target.value as DirectionStatus)}>
          {DIRECTION_STATUSES.map((value) => (
            <option key={value} value={value}>{DIRECTION_STATUS_LABELS[value]}</option>
          ))}
        </select>
      </label>
      {problem && <p role="alert" className="form-error">{problem}</p>}
      {error && <ApiErrorMessage error={error} />}
      <div className="dir-form-actions">
        <button type="submit" disabled={isLoading}>{isLoading ? 'Saving…' : 'Save'}</button>
        <button type="button" onClick={onDone}>Cancel</button>
      </div>
    </form>
  )
}
