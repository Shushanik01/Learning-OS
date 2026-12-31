import { NOTE_FIELDS, type NotesText } from './attempt-form.ts'
import '../library/lib.css'

interface AttemptNotesFieldsProps {
  values: NotesText
  onChange: (next: NotesText) => void
}

/** Approach, mistakes and solution notes: shared by the log form and the edit form. */
export function AttemptNotesFields({ values, onChange }: AttemptNotesFieldsProps) {
  return (
    <>
      {NOTE_FIELDS.map(({ key, label }) => (
        <label key={key}>
          {label} (optional)
          <textarea rows={3} value={values[key]} onChange={(event) => onChange({ ...values, [key]: event.target.value })} />
        </label>
      ))}
    </>
  )
}
