/** An item that just left the live queue, with the index it had there. */
export interface Lingering<T> {
  item: T
  index: number
}

/**
 * P12-T04: live items in order, with items that just left put back where they were, so a
 * card the boss resolved fades out in place instead of jumping to the bottom of the list.
 */
export function mergeLingering<T extends { id: string }>(
  live: readonly T[],
  lingering: readonly Lingering<T>[],
  liveIds: ReadonlySet<string>,
): T[] {
  const out = [...live]
  const back = lingering.filter((l) => !liveIds.has(l.item.id)).sort((a, b) => a.index - b.index)
  for (const { item, index } of back) out.splice(Math.min(index, out.length), 0, item)
  return out
}
