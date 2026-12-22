import { describe, expect, it } from 'vitest'
import { LabelSpace, textExtent, type LabelBox } from '../labelDeclutter'

const at = (x: number, y = 0): LabelBox => ({ x, y, halfWidth: 1, height: 0.5 })

describe('name labels keep apart (P13-T06)', () => {
  it('leaves out a label that would cover one already placed', () => {
    const space = new LabelSpace()
    expect(space.claim(at(0), true)).toBe(true)
    expect(space.claim(at(1.5), true)).toBe(false)
    expect(space.claim(at(2.1), true)).toBe(true)
    expect(space.claim(at(1, 0.6), true)).toBe(true)
  })

  it('the selected person always has their space', () => {
    const space = new LabelSpace()
    space.reserve(at(0))
    expect(space.claim(at(0.2), true)).toBe(false)
  })

  it('a hidden label needs a little more room to return', () => {
    const space = new LabelSpace()
    space.reserve(at(0))
    expect(space.claim(at(2.2), false)).toBe(false)
    expect(space.claim(at(2.2), true)).toBe(true)
  })

  it('keeps off other people\'s icons but not off its own', () => {
    const space = new LabelSpace()
    space.reserve(at(0), 'mai')
    expect(space.claim(at(0.2), true, 'an')).toBe(false)
    expect(space.claim(at(0.2), true, 'mai')).toBe(true)
  })

  it('starts every frame empty', () => {
    const space = new LabelSpace()
    space.reserve(at(0))
    space.clear()
    expect(space.claim(at(0), false)).toBe(true)
  })

  it('measures the longest line', () => {
    expect(textExtent('Mai\nLên đơn')).toEqual({ chars: 7, lines: 2 })
  })
})
