export interface Sibling {
  id: string;
  sortOrder: number;
}

/**
 * Where the moved topic lands in its new sibling list.
 *
 * `siblings` must already be ordered (sortOrder, name, id) and must NOT contain
 * the moved topic. `position` is clamped, so "put it last" can be sent as a
 * huge number and a negative value (which the schema refuses anyway) means first.
 */
export function insertAt(
  siblings: readonly Sibling[],
  movedId: string,
  position: number,
): { ids: string[]; index: number } {
  const index = Math.min(Math.max(position, 0), siblings.length);
  const ids = siblings.map((sibling) => sibling.id);
  ids.splice(index, 0, movedId);
  return { ids, index };
}

/**
 * Only the rows whose sortOrder is not already their index. Reordering leaves
 * the others (and their updated_at) alone.
 */
export function renumberChanges(
  orderedIds: readonly string[],
  current: ReadonlyMap<string, number>,
): { id: string; sortOrder: number }[] {
  const changes: { id: string; sortOrder: number }[] = [];
  orderedIds.forEach((id, sortOrder) => {
    if (current.get(id) !== sortOrder) changes.push({ id, sortOrder });
  });
  return changes;
}
