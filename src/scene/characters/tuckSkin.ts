import * as THREE from 'three'

import { positionGroups } from './smoothNormals'

/** How far out from the skin cloth may be and still count as covering it (m). */
export const TUCK_REACH_M = 0.04
/** How far a top's neckline stays below a jacket's (m). */
export const NECKLINE_CLEAR_M = 0.004
/** Only this much (m) below a jacket's highest point is looked at: collar and shoulders. */
const NECKLINE_BAND_M = 0.09
/** Points this close (m) beside the jacket's neck edge go under it as well… */
const NECKLINE_SIDE_M = 0.02
/** …unless they rise more than this (m) above it: a turtleneck stays in sight. */
const NECKLINE_MAX_DROP_M = 0.035

/**
 * P12-T18: a collar worn under a jacket goes under it. Any point of the top that
 * sits above the jacket's surface near the neck is lowered to just below it;
 * so is the edge of its neckline right inside the jacket's opening. The caller
 * leaves out high necks (`highNeck` in the garment's meta). In place;
 * returns how many points moved.
 */
export function tuckNecklineUnder(top: THREE.BufferGeometry, jacket: THREE.BufferGeometry): number {
  const p = top.getAttribute('position')
  const j = jacket.getAttribute('position')
  const index = jacket.getIndex()
  jacket.computeBoundingBox()
  const from = jacket.boundingBox!.max.y - NECKLINE_BAND_M
  const near: number[] = []
  const n = index ? index.count : j.count
  for (let i = 0; i + 2 < n; i += 3) {
    const t = [0, 1, 2].map((c) => (index ? index.getX(i + c) : i + c))
    if (t.some((v) => j.getY(v) > from)) near.push(...t)
  }
  const ray = new THREE.Ray(new THREE.Vector3(), new THREE.Vector3(0, -1, 0))
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const hit = new THREE.Vector3()
  // The lowest cloth close under the highest: the jacket's shoulder, not the collar folded over it.
  const hits: number[] = []
  const height = (x: number, z: number): number => {
    ray.origin.set(x, jacket.boundingBox!.max.y + 1, z)
    hits.length = 0
    for (let t = 0; t < near.length; t += 3) {
      a.fromBufferAttribute(j, near[t]!)
      b.fromBufferAttribute(j, near[t + 1]!)
      c.fromBufferAttribute(j, near[t + 2]!)
      if (ray.intersectTriangle(a, b, c, false, hit)) hits.push(hit.y)
    }
    const highest = Math.max(...hits)
    return Math.min(highest, ...hits.filter((y) => y > highest - NECKLINE_MAX_DROP_M))
  }
  let moved = 0
  for (let i = 0; i < p.count; i += 1) {
    if (p.getY(i) < from) continue
    let surface = height(p.getX(i), p.getZ(i))
    if (surface === -Infinity) {
      let low = Infinity
      for (let d = 0; d < 8; d += 1) {
        const at = (d * Math.PI) / 4
        const h = height(p.getX(i) + Math.cos(at) * NECKLINE_SIDE_M, p.getZ(i) + Math.sin(at) * NECKLINE_SIDE_M)
        if (h !== -Infinity) low = Math.min(low, h)
      }
      if (low === Infinity || p.getY(i) - low > NECKLINE_MAX_DROP_M) continue
      surface = low
    }
    if (p.getY(i) <= surface - NECKLINE_CLEAR_M) continue
    p.setY(i, surface - NECKLINE_CLEAR_M)
    moved += 1
  }
  if (moved > 0) p.needsUpdate = true
  return moved
}

/** How far covered skin moves in (m). */
export const TUCK_DEPTH_M = 0.009
/** Bare skin next to covered skin goes in by this share, so a hem does not cut into it. */
export const TUCK_EDGE_SHARE = 0.5
/** Longest step (m) from covered to bare skin that still counts as next to it. */
const EDGE_REACH_M = 0.14
const NUDGE_M = 0.0015

/**
 * P12-T17: skin under clothes is pulled in a little, so it does not show through
 * when an arm goes up or a knee bends (cloth and skin follow the bones slightly
 * differently). A skin point is covered when a ray straight out of it meets
 * cloth within `TUCK_REACH_M`; everything at one place moves together, so
 * seams stay closed. Bare skin right beside it follows half way. In place;
 * returns how many covered places moved.
 */
export function tuckSkinUnderClothes(
  body: THREE.BufferGeometry,
  clothes: readonly THREE.BufferGeometry[],
): number {
  const pos = body.getAttribute('position')
  const nrm = body.getAttribute('normal')
  if (!pos || !nrm || clothes.length === 0) return 0

  // Cloth triangles, bucketed on a grid by their bounding box grown by the reach.
  const cell = 0.06
  const grid = new Map<number, number[]>()
  const key = (x: number, y: number, z: number): number => ((x + 512) * 1024 + (y + 512)) * 1024 + (z + 512)
  const tris: number[] = []
  const v = new THREE.Vector3()
  for (const g of clothes) {
    const p = g.getAttribute('position')
    const index = g.getIndex()
    const n = index ? index.count : p.count
    for (let i = 0; i + 2 < n; i += 3) {
      const t = tris.length / 9
      for (let c = 0; c < 3; c += 1) {
        v.fromBufferAttribute(p, index ? index.getX(i + c) : i + c)
        tris.push(v.x, v.y, v.z)
      }
      const o = t * 9
      const lo = [0, 1, 2].map((a) => Math.floor(Math.min(tris[o + a]!, tris[o + 3 + a]!, tris[o + 6 + a]!) / cell))
      const hi = [0, 1, 2].map((a) => Math.floor(Math.max(tris[o + a]!, tris[o + 3 + a]!, tris[o + 6 + a]!) / cell))
      for (let x = lo[0]!; x <= hi[0]!; x += 1) {
        for (let y = lo[1]!; y <= hi[1]!; y += 1) {
          for (let z = lo[2]!; z <= hi[2]!; z += 1) {
            const k = key(x, y, z)
            const list = grid.get(k)
            if (list) list.push(t)
            else grid.set(k, [t])
          }
        }
      }
    }
  }

  const { groupOf, groups } = positionGroups(body)
  const first = new Int32Array(groups).fill(-1)
  const nx = new Float32Array(groups)
  const ny = new Float32Array(groups)
  const nz = new Float32Array(groups)
  for (let i = 0; i < pos.count; i += 1) {
    const g = groupOf[i]!
    if (first[g] === -1) first[g] = i
    nx[g]! += nrm.getX(i)
    ny[g]! += nrm.getY(i)
    nz[g]! += nrm.getZ(i)
  }

  const ray = new THREE.Ray()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const c = new THREE.Vector3()
  const hit = new THREE.Vector3()
  const covered = (): boolean => {
    let last = NaN
    for (let s = 0; s <= 4; s += 1) {
      ray.at((s / 4) * TUCK_REACH_M, hit)
      const k = key(Math.floor(hit.x / cell), Math.floor(hit.y / cell), Math.floor(hit.z / cell))
      if (k === last) continue
      last = k
      for (const t of grid.get(k) ?? []) {
        a.fromArray(tris, t * 9)
        b.fromArray(tris, t * 9 + 3)
        c.fromArray(tris, t * 9 + 6)
        if (ray.intersectTriangle(a, b, c, false, hit) && hit.distanceTo(ray.origin) <= TUCK_REACH_M) return true
      }
    }
    return false
  }

  const move = new Uint8Array(groups)
  let moved = 0
  for (let g = 0; g < groups; g += 1) {
    const len = Math.hypot(nx[g]!, ny[g]!, nz[g]!)
    if (first[g] === -1 || len < 1e-6) continue
    nx[g]! /= len
    ny[g]! /= len
    nz[g]! /= len
    // Cloth often shares the skin's layout, so a ray can run exactly through a cloth
    // edge and miss both sides of it: ask again from a hair's breadth away.
    for (let attempt = 0; attempt < 3 && move[g] === 0; attempt += 1) {
      ray.origin.fromBufferAttribute(pos, first[g]!)
      ray.direction.set(nx[g]!, ny[g]!, nz[g]!)
      if (attempt > 0) {
        const side = attempt === 1 ? NUDGE_M : -NUDGE_M
        ray.origin.x += side * (1 - Math.abs(nx[g]!))
        ray.origin.y += side * 0.7
        ray.origin.z += side * 0.6 * (1 - Math.abs(nz[g]!))
      }
      if (covered()) {
        move[g] = 1
        moved += 1
      }
    }
  }
  const depth = Float32Array.from(move, (m) => m * TUCK_DEPTH_M)
  const index = body.getIndex()
  const corners = index ? index.count : pos.count
  const vertex = (i: number): number => (index ? index.getX(i) : i)
  for (let i = 0; i + 2 < corners; i += 3) {
    for (let e = 0; e < 3; e += 1) {
      const from = vertex(i + e)
      const to = vertex(i + ((e + 1) % 3))
      const gf = groupOf[from]!
      const gt = groupOf[to]!
      if (move[gf] === move[gt]) continue
      if (a.fromBufferAttribute(pos, from).distanceTo(b.fromBufferAttribute(pos, to)) > EDGE_REACH_M) continue
      depth[move[gf] === 0 ? gf : gt] = TUCK_DEPTH_M * TUCK_EDGE_SHARE
    }
  }
  for (let i = 0; i < pos.count; i += 1) {
    const g = groupOf[i]!
    const d = depth[g]!
    if (d === 0) continue
    pos.setXYZ(
      i,
      pos.getX(i) - nx[g]! * d,
      pos.getY(i) - ny[g]! * d,
      pos.getZ(i) - nz[g]! * d,
    )
  }
  pos.needsUpdate = true
  return moved
}
