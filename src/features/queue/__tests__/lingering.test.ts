import { describe, expect, it } from 'vitest'
import { dropLingering, lingerOn, mergeLingering } from '../lingering'

const ids = (xs: { id: string }[]) => xs.map((x) => x.id)
const item = (id: string) => ({ id })

describe('P12-T04 mergeLingering', () => {
  it('puts a resolved item back at the index it had', () => {
    const live = [item('a'), item('c'), item('d')]
    const out = mergeLingering(live, [{ item: item('b'), index: 1 }], new Set(['a', 'c', 'd']))
    expect(ids(out)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('restores several neighbours in their old order', () => {
    const live = [item('a'), item('d')]
    const out = mergeLingering(
      live,
      [
        { item: item('c'), index: 2 },
        { item: item('b'), index: 1 },
      ],
      new Set(['a', 'd']),
    )
    expect(ids(out)).toEqual(['a', 'b', 'c', 'd'])
  })

  it('appends when the old index is past the end, and drops items that came back live', () => {
    const live = [item('a'), item('b')]
    const out = mergeLingering(
      live,
      [
        { item: item('z'), index: 9 },
        { item: item('b'), index: 0 },
      ],
      new Set(['a', 'b']),
    )
    expect(ids(out)).toEqual(['a', 'b', 'z'])
  })

  it('several decisions in a row keep their places, also as the first ones finish fading', () => {
    const [a, b, c] = [item('a'), item('b'), item('c')]
    const show = (live: { id: string }[], map: ReturnType<typeof lingerOn>) =>
      mergeLingering(live, Object.values(map), new Set(ids(live)))
    let map = lingerOn([a, b, c], new Set(['b', 'c']))
    expect(ids(show([b, c], map))).toEqual(['a', 'b', 'c'])
    map = lingerOn(show([b, c], map), new Set(['c']))
    expect(ids(show([c], map))).toEqual(['a', 'b', 'c'])
    map = dropLingering(map, 'a')
    expect(ids(show([c], map))).toEqual(['b', 'c'])
    expect(dropLingering(map, 'a')).toBe(map)
    expect(show([c], dropLingering(map, 'b'))).toEqual([c])
  })

  it('does not mutate the live list', () => {
    const live = [item('a')]
    mergeLingering(live, [{ item: item('b'), index: 0 }], new Set(['a']))
    expect(ids(live)).toEqual(['a'])
  })
})
