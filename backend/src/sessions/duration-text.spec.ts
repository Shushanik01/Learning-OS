import { formatDurationText } from './duration-text.js';

describe('formatDurationText', () => {
  it.each([
    [0, '< 1 min'],
    [59, '< 1 min'],
    [60, '1 min'],
    [2700, '45 min'],
    [3599, '59 min'],
    [3600, '1 h'],
    [5100, '1 h 25 min'],
    [7200, '2 h'],
    [86_400, '24 h'],
    [-5, '< 1 min'],
  ])('%i seconds -> %s', (seconds, text) => {
    expect(formatDurationText(seconds)).toBe(text);
  });
});
