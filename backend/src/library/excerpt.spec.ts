import { EXCERPT_LENGTH, makeExcerpt } from './excerpt.js';

describe('makeExcerpt', () => {
  it('is null when there is no content', () => {
    expect(makeExcerpt(null)).toBeNull();
    expect(makeExcerpt('  \n\t ')).toBeNull();
  });

  it('collapses every run of whitespace to one space', () => {
    expect(makeExcerpt('  one\n\ntwo \t three  ')).toBe('one two three');
  });

  it('keeps only the first 200 characters', () => {
    const excerpt = makeExcerpt('a'.repeat(5000));
    expect(excerpt).toHaveLength(EXCERPT_LENGTH);
  });

  it('counts whitespace after it was collapsed', () => {
    const excerpt = makeExcerpt(`${'word '.repeat(3)}\n\n\n\n${'x'.repeat(500)}`);
    expect(excerpt?.startsWith('word word word xxx')).toBe(true);
    expect(excerpt).toHaveLength(EXCERPT_LENGTH);
  });

  it('does not cut an emoji in half', () => {
    const excerpt = makeExcerpt('😀'.repeat(300));
    expect(Array.from(excerpt ?? '')).toHaveLength(EXCERPT_LENGTH);
    expect(excerpt).toBe('😀'.repeat(EXCERPT_LENGTH));
  });
});
