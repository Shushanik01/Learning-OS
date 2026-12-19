import { toPercent, toProgress, type ProgressRow } from './direction-progress.js';

const row: ProgressRow = {
  direction_id: 'd',
  total_topics: 6,
  leaf_topics: 4,
  completed_leaf_topics: 1,
  not_started: 3,
  in_progress: 1,
  completed: 2,
  paused: 0,
};

describe('toPercent', () => {
  it('is 0 when there are no leaf topics', () => {
    expect(toPercent(0, 0)).toBe(0);
  });

  it('rounds to a whole number', () => {
    expect(toPercent(1, 3)).toBe(33);
    expect(toPercent(2, 3)).toBe(67);
    expect(toPercent(1, 8)).toBe(13); // 12.5 rounds up
    expect(toPercent(3, 3)).toBe(100);
  });
});

describe('toProgress', () => {
  it('maps the SQL row to the API shape', () => {
    expect(toProgress(row)).toEqual({
      totalTopics: 6,
      leafTopics: 4,
      completedLeafTopics: 1,
      percent: 25,
      byStatus: { NOT_STARTED: 3, IN_PROGRESS: 1, COMPLETED: 2, PAUSED: 0 },
    });
  });

  it('is all zeros for a direction without topics', () => {
    expect(toProgress(undefined)).toEqual({
      totalTopics: 0,
      leafTopics: 0,
      completedLeafTopics: 0,
      percent: 0,
      byStatus: { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
    });
  });
});
