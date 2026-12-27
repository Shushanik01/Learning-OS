/**
 * Short text for a duration in the activity log: `< 1 min`, `45 min`, `1 h`, `1 h 25 min`.
 * Whole minutes only (rounded down), because the log is a headline, not a stopwatch.
 */
export function formatDurationText(seconds: number): string {
  const totalMinutes = Math.floor(Math.max(0, seconds) / 60);
  if (totalMinutes < 1) return '< 1 min';

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} h`;
  return `${hours} h ${minutes} min`;
}
