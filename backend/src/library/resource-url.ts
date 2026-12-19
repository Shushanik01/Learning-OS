import { optionalText } from '../common/zod-helpers.js';

export const URL_MAX_LENGTH = 2048;

// Whitespace and control characters (tab, newline, DEL ...) anywhere in the string.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const WHITESPACE_OR_CONTROL = /[\u0000-\u001F\u007F\s]/;

// "http://" or "https://" followed by something that is not another slash.
const WEB_URL_START = /^https?:\/\/[^/]/i;

/**
 * Only plain web links are accepted: the frontend renders the url as a clickable
 * link, so `javascript:`, `data:` or `file:` must never get into the database.
 *
 * We store the user's string as it is, so the string itself must be what we validate:
 * - `new URL()` silently strips tabs and newlines, so `http://exa<TAB>mple.com` would
 *   parse as a valid url while the stored text is not one. Any whitespace or control
 *   character is therefore refused.
 * - The `://` followed by a non-slash rejects `http:example.com` (a browser would treat
 *   it as a relative link) and `https:///example.com` (which `new URL()` repairs).
 */
export function isHttpUrl(value: string): boolean {
  if (value.length > URL_MAX_LENGTH) return false;
  if (WHITESPACE_OR_CONTROL.test(value)) return false;
  if (!WEB_URL_START.test(value)) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== '';
}

/** Trimmed; empty becomes null (like every optional text); anything else must be a web URL. */
export const resourceUrl = optionalText(URL_MAX_LENGTH).refine(
  (value) => value === null || isHttpUrl(value),
  'Must be a valid http or https URL',
);
