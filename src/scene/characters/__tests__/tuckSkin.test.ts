import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { TUCK_DEPTH_M, TUCK_EDGE_SHARE, tuckSkinUnderClothes } from '../tuckSkin'

/** An upright "arm" of radius 4 cm and a "sleeve" 1 cm outside it, over its upper half. */
const arm = (): THREE.BufferGeometry => new THREE.CylinderGeometry(0.04, 0.04, 0.4, 12, 8, true)
const sleeve = (): THREE.BufferGeometry =>
  new THREE.CylinderGeometry(0.05, 0.05, 0.2, 12, 4, true).translate(0, 0.12, 0)

describe('P12-T17 tuckSkinUnderClothes', () => {
  it('pulls in skin under the sleeve and leaves bare skin alone', () => {
    const skin = arm()
    const moved = tuckSkinUnderClothes(skin, [sleeve()])
    expect(moved).toBeGreaterThan(0)
    const p = skin.getAttribute('position')
    for (let i = 0; i < p.count; i += 1) {
      const r = Math.hypot(p.getX(i), p.getZ(i))
      const y = p.getY(i)
      if (y > 0.03 && y < 0.21) expect(r).toBeCloseTo(0.04 - TUCK_DEPTH_M, 4)
      // The ring just below the sleeve follows half way, the rest stays.
      if (Math.abs(y) < 1e-6) expect(r).toBeCloseTo(0.04 - TUCK_DEPTH_M * TUCK_EDGE_SHARE, 4)
      if (y < -0.01) expect(r).toBeCloseTo(0.04, 5)
    }
  })

  it('does nothing without clothes', () => {
    expect(tuckSkinUnderClothes(arm(), [])).toBe(0)
  })
})
