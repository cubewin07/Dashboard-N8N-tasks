/** An item that just left the live queue, with its place in the list as it was shown. */
export interface Lingering<T> {
  item: T
  index: number
}

export type LingerMap<T> = Readonly<Record<string, Lingering<T>>>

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

/**
 * The live list changed: whatever was on screen and is no longer live lingers. Places are
 * taken from the list on screen (`shown`, fading cards included), so several decisions in
 * a row keep their order.
 */
export function lingerOn<T extends { id: string }>(
  shown: readonly T[],
  liveIds: ReadonlySet<string>,
): LingerMap<T> {
  const next: Record<string, Lingering<T>> = {}
  shown.forEach((item, index) => {
    if (!liveIds.has(item.id)) next[item.id] = { item, index }
  })
  return next
}

/** One card has faded out: the ones below it move up a place. */
export function dropLingering<T>(map: LingerMap<T>, id: string): LingerMap<T> {
  const gone = map[id]
  if (!gone) return map
  const next: Record<string, Lingering<T>> = {}
  for (const [key, l] of Object.entries(map)) {
    if (key !== id) next[key] = l.index > gone.index ? { ...l, index: l.index - 1 } : l
  }
  return next
}
