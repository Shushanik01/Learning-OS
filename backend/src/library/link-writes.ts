import type { ResolvedLinks } from './links.service.js';

// Notes and resources name their link relations the same way (directions, topics,
// tags), so the nested-write fragments below work for both. Prisma fills in the
// noteId / resourceId of every link row itself.

/** Link rows for a brand new row. `undefined` sets are simply not written. */
export function linkCreates(links: ResolvedLinks) {
  return {
    ...(links.directionIds && {
      directions: { createMany: { data: links.directionIds.map((directionId) => ({ directionId })) } },
    }),
    ...(links.topicIds && {
      topics: { createMany: { data: links.topicIds.map((topicId) => ({ topicId })) } },
    }),
    ...(links.tagIds && {
      tags: { createMany: { data: links.tagIds.map((tagId) => ({ tagId })) } },
    }),
  };
}

/**
 * Makes each PRESENT set equal to the requested ids: delete the links that are no
 * longer wanted, add the missing ones (skipDuplicates keeps the ones that stay).
 * Sets that were not sent are left out, so they stay untouched.
 */
export function linkReplaces(links: ResolvedLinks) {
  return {
    ...(links.directionIds && {
      directions: {
        deleteMany: { directionId: { notIn: links.directionIds } },
        createMany: {
          data: links.directionIds.map((directionId) => ({ directionId })),
          skipDuplicates: true,
        },
      },
    }),
    ...(links.topicIds && {
      topics: {
        deleteMany: { topicId: { notIn: links.topicIds } },
        createMany: {
          data: links.topicIds.map((topicId) => ({ topicId })),
          skipDuplicates: true,
        },
      },
    }),
    ...(links.tagIds && {
      tags: {
        deleteMany: { tagId: { notIn: links.tagIds } },
        createMany: {
          data: links.tagIds.map((tagId) => ({ tagId })),
          skipDuplicates: true,
        },
      },
    }),
  };
}
