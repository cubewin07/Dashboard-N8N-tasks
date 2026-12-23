import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { NECKLINE_CLEAR_M, TUCK_DEPTH_M, TUCK_EDGE_SHARE, tuckNecklineUnder, tuckSkinUnderClothes } from '../tuckSkin'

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

describe('P12-T18 tuckNecklineUnder', () => {
  it('lowers a collar below the jacket, and keeps what stands in the neck opening', () => {
    // A flat jacket shoulder at 1.4 m with a hole of 6 cm radius for the neck.
    const jacket = new THREE.RingGeometry(0.06, 0.3, 24).rotateX(-Math.PI / 2).translate(0, 1.4, 0)
    const collar = new THREE.BufferGeometry()
    collar.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([0.1, 1.42, 0, 0.03, 1.42, 0, 0.1, 1.38, 0, 0.1, 1.0, 0, 0.05, 1.42, 0, 0.05, 1.44, 0], 3),
    )
    expect(tuckNecklineUnder(collar, jacket)).toBe(2)
    const p = collar.getAttribute('position')
    expect(p.getY(0)).toBeCloseTo(1.4 - NECKLINE_CLEAR_M, 5)
    expect(p.getY(1)).toBeCloseTo(1.42, 5)
    expect(p.getY(2)).toBeCloseTo(1.38, 5)
    expect(p.getY(3)).toBeCloseTo(1, 5)
    expect(p.getY(4)).toBeCloseTo(1.4 - NECKLINE_CLEAR_M, 5) // the edge right beside the jacket
    expect(p.getY(5)).toBeCloseTo(1.44, 5) // a tall neck
  })

  it('P12-T20: goes under the shoulder, not just under the jacket collar folded over it', () => {
    const shoulder = new THREE.RingGeometry(0.06, 0.3, 24).rotateX(-Math.PI / 2).translate(0, 1.4, 0).toNonIndexed()
    const folded = new THREE.RingGeometry(0.06, 0.12, 24).rotateX(-Math.PI / 2).translate(0, 1.415, 0).toNonIndexed()
    const jacket = new THREE.BufferGeometry()
    const both = [...shoulder.getAttribute('position').array, ...folded.getAttribute('position').array]
    jacket.setAttribute('position', new THREE.Float32BufferAttribute(both, 3))
    const shirt = new THREE.BufferGeometry()
    shirt.setAttribute('position', new THREE.Float32BufferAttribute([0.1, 1.41, 0], 3))
    expect(tuckNecklineUnder(shirt, jacket)).toBe(1)
    expect(shirt.getAttribute('position').getY(0)).toBeCloseTo(1.4 - NECKLINE_CLEAR_M, 5)
  })
})
