import { z } from 'zod';
import { idList, pageQuery, uuid } from '../common/zod-helpers.js';

/** The three optional link arrays of a note or resource request (max 50 ids each, de-duplicated). */
export const linkFields = {
  directionIds: idList.optional(),
  topicIds: idList.optional(),
  tagIds: idList.optional(),
};

/** Query fields that notes and resources lists have in common. */
export const listQueryFields = {
  directionId: uuid.optional(),
  topicId: uuid.optional(),
  tagId: uuid.optional(),
  sort: z.enum(['updatedAt', 'createdAt', 'title']).default('updatedAt'),
  // No default: when absent the direction depends on `sort` (see resolveOrder).
  order: z.enum(['asc', 'desc']).optional(),
  ...pageQuery,
};

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}
