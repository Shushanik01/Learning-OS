import { normalizeFileName } from './file-name.js';

const ok = (input: string) => {
  const result = normalizeFileName(input);
  if (!result.ok) throw new Error(`expected ok, got: ${result.reason}`);
  return result;
};

describe('normalizeFileName', () => {
  it('accepts pdf, doc and docx and returns the kind in lowercase', () => {
    expect(ok('notes.pdf')).toEqual({ ok: true, fileName: 'notes.pdf', kind: 'pdf' });
    expect(ok('essay.doc').kind).toBe('doc');
    expect(ok('essay.docx').kind).toBe('docx');
  });

  it('compares the extension case-insensitively and keeps the original spelling', () => {
    expect(ok('Report.PDF')).toEqual({ ok: true, fileName: 'Report.PDF', kind: 'pdf' });
    expect(ok('Report.DocX')).toEqual({ ok: true, fileName: 'Report.DocX', kind: 'docx' });
  });

  it('uses the part after the last dot', () => {
    expect(ok('report.final.v2.pdf').kind).toBe('pdf');
    expect(normalizeFileName('report.pdf.exe').ok).toBe(false);
    expect(normalizeFileName('report.docx.pdf.txt').ok).toBe(false);
  });

  it('trims surrounding whitespace', () => {
    expect(ok('  notes.pdf \t')).toEqual({ ok: true, fileName: 'notes.pdf', kind: 'pdf' });
  });

  it('normalizes to NFC', () => {
    const decomposed = 'cafe\u0301.pdf';
    expect(ok(decomposed).fileName).toBe('caf\u00e9.pdf');
  });

  it('accepts non-Latin names and emoji', () => {
    expect(ok('\u0546\u0578\u057f\u0565\u0580.pdf').fileName).toBe('\u0546\u0578\u057f\u0565\u0580.pdf');
    expect(ok('\u7b14\u8bb0 \u{1F4DA}.docx').kind).toBe('docx');
  });

  it('refuses an empty or blank name', () => {
    expect(normalizeFileName('').ok).toBe(false);
    expect(normalizeFileName('   ').ok).toBe(false);
  });

  it('counts code points: 255 are allowed, 256 are not', () => {
    const emoji = '\u{1F4DA}';
    expect(ok(`${emoji.repeat(251)}.pdf`).kind).toBe('pdf'); // 251 + 4 = 255
    expect(normalizeFileName(`${emoji.repeat(252)}.pdf`).ok).toBe(false); // 256
    expect(normalizeFileName(`${'a'.repeat(252)}.pdf`).ok).toBe(false);
    expect(ok(`${'a'.repeat(251)}.pdf`).kind).toBe('pdf');
  });

  it('refuses control characters', () => {
    for (const code of [0x00, 0x09, 0x0a, 0x0d, 0x1f, 0x7f, 0x80, 0x85, 0x9f]) {
      const result = normalizeFileName(`no${String.fromCharCode(code)}tes.pdf`);
      expect(result.ok, `U+${code.toString(16)}`).toBe(false);
    }
  });

  it('refuses bidirectional controls', () => {
    const codes = [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069];
    for (const code of codes) {
      expect(normalizeFileName(`report${String.fromCharCode(code)}fdp.pdf`).ok, `U+${code.toString(16)}`).toBe(false);
    }
    // The classic spoof: "exe.pdf" displayed as "fdp.exe".
    expect(normalizeFileName('report\u202efdp.exe.pdf').ok).toBe(false);
  });

  it('refuses line and paragraph separators inside the name', () => {
    expect(normalizeFileName('two\u2028lines.pdf').ok).toBe(false);
    expect(normalizeFileName('two\u2029paragraphs.pdf').ok).toBe(false);
    // At the edges they are whitespace and are trimmed.
    expect(ok('\u2028notes.pdf\u2029').fileName).toBe('notes.pdf');
  });

  it('says whether the problem is the name or the type', () => {
    const problem = (name: string) => {
      const result = normalizeFileName(name);
      return result.ok ? 'ok' : result.problem;
    };
    for (const name of ['notes', 'notes.', 'notes.txt', 'notes.pdfx', 'notes.exe']) {
      expect(problem(name), name).toBe('type');
    }
    const names = ['', '.pdf', 'a/b.pdf', 'a\\b.pdf', 'bad\u0001.pdf', 'bad\u202e.pdf', `${'a'.repeat(300)}.pdf`, 'bad\uD800.pdf', 'a\u2028b.pdf'];
    for (const name of names) {
      expect(problem(name), name).toBe('name');
    }
    expect(problem('notes.pdf')).toBe('ok');
  });

  it('refuses slashes and backslashes', () => {
    expect(normalizeFileName('dir/notes.pdf').ok).toBe(false);
    expect(normalizeFileName('dir\\notes.pdf').ok).toBe(false);
    expect(normalizeFileName('../notes.pdf').ok).toBe(false);
  });

  it('refuses a missing or unsupported extension', () => {
    for (const name of ['notes', 'notes.', 'notes.txt', 'notes.exe', 'notes.rtf', 'notes.pdfx', 'notes.odt', 'pdf']) {
      expect(normalizeFileName(name).ok, name).toBe(false);
    }
  });

  it('refuses a name without a base', () => {
    for (const name of ['.pdf', '..pdf', '. .pdf', ' .docx', '...doc']) {
      expect(normalizeFileName(name).ok, name).toBe(false);
    }
    // A single dot-leading name with a real base is fine.
    expect(ok('.hidden.pdf').fileName).toBe('.hidden.pdf');
  });

  it('refuses unpaired surrogates', () => {
    expect(normalizeFileName('bad\uD800.pdf').ok).toBe(false);
  });

  it('gives short reasons that do not echo the name', () => {
    const secret = 'SECRET-NAME-123';
    for (const input of [`${secret}.txt`, `${secret}/x.pdf`, `${secret}\u0001.pdf`, `${secret}${'a'.repeat(300)}.pdf`, `${secret}\\.pdf`]) {
      const result = normalizeFileName(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).not.toContain(secret);
        expect(result.reason.length).toBeLessThan(120);
        expect(result.reason).toMatch(/^[A-Z].*\.$/);
      }
    }
  });

  it('does not throw on non-string input', () => {
    expect(normalizeFileName(undefined as unknown as string).ok).toBe(false);
    expect(normalizeFileName(42 as unknown as string).ok).toBe(false);
  });
});
