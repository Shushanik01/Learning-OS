import { z } from 'zod';
import {
  AT_LEAST_ONE_KEY_MESSAGE,
  atLeastOneKey,
  optionalText,
  pageQuery,
  uuid,
} from '../common/zod-helpers.js';
import { LearningSessionType } from '../generated/prisma/enums.js';

export const TITLE_MAX = 200;
export const NOTES_MAX = 5000;
export const MAX_MANUAL_MINUTES = 1440;

/**
 * Instants outside 2000-2100 are refused here. PostgreSQL accepts far wider dates, but a year
 * like 0000 or 275760 is never a real study session and could fail later (or overflow a
 * duration calculation) as a 500; a 400 from the schema is the honest answer.
 */
export const MIN_INSTANT = new Date('2000-01-01T00:00:00Z');
export const MAX_INSTANT = new Date('2100-01-01T00:00:00Z');

/**
 * A point in time: ISO-8601 with an offset or `Z` (a bare local time would be ambiguous).
 * Arrives as text and leaves as a Date, so the service never parses strings.
 */
export const instant = z.iso
  .datetime({ offset: true })
  .transform((value) => new Date(value))
  .refine((date) => !Number.isNaN(date.getTime()), 'Not a valid date and time')
  .refine((date) => date >= MIN_INSTANT && date < MAX_INSTANT, 'Must be between the years 2000 and 2099');

const durationMinutes = z.number().int().min(1).max(MAX_MANUAL_MINUTES);

const sessionTextFields = {
  topicId: uuid.nullable().optional(),
  title: optionalText(TITLE_MAX).optional(),
  notes: optionalText(NOTES_MAX).optional(),
};

export const StartSessionSchema = z.strictObject({
  directionId: uuid,
  ...sessionTextFields,
});

/** The body may be left out completely: "stop now". */
export const StopSessionSchema = z.strictObject({ endedAt: instant.optional() }).default({});

export const CreateManualSessionSchema = z.strictObject({
  directionId: uuid,
  ...sessionTextFields,
  startedAt: instant,
  durationMinutes,
});

export const UpdateSessionSchema = z
  .strictObject({
    directionId: uuid.optional(),
    ...sessionTextFields,
    startedAt: instant.optional(),
    durationMinutes: durationMinutes.optional(),
  })
  .refine(atLeastOneKey, { message: AT_LEAST_ONE_KEY_MESSAGE });

export const SessionListQuerySchema = z
  .strictObject({
    from: instant.optional(),
    to: instant.optional(),
    directionId: uuid.optional(),
    topicId: uuid.optional(),
    type: z.enum(LearningSessionType).optional(),
    ...pageQuery,
  })
  .refine((query) => query.from === undefined || query.to === undefined || query.from < query.to, {
    message: '"from" must be before "to"',
    path: ['to'],
  });

export type StartSessionDto = z.infer<typeof StartSessionSchema>;
export type StopSessionDto = z.infer<typeof StopSessionSchema>;
export type CreateManualSessionDto = z.infer<typeof CreateManualSessionSchema>;
export type UpdateSessionDto = z.infer<typeof UpdateSessionSchema>;
export type SessionListQuery = z.infer<typeof SessionListQuerySchema>;
