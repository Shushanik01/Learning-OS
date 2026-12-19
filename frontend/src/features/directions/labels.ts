import type { DirectionStatus, TopicDifficulty, TopicStatus } from './directionsApi.ts'

export const DIRECTION_STATUS_LABELS: Record<DirectionStatus, string> = {
  ACTIVE: 'Active',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
}

export const TOPIC_STATUS_LABELS: Record<TopicStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  PAUSED: 'Paused',
  COMPLETED: 'Completed',
}

export const DIFFICULTY_LABELS: Record<TopicDifficulty, string> = {
  BEGINNER: 'Beginner',
  INTERMEDIATE: 'Intermediate',
  ADVANCED: 'Advanced',
}
