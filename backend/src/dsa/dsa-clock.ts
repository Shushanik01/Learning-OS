/**
 * Every "now" of the DSA module comes from here, never from `new Date()` in a service.
 * Production uses the real clock; database tests replace it, so they can say "an hour
 * later" without waiting. Same idea as SESSION_CLOCK in the sessions module.
 */
export interface DsaClock {
  now(): Date;
}

export const DSA_CLOCK = Symbol('DSA_CLOCK');

export const systemDsaClock: DsaClock = { now: () => new Date() };
