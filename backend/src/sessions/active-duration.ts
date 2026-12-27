export interface PauseSpan {
  pausedAt: Date;
  /** null while the pause is still open. */
  resumedAt: Date | null;
}

/**
 * Active (learning) time of a finished session, in whole seconds:
 * (endedAt - startedAt) minus the pauses (SRS 4.5, 17).
 *
 * Each pause is clipped to [startedAt, endedAt], so a pause that began before the start or
 * that is still open at the end only counts for the part inside the session. An open pause
 * counts until endedAt. The sum is floored to whole seconds once, at the end, so many short
 * pauses never lose a second each.
 */
export function activeDurationSeconds(input: {
  startedAt: Date;
  endedAt: Date;
  pauses: readonly PauseSpan[];
}): number {
  const start = input.startedAt.getTime();
  const end = input.endedAt.getTime();

  let pausedMs = 0;
  for (const pause of input.pauses) {
    const from = Math.max(pause.pausedAt.getTime(), start);
    const to = Math.min(pause.resumedAt === null ? end : pause.resumedAt.getTime(), end);
    if (to > from) pausedMs += to - from;
  }

  const activeMs = Math.max(0, end - start - pausedMs);
  return Math.floor(activeMs / 1000);
}
