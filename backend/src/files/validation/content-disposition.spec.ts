import { contentDisposition } from './content-disposition.js';

describe('contentDisposition', () => {
  it('formats a plain ASCII name', () => {
    expect(contentDisposition('attachment', 'notes.pdf')).toBe(
      `attachment; filename="notes.pdf"; filename*=UTF-8''notes.pdf`,
    );
    expect(contentDisposition('inline', 'notes.pdf').startsWith('inline; ')).toBe(true);
  });

  it('keeps ASCII letters, digits and the RFC 8187 attr-chars literal in filename*', () => {
    const name = "AZaz09!#$&+-.^_`|~.pdf";
    expect(contentDisposition('attachment', name)).toContain(`filename*=UTF-8''${name}`);
  });

  it('percent-encodes space and the characters RFC 8187 excludes', () => {
    const value = contentDisposition('attachment', "my notes (1) *'%.pdf");
    expect(value).toContain(`filename*=UTF-8''my%20notes%20%281%29%20%2A%27%25.pdf`);
  });

  it('encodes non-ASCII text as UTF-8 and falls back with underscores', () => {
    expect(contentDisposition('attachment', '\u0576\u0578\u057f\u0565\u0580.pdf')).toBe(
      `attachment; filename="file.pdf"; filename*=UTF-8''%D5%B6%D5%B8%D5%BF%D5%A5%D6%80.pdf`,
    );
    expect(contentDisposition('attachment', 'caf\u00e9 menu.pdf')).toBe(
      `attachment; filename="caf_ menu.pdf"; filename*=UTF-8''caf%C3%A9%20menu.pdf`,
    );
  });

  it('replaces one code point (not one UTF-16 unit) with one underscore', () => {
    expect(contentDisposition('attachment', 'a\u{1F4DA}b.pdf')).toContain('filename="a_b.pdf"');
    expect(contentDisposition('attachment', 'a\u{1F4DA}b.pdf')).toContain('a%F0%9F%93%9Ab.pdf');
  });

  it('drops quotes and backslashes from the fallback, and encodes them in filename*', () => {
    const value = contentDisposition('attachment', 'my "best" \\notes.pdf');
    expect(value).toContain('filename="my best notes.pdf"');
    expect(value).toContain(`filename*=UTF-8''my%20%22best%22%20%5Cnotes.pdf`);
  });

  it('replaces % with _ in the fallback only', () => {
    const value = contentDisposition('attachment', '100%25 sure.pdf');
    expect(value).toContain('filename="100_25 sure.pdf"');
    expect(value).toContain("filename*=UTF-8''100%2525%20sure.pdf");
    expect(contentDisposition('attachment', '%%.pdf')).toContain('filename="file.pdf"');
  });

  it('uses file.<ext> when nothing meaningful is left before the extension', () => {
    expect(contentDisposition('attachment', '\u7b14\u8bb0.docx')).toContain('filename="file.docx"');
    expect(contentDisposition('attachment', '"\\.doc')).toContain('filename="file.doc"');
    expect(contentDisposition('attachment', '. _ .pdf')).toContain('filename="file.pdf"');
    expect(contentDisposition('attachment', '___.pdf')).toContain('filename="file.pdf"');
  });

  it('keeps a base that has at least one real character', () => {
    expect(contentDisposition('attachment', '\u7b14a.pdf')).toContain('filename="_a.pdf"');
  });

  it('never puts a double quote, backslash or non-ASCII byte into the header', () => {
    const value = contentDisposition('inline', 'q"u\\ote \u00fc\u{1F4DA}\u202e.pdf');
    expect(value).toMatch(/^[\x20-\x7e]*$/);
    expect(value.match(/"/g)).toHaveLength(2);
    expect(value).not.toContain('\\');
  });

  it('does not throw on an unpaired surrogate', () => {
    expect(() => contentDisposition('attachment', 'bad\uD800.pdf')).not.toThrow();
    expect(contentDisposition('attachment', 'bad\uD800.pdf')).toMatch(/^[\x20-\x7e]*$/);
  });

  it('round-trips through decodeURIComponent', () => {
    const name = "r\u00e9sum\u00e9 \u0576\u0578\u057f\u0565\u0580 (v2) 'x' \u{1F4DA}.docx";
    const star = /filename\*=UTF-8''(.*)$/.exec(contentDisposition('attachment', name))?.[1] ?? '';
    expect(decodeURIComponent(star)).toBe(name);
  });
});
