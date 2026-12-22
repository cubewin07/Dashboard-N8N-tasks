import * as THREE from 'three'

import { positionGroups } from './smoothNormals'

/** Edges whose two sides disagree by more than this (metres) are hard edges: split flat. */
const CREASE_EPS_M = 1e-5

/**
 * Largest bulge, as a share of the edge length and in metres. A ring of 14
 * segments needs about 0.06 × the edge; the cap only trims the rare sharp edge
 * inside the smoothing angle, which would otherwise overshoot by up to 10 mm.
 */
export const PN_MAX_BULGE_RATIO = 0.12
export const PN_MAX_BULGE_M = 0.004

/**
 * P12-T13: one level of curved (PN-triangle) subdivision, returned as a new
 * geometry. Every triangle becomes four; each new edge point is the midpoint of
 * the cubic edge curve the corner normals describe, so a coarse shell with
 * smooth normals gets a round outline instead of a polygon:
 *
 *   m = (p1 + p2) / 2 − ((p2 − p1)·n1 · n1 + (p1 − p2)·n2 · n2) / 8
 *
 * Where the two triangles on an edge would place that point differently (a hard
 * edge, where the normals are split), both take the straight midpoint, so the
 * surface stays closed. The bulge is capped (`PN_MAX_BULGE_*`). Other attributes are averaged; normals are renormalised.
 *
 * Only for rigid parts: skinning attributes and morph targets are not
 * interpolated, so a geometry carrying them is returned unchanged (cloned).
 */
export function tessellatePN(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position')
  const nrm = geometry.getAttribute('normal')
  if (
    !pos ||
    !nrm ||
    geometry.getAttribute('skinIndex') ||
    Object.keys(geometry.morphAttributes).length > 0
  ) {
    return geometry.clone()
  }
  const index = geometry.getIndex()
  const triCount = Math.floor((index ? index.count : pos.count) / 3)
  const corner = (i: number): number => (index ? index.getX(i) : i)
  const { groupOf } = positionGroups(geometry)

  // Displacement of every triangle side's midpoint; sides that disagree with
  // their twin become hard edges.
  const disp = new Float32Array(triCount * 9)
  const firstSide = new Map<number, number>()
  const hard = new Set<number>()
  const edgeKey = (ga: number, gb: number): number =>
    ga < gb ? ga * 4194304 + gb : gb * 4194304 + ga
  for (let t = 0; t < triCount; t += 1) {
    for (let e = 0; e < 3; e += 1) {
      const a = corner(t * 3 + e)
      const b = corner(t * 3 + ((e + 1) % 3))
      const dx = pos.getX(b) - pos.getX(a)
      const dy = pos.getY(b) - pos.getY(a)
      const dz = pos.getZ(b) - pos.getZ(a)
      const w1 = dx * nrm.getX(a) + dy * nrm.getY(a) + dz * nrm.getZ(a)
      const w2 = -(dx * nrm.getX(b) + dy * nrm.getY(b) + dz * nrm.getZ(b))
      const o = (t * 3 + e) * 3
      let ox = -(w1 * nrm.getX(a) + w2 * nrm.getX(b)) / 8
      let oy = -(w1 * nrm.getY(a) + w2 * nrm.getY(b)) / 8
      let oz = -(w1 * nrm.getZ(a) + w2 * nrm.getZ(b)) / 8
      const cap = Math.min(PN_MAX_BULGE_M, PN_MAX_BULGE_RATIO * Math.hypot(dx, dy, dz))
      const len = Math.hypot(ox, oy, oz)
      if (len > cap) {
        ox *= cap / len
        oy *= cap / len
        oz *= cap / len
      }
      disp[o] = ox
      disp[o + 1] = oy
      disp[o + 2] = oz
      const key = edgeKey(groupOf[a]!, groupOf[b]!)
      const twin = firstSide.get(key)
      if (twin === undefined) {
        firstSide.set(key, o)
      } else if (
        Math.abs(disp[twin]! - disp[o]!) > CREASE_EPS_M ||
        Math.abs(disp[twin + 1]! - disp[o + 1]!) > CREASE_EPS_M ||
        Math.abs(disp[twin + 2]! - disp[o + 2]!) > CREASE_EPS_M
      ) {
        hard.add(key)
      }
    }
  }

  const vCount = pos.count
  const outCount = vCount + triCount * 3
  const names = Object.keys(geometry.attributes)
  const outArrays = new Map<string, Float32Array>()
  for (const name of names) {
    const src = geometry.getAttribute(name)
    const arr = new Float32Array(outCount * src.itemSize)
    for (let i = 0; i < vCount; i += 1) {
      for (let c = 0; c < src.itemSize; c += 1) arr[i * src.itemSize + c] = src.getComponent(i, c)
    }
    outArrays.set(name, arr)
  }

  const outIndex = new Uint32Array(triCount * 12)
  for (let t = 0; t < triCount; t += 1) {
    const v = [corner(t * 3), corner(t * 3 + 1), corner(t * 3 + 2)] as const
    const mid = [vCount + t * 3, vCount + t * 3 + 1, vCount + t * 3 + 2] as const
    for (let e = 0; e < 3; e += 1) {
      const a = v[e]!
      const b = v[(e + 1) % 3]!
      const m = mid[e]!
      for (const name of names) {
        const src = geometry.getAttribute(name)
        const arr = outArrays.get(name)!
        const k = src.itemSize
        for (let c = 0; c < k; c += 1) {
          arr[m * k + c] = (src.getComponent(a, c) + src.getComponent(b, c)) / 2
        }
      }
      const posArr = outArrays.get('position')!
      if (!hard.has(edgeKey(groupOf[a]!, groupOf[b]!))) {
        const o = (t * 3 + e) * 3
        posArr[m * 3] = posArr[m * 3]! + disp[o]!
        posArr[m * 3 + 1] = posArr[m * 3 + 1]! + disp[o + 1]!
        posArr[m * 3 + 2] = posArr[m * 3 + 2]! + disp[o + 2]!
      }
      const nArr = outArrays.get('normal')!
      const len = Math.hypot(nArr[m * 3]!, nArr[m * 3 + 1]!, nArr[m * 3 + 2]!)
      if (len > 1e-12) {
        nArr[m * 3] = nArr[m * 3]! / len
        nArr[m * 3 + 1] = nArr[m * 3 + 1]! / len
        nArr[m * 3 + 2] = nArr[m * 3 + 2]! / len
      }
    }
    const [a, b, c] = v
    const [ab, bc, ca] = mid
    outIndex.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], t * 12)
  }

  const out = new THREE.BufferGeometry()
  for (const name of names) {
    out.setAttribute(name, new THREE.Float32BufferAttribute(outArrays.get(name)!, geometry.getAttribute(name).itemSize))
  }
  out.setIndex(new THREE.BufferAttribute(outIndex, 1))
  out.name = geometry.name
  return out
}

const tessellated = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

/** `tessellatePN` once per cached source geometry. */
export function tessellatedPart(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = tessellated.get(geometry)
  if (!out) {
    out = tessellatePN(geometry)
    tessellated.set(geometry, out)
  }
  return out
}
