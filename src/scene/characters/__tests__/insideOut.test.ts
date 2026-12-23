import { describe, expect, it } from 'vitest'
import { insideOutShells } from '../../../../scripts/lib/assets.mjs'

const POINTS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [0, 0, 1]]
const OUTWARD = [[0, 2, 1], [0, 1, 3], [0, 3, 2], [1, 2, 3]]
const flip = (tris: number[][]) => tris.map(([a, b, c]) => [a, c, b])

describe('P12-T24 inside-out surfaces', () => {
  it('accepts a closed shell that faces outwards', () => {
    expect(insideOutShells(POINTS, OUTWARD)).toEqual([])
  })
  it('reports a closed shell that faces inwards', () => {
    expect(insideOutShells(POINTS, flip(OUTWARD))).toEqual([4])
  })
  it('judges every shell on its own', () => {
    const far = POINTS.map((p) => p.map((v) => v + 5))
    const second = flip(OUTWARD).map((t) => t.map((i) => i! + 4))
    expect(insideOutShells([...POINTS, ...far], [...OUTWARD, ...second])).toEqual([4])
  })
  it('skips a surface with an open edge', () => {
    expect(insideOutShells(POINTS, flip(OUTWARD).slice(1))).toEqual([])
  })
})
