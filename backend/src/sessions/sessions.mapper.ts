import type { Prisma } from '../generated/prisma/client.js';
import type { DirectionRef, TopicRef } from '../library/link-refs.js';

// Responses are built field by field (contract: docs/architecture/sessions-api.md, section 4).

/** What every session query selects: the session, its direction and topic refs, and its pauses. */
export const SESSION_INCLUDE = {
  direction: { select: { id: true, name: true, slug: true, color: true } },
  topic: { select: { id: true, name: true, directionId: true } },
  // The id is the tie-break so the order never flips between requests.
  pauses: { select: { pausedAt: true, resumedAt: true }, orderBy: [{ pausedAt: 'asc' }, { id: 'asc' }] },
} satisfies Prisma.LearningSessionInclude;

export type SessionRow = Prisma.LearningSessionGetPayload<{ include: typeof SESSION_INCLUDE }>;

export type SessionState = 'RUNNING' | 'PAUSED' | 'COMPLETED';

export interface SessionResponse {
  id: string;
  type: 'TIMER' | 'MANUAL';
  state: SessionState;
  direction: DirectionRef;
  topic: TopicRef | null;
  title: string | null;
  notes: string | null;
  startedAt: string;
  endedAt: string | null;
  durationSeconds: number | null;
  pauses: { pausedAt: string; resumedAt: string | null }[];
  createdAt: string;
  updatedAt: string;
}

/**
 * The state is derived, never stored, so it cannot disagree with the timestamps:
 * ended -> COMPLETED; otherwise an open pause -> PAUSED; otherwise RUNNING.
 */
export function deriveState(
  endedAt: Date | null,
  pauses: readonly { resumedAt: Date | null }[],
): SessionState {
  if (endedAt !== null) return 'COMPLETED';
  return pauses.some((pause) => pause.resumedAt === null) ? 'PAUSED' : 'RUNNING';
}

export function toSessionResponse(row: SessionRow): SessionResponse {
  return {
    id: row.id,
    type: row.sessionType,
    state: deriveState(row.endedAt, row.pauses),
    direction: {
      id: row.direction.id,
      name: row.direction.name,
      slug: row.direction.slug,
      color: row.direction.color,
    },
    topic:
      row.topic === null
        ? null
        : { id: row.topic.id, name: row.topic.name, directionId: row.topic.directionId },
    title: row.title,
    notes: row.notes,
    startedAt: row.startedAt.toISOString(),
    endedAt: row.endedAt === null ? null : row.endedAt.toISOString(),
    // BIGINT arrives as a bigint; seconds stay far below 2^53, so Number() is exact.
    durationSeconds: row.durationSeconds === null ? null : Number(row.durationSeconds),
    pauses: row.pauses.map((pause) => ({
      pausedAt: pause.pausedAt.toISOString(),
      resumedAt: pause.resumedAt === null ? null : pause.resumedAt.toISOString(),
    })),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
