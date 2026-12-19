import { containsText, escapeLike } from './search.js';

describe('escapeLike', () => {
  it('leaves ordinary text alone', () => {
    expect(escapeLike('Binary trees 101')).toBe('Binary trees 101');
  });

  it('escapes the LIKE wildcards and the escape character itself', () => {
    expect(escapeLike('100%')).toBe('100\\%');
    expect(escapeLike('snake_case')).toBe('snake\\_case');
    expect(escapeLike('a\\b')).toBe('a\\\\b');
    expect(escapeLike('%_\\')).toBe('\\%\\_\\\\');
  });
});

describe('containsText', () => {
  it('is a case-insensitive contains filter on the escaped text', () => {
    expect(containsText('50%')).toEqual({ contains: '50\\%', mode: 'insensitive' });
  });
});
