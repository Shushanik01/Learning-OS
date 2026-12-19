export const EXCERPT_LENGTH = 200;

/**
 * How many characters of a note the database sends for the excerpt. More than
 * EXCERPT_LENGTH because collapsing whitespace shrinks the text; 4 000 is far
 * more than 200 visible characters need, and still tiny next to 200 000.
 */
export const EXCERPT_SOURCE_LENGTH = 4000;

/**
 * First 200 characters of the text with every run of whitespace collapsed to one
 * space. Counts code points, so an emoji is never cut in half. `null` when there
 * is nothing to show.
 */
export function makeExcerpt(head: string | null): string | null {
  if (head === null) return null;
  const collapsed = head.replace(/\s+/g, ' ').trim();
  if (collapsed === '') return null;
  return Array.from(collapsed).slice(0, EXCERPT_LENGTH).join('');
}
