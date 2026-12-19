import { NotesBrowser } from './NotesBrowser.tsx'

/** All notes, with search, filters (including direction) and sorting. */
export function NotesPage() {
  return (
    <section>
      <h2>Notes</h2>
      <NotesBrowser />
    </section>
  )
}
