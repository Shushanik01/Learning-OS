import type { Prisma } from '../generated/prisma/client.js';
import type { PrismaService } from '../prisma/prisma.service.js';

type Db = PrismaService | Prisma.TransactionClient;

export interface DirectionProgress {
  totalTopics: number;
  leafTopics: number;
  completedLeafTopics: number;
  percent: number;
  byStatus: {
    NOT_STARTED: number;
    IN_PROGRESS: number;
    COMPLETED: number;
    PAUSED: number;
  };
}

/** One row of the aggregation query below (counts are cast to int in SQL). */
export interface ProgressRow {
  direction_id: string;
  total_topics: number;
  leaf_topics: number;
  completed_leaf_topics: number;
  not_started: number;
  in_progress: number;
  completed: number;
  paused: number;
}

/**
 * Only leaves count towards the percentage: a parent's status is set by hand
 * and is not derived from its children, so counting it would count the same
 * work twice.
 */
export function toPercent(completedLeafTopics: number, leafTopics: number): number {
  if (leafTopics === 0) return 0;
  return Math.round((100 * completedLeafTopics) / leafTopics);
}

export function toProgress(row: ProgressRow | undefined): DirectionProgress {
  // A direction without topics has no row in the GROUP BY result.
  if (row === undefined) {
    return {
      totalTopics: 0,
      leafTopics: 0,
      completedLeafTopics: 0,
      percent: 0,
      byStatus: { NOT_STARTED: 0, IN_PROGRESS: 0, COMPLETED: 0, PAUSED: 0 },
    };
  }
  return {
    totalTopics: row.total_topics,
    leafTopics: row.leaf_topics,
    completedLeafTopics: row.completed_leaf_topics,
    percent: toPercent(row.completed_leaf_topics, row.leaf_topics),
    byStatus: {
      NOT_STARTED: row.not_started,
      IN_PROGRESS: row.in_progress,
      COMPLETED: row.completed,
      PAUSED: row.paused,
    },
  };
}

/**
 * Progress of several directions in ONE query (no query per direction).
 * Computed on every read, so it can never drift from the topics; the index on
 * topics.parent_topic_id makes the "is a leaf" check cheap.
 */
export async function loadProgress(
  db: Db,
  directionIds: string[],
): Promise<Map<string, DirectionProgress>> {
  if (directionIds.length === 0) return new Map();

  const rows = await db.$queryRaw<ProgressRow[]>`
    SELECT
      t.direction_id::text AS direction_id,
      count(*)::int AS total_topics,
      count(*) FILTER (WHERE leaf.is_leaf)::int AS leaf_topics,
      count(*) FILTER (WHERE leaf.is_leaf AND t.status = 'COMPLETED')::int
        AS completed_leaf_topics,
      count(*) FILTER (WHERE t.status = 'NOT_STARTED')::int AS not_started,
      count(*) FILTER (WHERE t.status = 'IN_PROGRESS')::int AS in_progress,
      count(*) FILTER (WHERE t.status = 'COMPLETED')::int AS completed,
      count(*) FILTER (WHERE t.status = 'PAUSED')::int AS paused
    FROM topics t
    CROSS JOIN LATERAL (
      SELECT NOT EXISTS (
        SELECT 1 FROM topics child WHERE child.parent_topic_id = t.id
      ) AS is_leaf
    ) AS leaf
    WHERE t.direction_id = ANY(${directionIds}::uuid[])
    GROUP BY t.direction_id`;

  const byId = new Map(rows.map((row) => [row.direction_id, row]));
  return new Map(directionIds.map((id) => [id, toProgress(byId.get(id))]));
}
