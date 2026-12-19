import { z } from 'zod';
import { AT_LEAST_ONE_KEY_MESSAGE, atLeastOneKey, hexColor, pgText, requiredText } from '../common/zod-helpers.js';

export const TagListQuerySchema = z.strictObject({
  search: pgText().trim().max(100).optional(),
});

export const CreateTagSchema = z.strictObject({
  name: requiredText(100),
  color: hexColor.optional(),
});

export const UpdateTagSchema = z
  .strictObject({
    name: requiredText(100).optional(),
    color: hexColor.optional(),
  })
  .refine(atLeastOneKey, AT_LEAST_ONE_KEY_MESSAGE);

export type TagListQuery = z.infer<typeof TagListQuerySchema>;
export type CreateTagDto = z.infer<typeof CreateTagSchema>;
export type UpdateTagDto = z.infer<typeof UpdateTagSchema>;
