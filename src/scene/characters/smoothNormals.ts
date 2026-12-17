import * as THREE from 'three'

/**
 * P12: crease angle for character normals. Faces meeting at a softer angle than
 * this share one smoothed normal; sharper edges (shoe soles, collars, cuffs,
 * hair tips) keep a hard edge. 66° also rounds six-sided limbs (60° between faces)
 * while 90° edges (soles, cuffs, box shapes) stay crisp.
 */
export const CHARACTER_CREASE_DEG = 66

/**
 * Replace a flat-shaded geometry's normals with crease-aware smooth normals, in
 * place. The meshes come from Blender with split normals (one vertex per face
 * corner) so every facet reads; on people at close range that looks crude.
 * Vertices are grouped by position (not by index, so UV and colour seams stay
 * split), and each corner averages the area-weighted normals of the faces
 * around that position that lie within `creaseDeg` of its own face.
 *
 * Pure geometry, no allocation per vertex beyond the typed arrays: runs once
 * per part when a character is assembled.
 */
export function smoothCreaseNormals(
  geometry: THREE.BufferGeometry,
  creaseDeg: number = CHARACTER_CREASE_DEG,
): void {
  const pos = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  if (!pos || !normal) return
  const count = pos.count
  const index = geometry.getIndex()
  const triCount = index ? index.count / 3 : count / 3
  if (triCount < 1) return

  const corner = (i: number): number => (index ? index.getX(i) : i)

  // Face normals (unnormalised cross product = 2 × area, i.e. area-weighted).
  const faceN = new Float32Array(triCount * 3)
  const faceUnit = new Float32Array(triCount * 3)
  for (let t = 0; t < triCount; t += 1) {
    const a = corner(t * 3)
    const b = corner(t * 3 + 1)
    const c = corner(t * 3 + 2)
    const ax = pos.getX(a)
    const ay = pos.getY(a)
    const az = pos.getZ(a)
    const e1x = pos.getX(b) - ax
    const e1y = pos.getY(b) - ay
    const e1z = pos.getZ(b) - az
    const e2x = pos.getX(c) - ax
    const e2y = pos.getY(c) - ay
    const e2z = pos.getZ(c) - az
    const nx = e1y * e2z - e1z * e2y
    const ny = e1z * e2x - e1x * e2z
    const nz = e1x * e2y - e1y * e2x
    faceN[t * 3] = nx
    faceN[t * 3 + 1] = ny
    faceN[t * 3 + 2] = nz
    const len = Math.hypot(nx, ny, nz)
    if (len > 1e-12) {
      faceUnit[t * 3] = nx / len
      faceUnit[t * 3 + 1] = ny / len
      faceUnit[t * 3 + 2] = nz / len
    }
  }

  // Group vertices that sit at the same place: snap to a 2^17 grid over the bounding
  // box (~0.02 mm on a 2 m part) and pack the three cells into one exact number key.
  let minX = Infinity
  let minY = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  let maxZ = -Infinity
  for (let i = 0; i < count; i += 1) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    if (x < minX) minX = x
    if (y < minY) minY = y
    if (z < minZ) minZ = z
    if (x > maxX) maxX = x
    if (y > maxY) maxY = y
    if (z > maxZ) maxZ = z
  }
  const CELLS = 131071
  const span = Math.max(maxX - minX, maxY - minY, maxZ - minZ, 1e-9)
  const k = CELLS / span
  const groupOf = new Int32Array(count)
  const keyToGroup = new Map<number, number>()
  for (let i = 0; i < count; i += 1) {
    const qx = Math.round((pos.getX(i) - minX) * k)
    const qy = Math.round((pos.getY(i) - minY) * k)
    const qz = Math.round((pos.getZ(i) - minZ) * k)
    const key = (qx * 131072 + qy) * 131072 + qz
    let g = keyToGroup.get(key)
    if (g === undefined) {
      g = keyToGroup.size
      keyToGroup.set(key, g)
    }
    groupOf[i] = g
  }
  const groups = keyToGroup.size

  // Faces touching each group (CSR layout), and the face each corner belongs to.
  const faceCount = new Int32Array(groups + 1)
  const cornerFace = new Int32Array(count).fill(-1)
  for (let t = 0; t < triCount; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const v = corner(t * 3 + k)
      faceCount[groupOf[v]! + 1]! += 1
      if (cornerFace[v] === -1) cornerFace[v] = t
    }
  }
  for (let g = 0; g < groups; g += 1) faceCount[g + 1]! += faceCount[g]!
  const faceList = new Int32Array(faceCount[groups]!)
  const fill = faceCount.slice(0, groups)
  for (let t = 0; t < triCount; t += 1) {
    for (let k = 0; k < 3; k += 1) {
      const g = groupOf[corner(t * 3 + k)]!
      faceList[fill[g]!] = t
      fill[g]! += 1
    }
  }

  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180)
  const out = new Float32Array(count * 3)
  for (let i = 0; i < count; i += 1) {
    const own = cornerFace[i]!
    const g = groupOf[i]!
    let rx = 0
    let ry = 0
    let rz = 0
    if (own >= 0) {
      const ox = faceUnit[own * 3]!
      const oy = faceUnit[own * 3 + 1]!
      const oz = faceUnit[own * 3 + 2]!
      for (let j = faceCount[g]!; j < faceCount[g + 1]!; j += 1) {
        const f = faceList[j]!
        const dot = ox * faceUnit[f * 3]! + oy * faceUnit[f * 3 + 1]! + oz * faceUnit[f * 3 + 2]!
        if (dot < cosCrease) continue
        rx += faceN[f * 3]!
        ry += faceN[f * 3 + 1]!
        rz += faceN[f * 3 + 2]!
      }
    }
    const len = Math.hypot(rx, ry, rz)
    if (len > 1e-12) {
      out[i * 3] = rx / len
      out[i * 3 + 1] = ry / len
      out[i * 3 + 2] = rz / len
    } else {
      // Unused vertex or degenerate faces: keep what the asset had.
      out[i * 3] = normal.getX(i)
      out[i * 3 + 1] = normal.getY(i)
      out[i * 3 + 2] = normal.getZ(i)
    }
  }
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(out, 3))
}

const smoothed = new WeakSet<THREE.BufferGeometry>()

/**
 * `smoothCreaseNormals` once per loaded source geometry. Parts are cached and
 * shared by every character that wears them, so smoothing the source (before the
 * per-person shape bake, which adds its normal deltas on top) costs one pass per
 * asset instead of one per assembly.
 */
export function ensureSmoothNormals(geometry: THREE.BufferGeometry): void {
  if (smoothed.has(geometry)) return
  smoothCreaseNormals(geometry)
  smoothed.add(geometry)
}
