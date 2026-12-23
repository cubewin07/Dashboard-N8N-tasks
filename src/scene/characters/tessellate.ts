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
/** Hair has long triangles over the crown: 4 mm left it pointed. */
export const HAIR_MAX_BULGE_M = 0.009

export interface TessellateOptions {
  /** Edges whose straight midpoint passes this test are split without a bulge. */
  flatAt?: (x: number, y: number, z: number) => boolean
  /** Vertex ranges `[start, end)` whose triangles are copied as they are. */
  keep?: readonly (readonly [number, number])[]
  /** Largest bulge in metres (default `PN_MAX_BULGE_M`). */
  maxBulge?: number
  /** Leave surfaces that curve inwards alone (the lining of a hair shell): everywhere, or in these vertex ranges. */
  convexOnly?: boolean | readonly (readonly [number, number])[]
}

/** Float copy of an attribute (undoes quantisation), or its own array when it is already one. */
function floats(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  if (attr instanceof THREE.BufferAttribute && attr.array instanceof Float32Array) return attr.array
  const k = attr.itemSize
  const out = new Float32Array(attr.count * k)
  for (let i = 0; i < attr.count; i += 1) {
    for (let c = 0; c < k; c += 1) out[i * k + c] = attr.getComponent(i, c)
  }
  return out
}

const TMP_BONES = new Int32Array(8)
const TMP_WEIGHTS = new Float32Array(8)

/** Average the bone weights of vertices a and b into m, keeping the four strongest. */
function blendSkin(index: Uint16Array, weight: Float32Array, a: number, b: number, m: number): void {
  let n = 0
  for (let side = 0; side < 2; side += 1) {
    const v = (side === 0 ? a : b) * 4
    for (let c = 0; c < 4; c += 1) {
      const w = weight[v + c]!
      if (w <= 0) continue
      const bone = index[v + c]!
      let at = 0
      while (at < n && TMP_BONES[at] !== bone) at += 1
      if (at === n) {
        TMP_BONES[n] = bone
        TMP_WEIGHTS[n] = 0
        n += 1
      }
      TMP_WEIGHTS[at]! += w
    }
  }
  let sum = 0
  for (let c = 0; c < 4; c += 1) {
    let best = -1
    for (let i = 0; i < n; i += 1) {
      if (TMP_WEIGHTS[i]! > 0 && (best < 0 || TMP_WEIGHTS[i]! > TMP_WEIGHTS[best]!)) best = i
    }
    index[m * 4 + c] = best < 0 ? 0 : TMP_BONES[best]!
    weight[m * 4 + c] = best < 0 ? 0 : TMP_WEIGHTS[best]!
    if (best >= 0) {
      sum += TMP_WEIGHTS[best]!
      TMP_WEIGHTS[best] = 0
    }
  }
  if (sum > 0) for (let c = 0; c < 4; c += 1) weight[m * 4 + c]! /= sum
}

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
 * surface stays closed. The bulge is capped (`PN_MAX_BULGE_*`). Other attributes
 * are averaged, normals renormalised, bone weights blended (P12-T16). The
 * original vertices keep their numbers; the new ones follow them.
 *
 * Morph targets are not interpolated: a geometry carrying them is only cloned.
 */
export function tessellatePN(
  geometry: THREE.BufferGeometry,
  { flatAt, keep = [], maxBulge = PN_MAX_BULGE_M, convexOnly = false }: TessellateOptions = {},
): THREE.BufferGeometry {
  const pos = geometry.getAttribute('position')
  const nrm = geometry.getAttribute('normal')
  if (!pos || !nrm || Object.keys(geometry.morphAttributes).length > 0) return geometry.clone()

  const P = floats(pos)
  const N = floats(nrm)
  const vCount = pos.count
  const index = geometry.getIndex()
  const triCount = Math.floor((index ? index.count : vCount) / 3)
  const corner = (i: number): number => (index ? index.getX(i) : i)
  const { groupOf } = positionGroups(geometry)
  const within = (ranges: readonly (readonly [number, number])[], v: number): boolean =>
    ranges.some(([from, to]) => v >= from && v < to)
  const kept = (v: number): boolean => within(keep, v)
  const isShell = (v: number): boolean => (typeof convexOnly === 'boolean' ? convexOnly : within(convexOnly, v))

  // One new point per pair of vertices; pairs at the same two places are the
  // two sides of one edge, and sides that disagree make it a hard edge.
  const midOf = new Map<number, number>()
  const ends: number[] = []
  const bulge: number[] = []
  const edgeOf: number[] = []
  const edges = new Map<number, number>()
  const edgeFirst: number[] = []
  const edgeFlat: boolean[] = []
  const pairKey = (a: number, b: number): number => (a < b ? a * 4194304 + b : b * 4194304 + a)

  const midpoint = (a: number, b: number): number => {
    const key = pairKey(a, b)
    const known = midOf.get(key)
    if (known !== undefined) return known
    const m = ends.length / 2
    midOf.set(key, m)
    ends.push(a, b)
    const a3 = a * 3
    const b3 = b * 3
    const dx = P[b3]! - P[a3]!
    const dy = P[b3 + 1]! - P[a3 + 1]!
    const dz = P[b3 + 2]! - P[a3 + 2]!
    const w1 = dx * N[a3]! + dy * N[a3 + 1]! + dz * N[a3 + 2]!
    const w2 = -(dx * N[b3]! + dy * N[b3 + 1]! + dz * N[b3 + 2]!)
    let ox = -(w1 * N[a3]! + w2 * N[b3]!) / 8
    let oy = -(w1 * N[a3 + 1]! + w2 * N[b3 + 1]!) / 8
    let oz = -(w1 * N[a3 + 2]! + w2 * N[b3 + 2]!) / 8
    // P12-T25: against the normals = the inside of a shell. Bulging it would push
    // the lining out through the outer surface.
    if (ox * (N[a3]! + N[b3]!) + oy * (N[a3 + 1]! + N[b3 + 1]!) + oz * (N[a3 + 2]! + N[b3 + 2]!) < 0 && isShell(a)) {
      ox = 0
      oy = 0
      oz = 0
    }
    const cap = Math.min(maxBulge, PN_MAX_BULGE_RATIO * Math.hypot(dx, dy, dz))
    const len = Math.hypot(ox, oy, oz)
    if (len > cap) {
      ox *= cap / len
      oy *= cap / len
      oz *= cap / len
    }
    const place = pairKey(groupOf[a]!, groupOf[b]!)
    let edge = edges.get(place)
    if (edge === undefined) {
      edge = edgeFirst.length
      edges.set(place, edge)
      edgeFirst.push(m)
      edgeFlat.push(flatAt ? flatAt(P[a3]! + dx / 2, P[a3 + 1]! + dy / 2, P[a3 + 2]! + dz / 2) : false)
    } else {
      const f = edgeFirst[edge]! * 3
      if (
        Math.abs(bulge[f]! - ox) > CREASE_EPS_M ||
        Math.abs(bulge[f + 1]! - oy) > CREASE_EPS_M ||
        Math.abs(bulge[f + 2]! - oz) > CREASE_EPS_M
      ) {
        edgeFlat[edge] = true
      }
      // Exactly the first side's bulge: a gap of a few micrometres shows as pinholes.
      ox = bulge[f]!
      oy = bulge[f + 1]!
      oz = bulge[f + 2]!
    }
    bulge.push(ox, oy, oz)
    edgeOf.push(edge)
    return m
  }

  const outIndex: number[] = []
  for (let t = 0; t < triCount; t += 1) {
    const a = corner(t * 3)
    const b = corner(t * 3 + 1)
    const c = corner(t * 3 + 2)
    if (keep.length > 0 && kept(a)) {
      outIndex.push(a, b, c)
      continue
    }
    const ab = vCount + midpoint(a, b)
    const bc = vCount + midpoint(b, c)
    const ca = vCount + midpoint(c, a)
    outIndex.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
  }

  const mids = ends.length / 2
  const total = vCount + mids
  const out = new THREE.BufferGeometry()
  for (const name of Object.keys(geometry.attributes)) {
    if (name === 'skinIndex' || name === 'skinWeight') continue
    const src = geometry.getAttribute(name)
    const k = src.itemSize
    const from = floats(src)
    const arr = new Float32Array(total * k)
    arr.set(from.length === vCount * k ? from : from.subarray(0, vCount * k))
    for (let m = 0; m < mids; m += 1) {
      const a = ends[m * 2]! * k
      const b = ends[m * 2 + 1]! * k
      const o = (vCount + m) * k
      for (let c = 0; c < k; c += 1) arr[o + c] = (from[a + c]! + from[b + c]!) / 2
      if (name === 'position' && !edgeFlat[edgeOf[m]!]) {
        for (let c = 0; c < 3; c += 1) arr[o + c]! += bulge[m * 3 + c]!
      } else if (name === 'normal') {
        const len = Math.hypot(arr[o]!, arr[o + 1]!, arr[o + 2]!)
        if (len > 1e-12) for (let c = 0; c < 3; c += 1) arr[o + c]! /= len
      }
    }
    out.setAttribute(name, new THREE.Float32BufferAttribute(arr, k))
  }

  const skinIndex = geometry.getAttribute('skinIndex')
  const skinWeight = geometry.getAttribute('skinWeight')
  if (skinIndex && skinWeight) {
    const bones = new Uint16Array(total * 4)
    const weights = new Float32Array(total * 4)
    for (let i = 0; i < vCount; i += 1) {
      for (let c = 0; c < 4; c += 1) {
        bones[i * 4 + c] = skinIndex.getComponent(i, c)
        weights[i * 4 + c] = skinWeight.getComponent(i, c)
      }
    }
    for (let m = 0; m < mids; m += 1) blendSkin(bones, weights, ends[m * 2]!, ends[m * 2 + 1]!, vCount + m)
    out.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(bones, 4))
    out.setAttribute('skinWeight', new THREE.Float32BufferAttribute(weights, 4))
  }

  out.setIndex(outIndex)
  out.name = geometry.name
  return out
}

const tessellated = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>()

/** Hair modelled with at least this many triangles is round enough from afar (P12-T25). */
export const HAIR_FINE_TRIS = 700

/** Hair, rounded once per cached source geometry. Finely modelled hair is returned as it is. */
export function tessellatedPart(geometry: THREE.BufferGeometry): THREE.BufferGeometry {
  const count = geometry.getIndex()?.count ?? geometry.getAttribute('position').count
  if (count / 3 >= HAIR_FINE_TRIS) return geometry
  let out = tessellated.get(geometry)
  if (!out) {
    out = tessellatePN(geometry, { maxBulge: HAIR_MAX_BULGE_M, convexOnly: true })
    tessellated.set(geometry, out)
  }
  return out
}
