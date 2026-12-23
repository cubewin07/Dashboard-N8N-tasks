import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { tessellatePN, tessellatedPart } from '../tessellate'

/** An octahedron of radius `r` with true sphere normals at its corners, split per face. */
function octahedron(splitNormals = false, r = 1): THREE.BufferGeometry {
  const v = [
    [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1],
  ] as const
  const faces = [
    [0, 2, 4], [2, 1, 4], [1, 3, 4], [3, 0, 4],
    [2, 0, 5], [1, 2, 5], [3, 1, 5], [0, 3, 5],
  ]
  const pos: number[] = []
  for (const f of faces) for (const i of f) pos.push(...v[i]!)
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos.map((x) => x * r), 3))
  if (splitNormals) {
    g.computeVertexNormals()
  } else {
    g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.slice(), 3))
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((pos.length / 3) * 2).fill(0.25), 2))
  return g
}

function radii(g: THREE.BufferGeometry, r = 1): number[] {
  const p = g.getAttribute('position')
  const out: number[] = []
  for (let i = 0; i < p.count; i += 1) out.push(Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) / r)
  return out
}

/** Head-sized: 1 cm radius, so the bulge stays under the absolute cap. */
const R = 0.01

describe('P12-T13 tessellatePN', () => {
  it('splits every triangle in four and bulges edge midpoints towards the smooth surface', () => {
    const t = tessellatePN(octahedron(false, R))
    expect(t.getIndex()!.count / 3).toBe(32)
    // A straight midpoint of an octahedron edge is at 0.707 r; the curved one is
    // further out, as far as the cap (0.12 × edge) lets it go.
    for (const m of radii(t, R).slice(24)) {
      expect(m).toBeGreaterThan(Math.SQRT1_2 + 0.12 * Math.SQRT2 - 1e-4)
      expect(m).toBeLessThanOrEqual(1.0001)
    }
    // Normals stay unit length; other attributes are carried over.
    const n = t.getAttribute('normal')
    expect(Math.hypot(n.getX(30), n.getY(30), n.getZ(30))).toBeCloseTo(1, 5)
    expect(t.getAttribute('uv').getX(30)).toBeCloseTo(0.25, 6)
  })

  it('keeps hard edges straight, so both sides meet and no crack opens', () => {
    const t = tessellatePN(octahedron(true))
    for (const m of radii(t).slice(24)) expect(m).toBeCloseTo(Math.SQRT1_2, 5)
  })

  it('leaves morphing geometry alone and caches per source', () => {
    const g = octahedron()
    g.morphAttributes.position = [g.getAttribute('position').clone() as THREE.BufferAttribute]
    expect(tessellatePN(g).getAttribute('position').count).toBe(24)
    const src = octahedron()
    expect(tessellatedPart(src)).toBe(tessellatedPart(src))
  })

  it('P12-T16: blends bone weights, copies kept ranges and splits flat where asked', () => {
    const g = octahedron(false, R)
    const bones = new Uint16Array(24 * 4)
    const weights = new Float32Array(24 * 4)
    for (let i = 0; i < 24; i += 1) {
      // Corners alternate between bone 3 alone and an even split of 3 and 5.
      bones.set([3, 5, 0, 0], i * 4)
      weights.set(i % 3 === 0 ? [1, 0, 0, 0] : [0.5, 0.5, 0, 0], i * 4)
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, 4))
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
    // Keep the first triangle; no bulge in the lower half.
    const t = tessellatePN(g, { keep: [[0, 3]], flatAt: (_x, _y, z) => z < 0 })
    expect(t.getIndex()!.count / 3).toBe(1 + 7 * 4)
    expect(Array.from(t.getIndex()!.array.slice(0, 3))).toEqual([0, 1, 2])
    const si = t.getAttribute('skinIndex')
    const sw = t.getAttribute('skinWeight')
    // First new point: between corners 3 (bone 3) and 4 (half and half).
    expect([si.getX(24), si.getY(24)]).toEqual([3, 5])
    expect(sw.getX(24)).toBeCloseTo(0.75, 6)
    expect(sw.getY(24)).toBeCloseTo(0.25, 6)
    const p = t.getAttribute('position')
    for (let i = 24; i < p.count; i += 1) {
      const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i)) / R
      if (p.getZ(i) < -1e-6) expect(r).toBeCloseTo(Math.SQRT1_2, 4)
    }
  })
})

describe('P12-T13 bulge cap', () => {
  it('never moves a midpoint further than the cap allows', async () => {
    const { PN_MAX_BULGE_M, PN_MAX_BULGE_RATIO } = await import('../tessellate')
    // A big octahedron (radius 1 m): the uncapped bulge would be ~0.3 m.
    const t = tessellatePN(octahedron())
    const p = t.getAttribute('position')
    for (let i = 24; i < p.count; i += 1) {
      const r = Math.hypot(p.getX(i), p.getY(i), p.getZ(i))
      expect(r - Math.SQRT1_2).toBeLessThanOrEqual(Math.min(PN_MAX_BULGE_M, PN_MAX_BULGE_RATIO * Math.SQRT2) + 1e-6)
    }
  })

  it('P12-T19: rounds hair further than cloth, up to its own cap', async () => {
    const { HAIR_MAX_BULGE_M, PN_MAX_BULGE_M } = await import('../tessellate')
    const r = 0.1
    const far = (g: THREE.BufferGeometry): number => Math.max(...radii(g).slice(24)) - r * Math.SQRT1_2
    const cloth = far(tessellatePN(octahedron(false, r)))
    const hair = far(tessellatedPart(octahedron(false, r)))
    expect(cloth).toBeCloseTo(PN_MAX_BULGE_M, 5)
    expect(hair).toBeCloseTo(HAIR_MAX_BULGE_M, 5)
  })
})
