/**
 * In LIKE / ILIKE, `%` and `_` are wildcards and `\` escapes them. Prisma's
 * `contains` does NOT escape them, so a search for "%" would match every row and
 * "_" every row with at least one character. We put a backslash in front of the
 * three special characters so the user's text is always matched literally.
 */
export function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, '\\$&');
}

/**
 * Case-insensitive "contains" filter for Prisma (`ILIKE '%text%'`).
 * `mode: 'insensitive'` is what makes it case-insensitive on PostgreSQL.
 */
export function containsText(text: string) {
  return { contains: escapeLike(text), mode: 'insensitive' as const };
}
