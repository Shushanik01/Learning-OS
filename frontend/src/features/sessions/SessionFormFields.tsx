import { NOTES_MAX, type ManualTimeValues, TITLE_MAX } from './session-form.ts'
import '../library/lib.css'
import './sessions.css'

interface TextFieldsProps {
  title: string
  notes: string
  onChange: (next: { title: string; notes: string }) => void
}

/** Title and notes: shared by the log form and the edit form. */
export function SessionTextFields({ title, notes, onChange }: TextFieldsProps) {
  return (
    <>
      <label className="lib-field">
        Title (optional)
        <input
          type="text"
          maxLength={TITLE_MAX}
          value={title}
          onChange={(event) => onChange({ title: event.target.value, notes })}
        />
      </label>
      <label className="lib-field">
        Notes (optional)
        <textarea
          rows={3}
          maxLength={NOTES_MAX}
          value={notes}
          onChange={(event) => onChange({ title, notes: event.target.value })}
        />
      </label>
    </>
  )
}

interface TimeFieldsProps {
  values: ManualTimeValues
  onChange: (next: ManualTimeValues) => void
  /** Today, so the date picker does not offer days that can only fail the "ends in the past" rule. */
  maxDate: string
}

/** Date, start time and duration (hours + minutes) of a session logged by hand. */
export function ManualTimeFields({ values, onChange, maxDate }: TimeFieldsProps) {
  const set = (patch: Partial<ManualTimeValues>) => onChange({ ...values, ...patch })

  return (
    <>
      <div className="sess-field-row">
        <label className="lib-field">
          Date
          <input type="date" required max={maxDate} value={values.date} onChange={(event) => set({ date: event.target.value })} />
        </label>
        <label className="lib-field">
          Start time
          <input
            type="time"
            required
            value={values.startTime}
            onChange={(event) => set({ startTime: event.target.value })}
          />
        </label>
      </div>
      <fieldset className="lib-fieldset sess-duration-fieldset">
        <legend>Duration</legend>
        <div className="sess-field-row">
          <label className="lib-field">
            Hours
            <input
              type="number"
              min={0}
              max={24}
              step={1}
              inputMode="numeric"
              required
              value={values.hours}
              onChange={(event) => set({ hours: event.target.value })}
            />
          </label>
          <label className="lib-field">
            Minutes
            <input
              type="number"
              min={0}
              max={59}
              step={1}
              inputMode="numeric"
              required
              value={values.minutes}
              onChange={(event) => set({ minutes: event.target.value })}
            />
          </label>
        </div>
      </fieldset>
    </>
  )
}
