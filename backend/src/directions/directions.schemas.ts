import { z } from 'zod';
import {
  AT_LEAST_ONE_KEY_MESSAGE,
  atLeastOneKey,
  hexColor,
  optionalText,
  requiredText,
  uuid,
} from '../common/zod-helpers.js';
import {
  DirectionStatus,
  TopicDifficulty,
  TopicStatus,
} from '../generated/prisma/enums.js';
import { SLUG_PATTERN } from './fixed-directions.js';

// Note: there is deliberately no `slug` key anywhere. The schemas are strict, so a
// client that sends one gets a 400, and fixed directions stay fixed.

export const IdParam = uuid;
export const DirectionIdParam = uuid;
export const SlugParam = z.string().max(60).regex(SLUG_PATTERN, 'Not a valid slug');

export const CreateDirectionSchema = z.strictObject({
  name: requiredText(150),
  description: optionalText(5000).optional(),
  color: hexColor.optional(),
  status: z.enum(DirectionStatus).optional(),
});

export const UpdateDirectionSchema = z
  .strictObject({
    name: requiredText(150).optional(),
    description: optionalText(5000).optional(),
    color: hexColor.optional(),
    status: z.enum(DirectionStatus).optional(),
  })
  .refine(atLeastOneKey, { message: AT_LEAST_ONE_KEY_MESSAGE });

export const CreateTopicSchema = z.strictObject({
  name: requiredText(200),
  description: optionalText(5000).optional(),
  difficulty: z.enum(TopicDifficulty).nullable().optional(),
  status: z.enum(TopicStatus).optional(),
  parentTopicId: uuid.nullable().optional(),
});

// No parentTopicId / sortOrder: the hierarchy only changes through /move, which
// does the locking and renumbering.
export const UpdateTopicSchema = z
  .strictObject({
    name: requiredText(200).optional(),
    description: optionalText(5000).optional(),
    difficulty: z.enum(TopicDifficulty).nullable().optional(),
    status: z.enum(TopicStatus).optional(),
  })
  .refine(atLeastOneKey, { message: AT_LEAST_ONE_KEY_MESSAGE });

export const MoveTopicSchema = z.strictObject({
  parentTopicId: uuid.nullable(),
  position: z.number().int().min(0),
});

export type CreateDirectionDto = z.infer<typeof CreateDirectionSchema>;
export type UpdateDirectionDto = z.infer<typeof UpdateDirectionSchema>;
export type CreateTopicDto = z.infer<typeof CreateTopicSchema>;
export type UpdateTopicDto = z.infer<typeof UpdateTopicSchema>;
export type MoveTopicDto = z.infer<typeof MoveTopicSchema>;
