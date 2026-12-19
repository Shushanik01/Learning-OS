/** Same limit as the server. */
export const MAX_URL_LENGTH = 2048

/**
 * The address to put in an `<a href>`, or null when it is not safe to link.
 * Only http and https pass: `javascript:` and `data:` links would run script when clicked.
 */
export function safeHref(value: string | null | undefined): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) return null
    return url.href
  } catch {
    // Relative paths and plain text do not parse as absolute URLs.
    return null
  }
}

/** The form's check, run before sending (the server checks again). An empty URL is allowed. */
export function validateResourceUrl(input: string): string | null {
  const value = input.trim()
  if (!value) return null
  if (value.length > MAX_URL_LENGTH) return `The URL is too long (at most ${MAX_URL_LENGTH} characters).`
  if (safeHref(value) === null) return 'Enter a full web address that starts with http:// or https://.'
  return null
}
