import type { Prisma } from '../generated/prisma/client.js';

// Shapes shared by notes and resources: both link to directions, topics and tags
// in exactly the same way (see docs/architecture/core-api.md, "Shared small shapes").

export interface DirectionRef {
  id: string;
  name: string;
  slug: string | null;
  color: string | null;
}
export interface TopicRef {
  id: string;
  name: string;
  directionId: string;
}
export interface TagRef {
  id: string;
  name: string;
  color: string | null;
}

/**
 * What to select so a note or a resource comes back with its refs. The link
 * tables only carry ids, so we select through them to the real rows.
 * Directions and topics are ordered by name in the database; the id is the
 * tie-break so the order never flips between requests.
 * Tags are NOT ordered here: Prisma cannot order by lower(name), see sortTagRefs.
 */
export const LINK_REFS_SELECT = {
  directions: {
    select: { direction: { select: { id: true, name: true, slug: true, color: true } } },
    orderBy: [{ direction: { name: 'asc' } }, { directionId: 'asc' }],
  },
  topics: {
    select: { topic: { select: { id: true, name: true, directionId: true } } },
    orderBy: [{ topic: { name: 'asc' } }, { topicId: 'asc' }],
  },
  tags: {
    select: { tag: { select: { id: true, name: true, color: true } } },
  },
} satisfies Prisma.NoteSelect;

interface LinkRefsRow {
  directions: { direction: DirectionRef }[];
  topics: { topic: TopicRef }[];
  tags: { tag: TagRef }[];
}

/** Case-insensitive name order, id as tie-break (two tags cannot differ only by case, but be safe). */
export function compareLowerName(a: { name: string; id: string }, b: { name: string; id: string }): number {
  const left = a.name.toLowerCase();
  const right = b.name.toLowerCase();
  if (left < right) return -1;
  if (left > right) return 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * Tags are ordered by lower(name) in code. A note has at most 50 tags, so
 * sorting a handful of rows in memory is cheaper than a raw query.
 */
export function sortTagRefs<T extends { name: string; id: string }>(tags: T[]): T[] {
  return [...tags].sort(compareLowerName);
}

/** Flattens the link rows into the contract shapes (explicit fields, null never undefined). */
export function toLinkRefs(row: LinkRefsRow): {
  directions: DirectionRef[];
  topics: TopicRef[];
  tags: TagRef[];
} {
  return {
    directions: row.directions.map(({ direction }) => ({
      id: direction.id,
      name: direction.name,
      slug: direction.slug,
      color: direction.color,
    })),
    topics: row.topics.map(({ topic }) => ({
      id: topic.id,
      name: topic.name,
      directionId: topic.directionId,
    })),
    tags: sortTagRefs(
      row.tags.map(({ tag }) => ({ id: tag.id, name: tag.name, color: tag.color })),
    ),
  };
}

/**
 * The linking rule (SRS 3.5): the direction of every linked topic is linked too.
 * So the stored direction set is `base` (the directions the client asked for, or the
 * current ones) plus the directions of the effective topics, without duplicates.
 * LinksService.resolve decides which topics are "effective".
 */
export function mergeDirectionIds(base: readonly string[], topicDirectionIds: readonly string[]): string[] {
  return [...new Set([...base, ...topicDirectionIds])];
}
