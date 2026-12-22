/** Printable ASCII, 0x20-0x7E. */
const PRINTABLE_ASCII = /^[ -~]$/u;

/** RFC 8187 attr-char: ALPHA, DIGIT and !#$&+-.^_`|~ (everything else is percent-encoded). */
function isAttrChar(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) || // A-Z
    (byte >= 0x61 && byte <= 0x7a) || // a-z
    (byte >= 0x30 && byte <= 0x39) || // 0-9
    '!#$&+-.^_`|~'.includes(String.fromCharCode(byte))
  );
}

/** RFC 8187 value encoding of a string: UTF-8 bytes, attr-chars literal, the rest %XX. */
function encodeRfc8187(text: string): string {
  let out = '';
  for (const byte of new TextEncoder().encode(text)) {
    out += isAttrChar(byte) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

/** The ASCII fallback for part of a name: one "_" per non-printable-ASCII code point or "%", no `"` or `\`. */
function asciiFallback(part: string): string {
  let out = '';
  for (const character of part) {
    if (character === '"' || character === '\\') continue;
    // "%" becomes "_" too: some user agents percent-decode the plain filename.
    out += character !== '%' && PRINTABLE_ASCII.test(character) ? character : '_';
  }
  return out;
}

/**
 * The Content-Disposition value stored with the object and used for
 * downloads (RFC 6266), e.g.
 *
 *   attachment; filename="notes.pdf"; filename*=UTF-8''%D5%B6%D5%B8%D5%BF%D5%A5%D6%80.pdf
 *
 * Rules (owner: BE-A):
 * - `filename` is an ASCII fallback: characters outside printable ASCII
 *   (0x20–0x7E) and "%" become "_", and `"` and `\` are removed. If nothing but "_",
 *   dots and spaces is left before the extension, use "file" + extension.
 * - `filename*` is the full name, UTF-8 percent-encoded per RFC 8187: only
 *   ALPHA, DIGIT and !#$&+-.^_`|~ stay literal; everything else (including
 *   ' ( ) * and space) is %XX.
 * - The input has already passed normalizeFileName (no control characters).
 */
export function contentDisposition(type: 'inline' | 'attachment', fileName: string): string {
  // A lone surrogate has no UTF-8 form; replace it so this function never throws.
  const name = fileName.replace(/\p{Surrogate}/gu, String.fromCodePoint(0xfffd));
  const dot = name.lastIndexOf('.');
  const base = dot === -1 ? name : name.slice(0, dot);
  const extension = dot === -1 ? '' : name.slice(dot);

  let fallbackBase = asciiFallback(base);
  const fallbackExtension = asciiFallback(extension);
  if (/^[_. ]*$/u.test(fallbackBase)) fallbackBase = 'file';

  return `${type}; filename="${fallbackBase}${fallbackExtension}"; filename*=UTF-8''${encodeRfc8187(name)}`;
}
