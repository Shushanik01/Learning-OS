import type { Topic, TopicDifficulty, TopicFields, TopicStatus } from './directionsApi.ts'

export interface TopicFormValues {
  name: string
  description: string
  /** '' means "no difficulty". */
  difficulty: TopicDifficulty | ''
  status: TopicStatus
}

/** What the form shows when it opens: the topic's values, or blanks for a new topic. */
export function topicToFormValues(topic?: Topic): TopicFormValues {
  return {
    name: topic?.name ?? '',
    description: topic?.description ?? '',
    difficulty: topic?.difficulty ?? '',
    status: topic?.status ?? 'NOT_STARTED',
  }
}

/**
 * The fields the user changed in the form, compared with the values the form was
 * OPENED with. Comparing with the live server topic would be wrong: the status
 * select in the row can change the topic while the form is open, and the form's
 * stale copy would then silently revert it. Untouched fields are never sent.
 */
export function topicChanges(initial: TopicFormValues, values: TopicFormValues): TopicFields {
  const changes: TopicFields = {}
  if (values.name !== initial.name) changes.name = values.name
  if (values.description !== initial.description) changes.description = values.description || null
  if (values.difficulty !== initial.difficulty) changes.difficulty = values.difficulty || null
  if (values.status !== initial.status) changes.status = values.status
  return changes
}
