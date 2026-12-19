import { z } from 'zod';
import {
  AT_LEAST_ONE_KEY_MESSAGE,
  atLeastOneKey,
  optionalText,
  pgText,
  requiredText,
} from '../common/zod-helpers.js';
import { ResourceType } from '../generated/prisma/client.js';
import { linkFields, listQueryFields } from './library.schemas.js';
import { resourceUrl } from './resource-url.js';

const resourceFields = {
  url: resourceUrl.optional(),
  resourceType: z.enum(ResourceType).optional(),
  description: optionalText(5000).optional(),
  ...linkFields,
};

export const CreateResourceSchema = z.strictObject({
  title: requiredText(250),
  ...resourceFields,
});

export const UpdateResourceSchema = z
  .strictObject({
    title: requiredText(250).optional(),
    ...resourceFields,
  })
  .refine(atLeastOneKey, AT_LEAST_ONE_KEY_MESSAGE);

export const ResourceListQuerySchema = z.strictObject({
  search: pgText().trim().max(200).optional(),
  resourceType: z.enum(ResourceType).optional(),
  ...listQueryFields,
});

export type CreateResourceDto = z.infer<typeof CreateResourceSchema>;
export type UpdateResourceDto = z.infer<typeof UpdateResourceSchema>;
export type ResourceListQuery = z.infer<typeof ResourceListQuerySchema>;
