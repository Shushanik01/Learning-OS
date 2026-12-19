import { z } from 'zod';

// Building blocks for request schemas, so every module validates the same way.
// Remember: a body or query schema must still be a z.strictObject (the global
// ZodValidationPipe refuses anything else).

/** Ids in paths and bodies. Postgres gen_random_uuid() produces v4 UUIDs. */
export const uuid = z.uuid();

/**
 * Any text that reaches PostgreSQL. Postgres text cannot hold the NUL
 * character (U+0000): it would fail inside the query and answer 500, so it is
 * refused here as a validation error (400) instead.
 */
export const pgText = () =>
  z.string().refine((value) => !value.includes('\u0000'), 'Must not contain NUL characters');

/** A required name or title: trimmed, never empty. */
export const requiredText = (max: number) => pgText().trim().min(1).max(max);

/**
 * Optional free text (description, content, url). Trimmed; an empty or
 * whitespace-only value is stored as null, so "cleared" has one meaning.
 */
export const optionalText = (max: number) =>
  pgText()
    .trim()
    .max(max)
    .transform((value) => (value === '' ? null : value))
    .nullable();

/** Same rule as the database CHECK constraints on colour columns. */
export const hexColor = z
  .string()
  .regex(/^#[0-9A-Fa-f]{6}$/, 'Must be a HEX colour such as #1A2B3C')
  .nullable();

/**
 * A set of ids to link (directions, topics, tags): de-duplicated, at most 50.
 * Lower-cased first: Postgres treats "ABC…" and "abc…" as the same uuid, so
 * they must count as duplicates here too, or "2 ids sent, 1 found" looks like
 * an unknown id.
 */
export const idList = z
  .array(z.uuid().transform((id) => id.toLowerCase()))
  .max(50)
  .transform((ids) => [...new Set(ids)]);

/** Page number and size for list endpoints. Query values arrive as strings. */
export const pageQuery = {
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
};

/** PATCH bodies: refuse `{}`, a request that would change nothing is a client bug. */
export const atLeastOneKey = (value: object) => Object.keys(value).length > 0;
export const AT_LEAST_ONE_KEY_MESSAGE = 'Send at least one field to change';
