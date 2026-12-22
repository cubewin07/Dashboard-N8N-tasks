import { describe, expect, it } from 'vitest'
import { mergeLingering } from '../lingering'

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

  it('does not mutate the live list', () => {
    const live = [item('a')]
    mergeLingering(live, [{ item: item('b'), index: 0 }], new Set(['a']))
    expect(ids(live)).toEqual(['a'])
  })
})
