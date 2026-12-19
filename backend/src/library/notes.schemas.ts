import { z } from 'zod';
import {
  AT_LEAST_ONE_KEY_MESSAGE,
  atLeastOneKey,
  optionalText,
  pgText,
  requiredText,
} from '../common/zod-helpers.js';
import { ContentFormat, NoteType } from '../generated/prisma/client.js';
import { linkFields, listQueryFields } from './library.schemas.js';

export const NOTE_CONTENT_MAX = 200_000;

const noteFields = {
  content: optionalText(NOTE_CONTENT_MAX).optional(),
  noteType: z.enum(NoteType).optional(),
  contentFormat: z.enum(ContentFormat).optional(),
  ...linkFields,
};

export const CreateNoteSchema = z.strictObject({
  title: requiredText(250),
  ...noteFields,
});

export const UpdateNoteSchema = z
  .strictObject({
    title: requiredText(250).optional(),
    ...noteFields,
  })
  .refine(atLeastOneKey, AT_LEAST_ONE_KEY_MESSAGE);

export const NoteListQuerySchema = z.strictObject({
  search: pgText().trim().max(200).optional(),
  noteType: z.enum(NoteType).optional(),
  ...listQueryFields,
});

export type CreateNoteDto = z.infer<typeof CreateNoteSchema>;
export type UpdateNoteDto = z.infer<typeof UpdateNoteSchema>;
export type NoteListQuery = z.infer<typeof NoteListQuerySchema>;
