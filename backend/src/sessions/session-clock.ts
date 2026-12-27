/**
 * Every "now" of the sessions module comes from here, never from `new Date()` in the
 * service. Production uses the real clock; database tests replace it, so they can say
 * "ten minutes later" without waiting.
 */
export interface SessionClock {
  now(): Date;
}

export const SESSION_CLOCK = Symbol('SESSION_CLOCK');

export const systemClock: SessionClock = { now: () => new Date() };
