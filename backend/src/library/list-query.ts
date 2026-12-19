export type SortField = 'updatedAt' | 'createdAt' | 'title';
type SortDirection = 'asc' | 'desc';
type OrderBy = { [K in SortField | 'id']?: SortDirection };

/** Dates: newest first. Title: A to Z. An explicit `order` always wins. */
export function resolveOrder(sort: SortField, order: SortDirection | undefined): SortDirection {
  if (order !== undefined) return order;
  return sort === 'title' ? 'asc' : 'desc';
}

/**
 * The id is the last sort key. Dates and titles can be equal, and without a
 * unique tie-break the database may return tied rows in a different order on
 * every request, so an item could appear on two pages or on none.
 */
export function buildOrderBy(sort: SortField, order: SortDirection | undefined): OrderBy[] {
  const direction = resolveOrder(sort, order);
  return [{ [sort]: direction }, { id: direction }];
}

export function pageWindow(page: number, pageSize: number): { skip: number; take: number } {
  return { skip: (page - 1) * pageSize, take: pageSize };
}

/**
 * "Linked to this direction / topic / tag" filters. They work for notes and
 * resources alike because both name their link relations the same way.
 */
export function buildLinkFilters(query: { directionId?: string; topicId?: string; tagId?: string }) {
  return {
    ...(query.directionId && { directions: { some: { directionId: query.directionId } } }),
    ...(query.topicId && { topics: { some: { topicId: query.topicId } } }),
    ...(query.tagId && { tags: { some: { tagId: query.tagId } } }),
  };
}
