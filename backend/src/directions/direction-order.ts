import { FIXED_DIRECTIONS } from './fixed-directions.js';

const FIXED_RANK = new Map<string, number>(
  FIXED_DIRECTIONS.map((direction, index) => [direction.slug, index]),
);

/**
 * Fixed directions come first, in the order of the sidebar (FIXED_DIRECTIONS);
 * all other directions follow, by name. The order lives in code because it is
 * not alphabetical, so it cannot be an ORDER BY.
 */
export function compareDirections(
  a: { slug: string | null; name: string; id: string },
  b: { slug: string | null; name: string; id: string },
): number {
  const rankA = (a.slug !== null ? FIXED_RANK.get(a.slug) : undefined) ?? Infinity;
  const rankB = (b.slug !== null ? FIXED_RANK.get(b.slug) : undefined) ?? Infinity;
  if (rankA !== rankB) return rankA < rankB ? -1 : 1;
  return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
}
