import type { Prisma } from '../generated/prisma/client.js';
import { buildLinkFilters } from './list-query.js';
import type { ResourceListQuery } from './resources.schemas.js';
import { containsText } from './search.js';

/** Turns the validated list query into a Prisma filter. Empty `search` means no search. */
export function buildResourceWhere(query: ResourceListQuery): Prisma.ResourceWhereInput {
  return {
    ...buildLinkFilters(query),
    ...(query.resourceType && { resourceType: query.resourceType }),
    ...(query.search && {
      OR: [
        { title: containsText(query.search) },
        { description: containsText(query.search) },
        { url: containsText(query.search) },
      ],
    }),
  };
}
