import { describe, expect, it } from 'vitest'
import { DROP, dropDelay, dropDuration, FALL_SECONDS, sheetOffset, type SheetOffset } from '../pileDrop'

const out = (): SheetOffset => ({ dx: 9, dy: 9, dz: 9, yaw: 9, roll: 9 })

describe('papers falling onto a pile (P13-T03)', () => {
  it('starts in the hand and speeds up on the way down', () => {
    expect(sheetOffset(-0.01, 1, out())).toBeNull()
    expect(sheetOffset(0, 1, out())!.dy).toBeCloseTo(DROP.height)
    const y = [0, 0.1, 0.2, 0.3].map((t) => sheetOffset(t, 1, out())!.dy)
    expect(y[1]! - y[2]!).toBeGreaterThan(y[0]! - y[1]!)
    expect(y[2]! - y[3]!).toBeGreaterThan(y[1]! - y[2]!)
  })

  it('never sinks into the pile and lands exactly in its place', () => {
    for (let t = 0; t < FALL_SECONDS; t += 0.005) {
      expect(sheetOffset(t, -1, out())!.dy).toBeGreaterThanOrEqual(0)
    }
    expect(sheetOffset(FALL_SECONDS, 1, out())).toEqual({ dx: 0, dy: 0, dz: 0, yaw: 0, roll: 0 })
  })

  it('a batch lands one by one, but never takes long', () => {
    expect(dropDelay(0, 5)).toBe(0)
    expect(dropDelay(2, 5)).toBeCloseTo(2 * DROP.stagger)
    expect(dropDuration(1)).toBeCloseTo(FALL_SECONDS)
    expect(dropDuration(30)).toBeCloseTo(DROP.maxSpread + FALL_SECONDS)
  })
})
