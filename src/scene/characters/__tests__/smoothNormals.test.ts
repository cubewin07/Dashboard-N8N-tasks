import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { bakeMorphGeometry } from '../assemble'
import { ensureSmoothNormals, smoothCornerValues, smoothCreaseNormals, smoothVertexShade, spreadOverSurface } from '../smoothNormals'

/** Two quads hinged on the x axis, split per face like the Blender exports. */
function hinge(angleDeg: number): THREE.BufferGeometry {
  const a = (angleDeg * Math.PI) / 180
  const far = [0, Math.cos(a), Math.sin(a)]
  // Face 1 in the XY plane (normal +Z), face 2 rotated about X by `angleDeg`.
  const positions = [
    0, 0, 0, 1, 0, 0, 1, -1, 0,
    0, 0, 0, 1, -1, 0, 0, -1, 0,
    0, 0, 0, 1, far[1]!, far[2]!, 1, 0, 0,
    0, 0, 0, 0, far[1]!, far[2]!, 1, far[1]!, far[2]!,
  ]
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  g.computeVertexNormals() // non-indexed: flat, one normal per face
  return g
}

function normalAt(g: THREE.BufferGeometry, i: number): THREE.Vector3 {
  return new THREE.Vector3().fromBufferAttribute(g.getAttribute('normal'), i)
}

describe('smoothCreaseNormals', () => {
  it('blends faces that meet at a soft angle', () => {
    const g = hinge(30) // 30° fold, under the 50° crease
    const before = normalAt(g, 0).clone()
    smoothCreaseNormals(g, 50)
    const after = normalAt(g, 0)
    // The shared corner now leans halfway between the two faces.
    expect(after.angleTo(before)).toBeGreaterThan(0.2)
    expect(after.angleTo(normalAt(g, 6))).toBeLessThan(1e-5)
    expect(after.length()).toBeCloseTo(1, 5)
  })

  it('keeps a hard edge where faces meet at a sharp angle', () => {
    const g = hinge(90)
    const before = [0, 6].map((i) => normalAt(g, i).clone())
    smoothCreaseNormals(g, 50)
    expect(normalAt(g, 0).angleTo(before[0]!)).toBeLessThan(1e-5)
    expect(normalAt(g, 6).angleTo(before[1]!)).toBeLessThan(1e-5)
  })

  it('leaves corners away from the fold flat', () => {
    const g = hinge(30)
    smoothCreaseNormals(g, 50)
    // Vertex 2 (1,-1,0) only touches face 1's plane: still perpendicular to it.
    expect(Math.abs(normalAt(g, 2).z)).toBeCloseTo(1, 5)
  })

  it('does nothing without positions or normals', () => {
    const g = new THREE.BufferGeometry()
    expect(() => smoothCreaseNormals(g)).not.toThrow()
  })
})

describe('P12-T13 smoothCornerValues / smoothVertexShade', () => {
  it('blends values across a soft edge and keeps them apart across a hard one', () => {
    // Corners 0..5 belong to face 1, 6..11 to face 2; the hinge shares x = 0..1 at y = 0.
    const values = [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1]
    const soft = smoothCornerValues(hinge(20), values, 50)
    // Corner 0 sits on the hinge: it sees both faces, so it lands between 0 and 1.
    expect(soft[0]).toBeGreaterThan(0.2)
    expect(soft[0]).toBeLessThan(0.8)
    // Corner 4 (1,-1,0) is only on face 1 and keeps its value.
    expect(soft[4]).toBe(0)
    const hard = smoothCornerValues(hinge(80), values, 50)
    expect(hard[0]).toBe(0)
    expect(hard[6]).toBe(1)
  })

  it('smooths only the shade channel of a tint mask', () => {
    const g = hinge(20)
    const n = g.getAttribute('position').count
    const rgba = new Float32Array(n * 4)
    for (let i = 0; i < n; i += 1) {
      rgba.set([i < 6 ? 1 : 0, i < 6 ? 0 : 1, 0, i < 6 ? 0.7 : 1], i * 4)
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(rgba, 4))
    smoothVertexShade(g, 50)
    const c = g.getAttribute('color')
    expect(c.getW(0)).toBeGreaterThan(0.7)
    expect(c.getW(0)).toBeLessThan(1)
    // The tint mask is untouched.
    expect(c.getX(0)).toBe(1)
    expect(c.getY(6)).toBe(1)
  })
})

describe('P12-T21 body shapes keep smooth normals', () => {
  it('shares one normal across a soft edge after the shape is baked, even where the shape bends it past the crease', () => {
    // Two flat quads side by side (split vertices); the shape pushes their shared edge far out.
    const quad = (x0: number, x1: number) => [x0, 0, 0, x1, 0, 0, x1, 1, 0, x0, 0, 0, x1, 1, 0, x0, 1, 0]
    const pos = [...quad(-1, 0), ...quad(0, 1)]
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    g.computeVertexNormals()
    const push = pos.map((_, k) => (k % 3 === 2 && pos[k - 2] === 0 ? 2 : 0))
    g.morphAttributes.position = [new THREE.Float32BufferAttribute(push, 3)]
    // Flat per-face deltas, as exported.
    g.morphAttributes.normal = [
      new THREE.Float32BufferAttribute(pos.map((_, k) => (k % 3 === 0 ? (k < 18 ? -0.9 : 0.9) : k % 3 === 2 ? -0.55 : 0)), 3),
    ]
    g.morphTargetsRelative = true
    ensureSmoothNormals(g)
    const baked = bakeMorphGeometry(g, { Chest: 1 }, { Chest: 0 })
    const p = baked.getAttribute('position')
    const n = baked.getAttribute('normal')
    for (let i = 0; i < p.count; i += 1) {
      expect(Math.hypot(n.getX(i), n.getY(i), n.getZ(i))).toBeCloseTo(1, 5)
      if (p.getX(i) === 0) expect(Math.abs(n.getX(i))).toBeLessThan(0.6) // 0.89 if flat
      else expect(Math.abs(n.getX(i))).toBeGreaterThan(0.8)
    }
  })
})

describe('P12-T25 spreadOverSurface', () => {
  /** Points 1 cm apart in a row; the last one lies on the first but faces the other way. */
  const row = (): THREE.BufferGeometry => {
    const g = new THREE.BufferGeometry()
    const x = [0, 0.01, 0.02, 0.03, 0.04, 0.05, 0]
    g.setAttribute('position', new THREE.Float32BufferAttribute(x.flatMap((v) => [v, 0, 0]), 3))
    g.setAttribute('normal', new THREE.Float32BufferAttribute(x.flatMap((_, i) => [0, i === 6 ? -1 : 1, 0]), 3))
    return g
  }

  it('turns a step into a fade', () => {
    const out = spreadOverSurface(row(), Float32Array.from([1, 1, 1, 0, 0, 0, 0]), 0.03)
    for (let i = 1; i < 6; i += 1) expect(out[i]!).toBeLessThanOrEqual(out[i - 1]!)
    expect(out[2]!).toBeLessThan(0.8)
    expect(out[3]!).toBeGreaterThan(0.2)
  })

  it('does not mix the two sides of a shell', () => {
    expect(spreadOverSurface(row(), Float32Array.from([1, 1, 1, 1, 1, 1, 0]), 0.03)[6]).toBe(0)
  })
})
