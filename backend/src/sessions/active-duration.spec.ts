import { activeDurationSeconds } from './active-duration.js';

const at = (time: string) => new Date(`2026-03-02T${time}Z`);

describe('activeDurationSeconds', () => {
  const startedAt = at('10:00:00');
  const endedAt = at('11:00:00');

  it('is the whole span when there are no pauses', () => {
    expect(activeDurationSeconds({ startedAt, endedAt, pauses: [] })).toBe(3600);
  });

  it('subtracts every pause', () => {
    const pauses = [
      { pausedAt: at('10:10:00'), resumedAt: at('10:15:00') },
      { pausedAt: at('10:30:00'), resumedAt: at('10:32:30') },
    ];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(3600 - 300 - 150);
  });

  it('counts an open pause until the end', () => {
    const pauses = [{ pausedAt: at('10:40:00'), resumedAt: null }];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(2400);
  });

  it('clips a pause that reaches beyond the end (earlier stop)', () => {
    const pauses = [{ pausedAt: at('10:50:00'), resumedAt: at('11:30:00') }];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(3000);
  });

  it('clips a pause that begins before the start', () => {
    const pauses = [{ pausedAt: at('09:50:00'), resumedAt: at('10:05:00') }];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(3300);
  });

  it('ignores pauses entirely outside the session', () => {
    const pauses = [
      { pausedAt: at('09:00:00'), resumedAt: at('09:30:00') },
      { pausedAt: at('11:10:00'), resumedAt: at('11:20:00') },
    ];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(3600);
  });

  it('is zero when the whole session was paused, and never negative', () => {
    const pauses = [{ pausedAt: at('09:00:00'), resumedAt: null }];
    expect(activeDurationSeconds({ startedAt, endedAt, pauses })).toBe(0);
    expect(activeDurationSeconds({ startedAt, endedAt: startedAt, pauses: [] })).toBe(0);
  });

  it('floors once at the end, not once per pause', () => {
    // Two pauses of 0.6 s each: 1.2 s paused. Floor of 59.999 - ... must not lose extra seconds.
    const start = new Date('2026-03-02T10:00:00.000Z');
    const end = new Date('2026-03-02T10:01:00.000Z');
    const pauses = [
      { pausedAt: new Date('2026-03-02T10:00:10.000Z'), resumedAt: new Date('2026-03-02T10:00:10.600Z') },
      { pausedAt: new Date('2026-03-02T10:00:20.000Z'), resumedAt: new Date('2026-03-02T10:00:20.600Z') },
    ];
    // 60 s - 1.2 s = 58.8 s -> 58
    expect(activeDurationSeconds({ startedAt: start, endedAt: end, pauses })).toBe(58);
  });

  it('rounds a fraction of a second down', () => {
    const start = new Date('2026-03-02T10:00:00.000Z');
    const end = new Date('2026-03-02T10:00:00.999Z');
    expect(activeDurationSeconds({ startedAt: start, endedAt: end, pauses: [] })).toBe(0);
  });
});
