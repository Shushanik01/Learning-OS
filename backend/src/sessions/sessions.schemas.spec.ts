import {
  CreateManualSessionSchema,
  SessionListQuerySchema,
  StartSessionSchema,
  StopSessionSchema,
  UpdateSessionSchema,
} from './sessions.schemas.js';

const ID = '4f9d3c5e-2b1a-4c8d-9e7f-0a1b2c3d4e5f';
const OTHER = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

describe('instants are bounded to the years 2000-2099', () => {
  it.each(['0000-01-01T00:00:00Z', '1999-12-31T23:59:59Z', '2100-01-01T00:00:00Z', '9999-12-31T23:59:59Z'])(
    'refuses %s everywhere an instant is accepted',
    (value) => {
      expect(StopSessionSchema.safeParse({ endedAt: value }).success).toBe(false);
      expect(
        CreateManualSessionSchema.safeParse({ directionId: ID, startedAt: value, durationMinutes: 30 }).success,
      ).toBe(false);
      expect(UpdateSessionSchema.safeParse({ startedAt: value }).success).toBe(false);
      expect(SessionListQuerySchema.safeParse({ from: value }).success).toBe(false);
      expect(SessionListQuerySchema.safeParse({ to: value }).success).toBe(false);
    },
  );

  it('accepts the first and the last moment of the range', () => {
    expect(StopSessionSchema.safeParse({ endedAt: '2000-01-01T00:00:00Z' }).success).toBe(true);
    expect(StopSessionSchema.safeParse({ endedAt: '2099-12-31T23:59:59Z' }).success).toBe(true);
  });

  it('checks the instant, not the text: an offset can move it out of range', () => {
    expect(StopSessionSchema.safeParse({ endedAt: '2000-01-01T00:00:00+02:00' }).success).toBe(false);
  });
});

describe('StartSessionSchema', () => {
  it('needs a direction; topic, title and notes are optional', () => {
    expect(StartSessionSchema.safeParse({}).success).toBe(false);
    expect(StartSessionSchema.safeParse({ directionId: ID }).success).toBe(true);
    expect(StartSessionSchema.safeParse({ directionId: ID, topicId: null }).success).toBe(true);
  });

  it('trims text and turns an empty title or notes into null', () => {
    const parsed = StartSessionSchema.parse({ directionId: ID, title: '  Graphs  ', notes: '   ' });
    expect(parsed.title).toBe('Graphs');
    expect(parsed.notes).toBeNull();
  });

  it('refuses a title over 200 characters and unknown keys', () => {
    expect(StartSessionSchema.safeParse({ directionId: ID, title: 'x'.repeat(201) }).success).toBe(false);
    expect(StartSessionSchema.safeParse({ directionId: ID, startedAt: '2026-01-01T10:00:00Z' }).success).toBe(false);
  });
});

describe('StopSessionSchema', () => {
  it('accepts no body at all (stop now) and an empty object', () => {
    expect(StopSessionSchema.parse(undefined)).toEqual({});
    expect(StopSessionSchema.parse({})).toEqual({});
  });

  it('turns endedAt into a Date and refuses a time without an offset', () => {
    const parsed = StopSessionSchema.parse({ endedAt: '2026-03-02T19:30:00+02:00' });
    expect(parsed.endedAt).toEqual(new Date('2026-03-02T17:30:00Z'));
    expect(StopSessionSchema.safeParse({ endedAt: '2026-03-02T19:30:00' }).success).toBe(false);
    expect(StopSessionSchema.safeParse({ endedAt: 'yesterday' }).success).toBe(false);
  });
});

describe('CreateManualSessionSchema', () => {
  const valid = { directionId: ID, startedAt: '2026-03-02T10:00:00Z', durationMinutes: 45 };

  it('accepts a valid manual session', () => {
    expect(CreateManualSessionSchema.safeParse(valid).success).toBe(true);
  });

  it.each([0, 1441, 1.5, -3, '45'])('refuses durationMinutes %s', (durationMinutes) => {
    expect(CreateManualSessionSchema.safeParse({ ...valid, durationMinutes }).success).toBe(false);
  });

  it('accepts the limits 1 and 1440', () => {
    expect(CreateManualSessionSchema.safeParse({ ...valid, durationMinutes: 1 }).success).toBe(true);
    expect(CreateManualSessionSchema.safeParse({ ...valid, durationMinutes: 1440 }).success).toBe(true);
  });

  it('needs startedAt and durationMinutes', () => {
    expect(CreateManualSessionSchema.safeParse({ directionId: ID }).success).toBe(false);
  });
});

describe('UpdateSessionSchema', () => {
  it('needs at least one key', () => {
    expect(UpdateSessionSchema.safeParse({}).success).toBe(false);
    expect(UpdateSessionSchema.safeParse({ title: 'x' }).success).toBe(true);
  });

  it('allows clearing the topic, but not the direction', () => {
    expect(UpdateSessionSchema.safeParse({ topicId: null }).success).toBe(true);
    expect(UpdateSessionSchema.safeParse({ directionId: null }).success).toBe(false);
  });
});

describe('SessionListQuerySchema', () => {
  it('has the contract defaults', () => {
    expect(SessionListQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it('coerces paging numbers and validates their range', () => {
    expect(SessionListQuerySchema.parse({ page: '2', pageSize: '50' })).toMatchObject({ page: 2, pageSize: 50 });
    expect(SessionListQuerySchema.safeParse({ page: '0' }).success).toBe(false);
    expect(SessionListQuerySchema.safeParse({ pageSize: '101' }).success).toBe(false);
  });

  it('accepts the type filter values only', () => {
    expect(SessionListQuerySchema.safeParse({ type: 'MANUAL', directionId: ID, topicId: OTHER }).success).toBe(true);
    expect(SessionListQuerySchema.safeParse({ type: 'OTHER' }).success).toBe(false);
  });

  it('refuses from >= to', () => {
    const from = '2026-03-02T10:00:00Z';
    expect(SessionListQuerySchema.safeParse({ from, to: from }).success).toBe(false);
    expect(SessionListQuerySchema.safeParse({ from, to: '2026-03-01T00:00:00Z' }).success).toBe(false);
    expect(SessionListQuerySchema.safeParse({ from, to: '2026-03-03T00:00:00Z' }).success).toBe(true);
    expect(SessionListQuerySchema.safeParse({ from }).success).toBe(true);
  });
});
