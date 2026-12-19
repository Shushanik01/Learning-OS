import type { LearningDirection, Topic } from '../generated/prisma/client.js';
import type {
  DirectionStatus,
  TopicDifficulty,
  TopicStatus,
} from '../generated/prisma/enums.js';
import type { DirectionProgress } from './direction-progress.js';

// Responses are built field by field, so a column added to the table later is
// never exposed by accident (the contract in docs/architecture/core-api.md).

export interface DirectionResponse {
  id: string;
  slug: string | null;
  isFixed: boolean;
  name: string;
  description: string | null;
  color: string | null;
  status: DirectionStatus;
  createdAt: string;
  updatedAt: string;
  progress: DirectionProgress;
}

export interface TopicResponse {
  id: string;
  directionId: string;
  parentTopicId: string | null;
  name: string;
  description: string | null;
  difficulty: TopicDifficulty | null;
  status: TopicStatus;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export function toDirectionResponse(
  row: LearningDirection,
  progress: DirectionProgress,
): DirectionResponse {
  return {
    id: row.id,
    slug: row.slug,
    isFixed: row.slug !== null,
    name: row.name,
    description: row.description,
    color: row.color,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    progress,
  };
}

export function toTopicResponse(row: Topic): TopicResponse {
  return {
    id: row.id,
    directionId: row.directionId,
    parentTopicId: row.parentTopicId,
    name: row.name,
    description: row.description,
    difficulty: row.difficulty,
    status: row.status,
    sortOrder: row.sortOrder,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}
