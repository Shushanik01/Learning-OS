import { deriveState, toSessionResponse, type SessionRow } from './sessions.mapper.js';

const at = (time: string) => new Date(`2026-03-02T${time}Z`);

describe('deriveState', () => {
  it('is COMPLETED once the session has ended, whatever the pauses say', () => {
    expect(deriveState(at('11:00:00'), [])).toBe('COMPLETED');
    expect(deriveState(at('11:00:00'), [{ resumedAt: null }])).toBe('COMPLETED');
  });

  it('is PAUSED while a pause is open', () => {
    expect(deriveState(null, [{ resumedAt: at('10:05:00') }, { resumedAt: null }])).toBe('PAUSED');
  });

  it('is RUNNING when open without an open pause', () => {
    expect(deriveState(null, [])).toBe('RUNNING');
    expect(deriveState(null, [{ resumedAt: at('10:05:00') }])).toBe('RUNNING');
  });
});

describe('toSessionResponse', () => {
  const row: SessionRow = {
    id: '4f9d3c5e-2b1a-4c8d-9e7f-0a1b2c3d4e5f',
    directionId: 'd1',
    topicId: null,
    sessionType: 'TIMER',
    title: null,
    startedAt: at('10:00:00'),
    endedAt: at('11:00:00'),
    durationSeconds: 3000n,
    notes: null,
    createdAt: at('10:00:00'),
    updatedAt: at('11:00:00'),
    direction: { id: 'd1', name: 'System Design', slug: 'system-design', color: null },
    topic: null,
    pauses: [{ pausedAt: at('10:10:00'), resumedAt: at('10:20:00') }],
  };

  it('builds the contract shape field by field', () => {
    expect(toSessionResponse(row)).toEqual({
      id: row.id,
      type: 'TIMER',
      state: 'COMPLETED',
      direction: { id: 'd1', name: 'System Design', slug: 'system-design', color: null },
      topic: null,
      title: null,
      notes: null,
      startedAt: '2026-03-02T10:00:00.000Z',
      endedAt: '2026-03-02T11:00:00.000Z',
      durationSeconds: 3000,
      pauses: [{ pausedAt: '2026-03-02T10:10:00.000Z', resumedAt: '2026-03-02T10:20:00.000Z' }],
      createdAt: '2026-03-02T10:00:00.000Z',
      updatedAt: '2026-03-02T11:00:00.000Z',
    });
  });

  it('uses null (never undefined) for an open session, and turns the bigint into a number', () => {
    const open = toSessionResponse({
      ...row,
      endedAt: null,
      durationSeconds: null,
      topic: { id: 't1', name: 'Graphs', directionId: 'd1' },
      pauses: [{ pausedAt: at('10:10:00'), resumedAt: null }],
    });
    expect(open).toMatchObject({
      state: 'PAUSED',
      endedAt: null,
      durationSeconds: null,
      topic: { id: 't1', name: 'Graphs', directionId: 'd1' },
      pauses: [{ resumedAt: null }],
    });
    expect(typeof toSessionResponse(row).durationSeconds).toBe('number');
  });
});
