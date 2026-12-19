import type { Prisma } from '../generated/prisma/client.js';
import { buildLinkFilters } from './list-query.js';
import type { NoteListQuery } from './notes.schemas.js';
import { containsText } from './search.js';

/** Turns the validated list query into a Prisma filter. Empty `search` means no search. */
export function buildNoteWhere(query: NoteListQuery): Prisma.NoteWhereInput {
  return {
    ...buildLinkFilters(query),
    ...(query.noteType && { noteType: query.noteType }),
    ...(query.search && {
      OR: [{ title: containsText(query.search) }, { content: containsText(query.search) }],
    }),
  };
}
