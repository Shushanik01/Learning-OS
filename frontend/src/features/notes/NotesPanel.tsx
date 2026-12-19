import { NotesBrowser } from './NotesBrowser.tsx'

interface NotesPanelProps {
  /** Lists the notes linked to this direction; new notes are linked to it. */
  directionId: string
}

/** The Notes tab of a direction page. */
export function NotesPanel({ directionId }: NotesPanelProps) {
  return <NotesBrowser directionId={directionId} />
}
