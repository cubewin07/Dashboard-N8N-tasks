import * as THREE from 'three'

/**
 * P12: crease angle for character normals. Faces meeting at a softer angle than
 * this share one smoothed normal; sharper edges (shoe soles, collars, cuffs,
 * hair tips) keep a hard edge. 66° also rounds six-sided limbs (60° between faces)
 * while 90° edges (soles, cuffs, box shapes) stay crisp.
 */
export const CHARACTER_CREASE_DEG = 66

/**
 * Hair and beards are lumpy shells whose neighbouring faces often meet at 70–85°;
 * at the general angle they read as faceted helmets. The fold where the outer and
 * inner walls meet (the hairline, ~180°) stays crisp.
 */
export const HAIR_CREASE_DEG = 88

interface CornerTopology {
  count: number
  triCount: number
  corner: (i: number) => number
  /** Area-weighted face normals (cross product, 2 × area). */
  faceN: Float32Array
  faceUnit: Float32Array
  groupOf: Int32Array
  /** CSR offsets into `faceList`, per position group. */
  faceCount: Int32Array
  faceList: Int32Array
  cornerFace: Int32Array
}

/**
 * Number the distinct positions of a geometry: vertices that sit at the same
 * place (snapped to a 2^17 grid over the bounding box, ~0.02 mm on a 2 m part)
 * get the same group, whatever their UVs, colours or normals.
 */
export function positionGroups(geometry: THREE.BufferGeometry): { groupOf: Int32Array; groups: number } {
  const pos = geometry.getAttribute('position')
  const count = pos.count
  // Pack the three grid cells into one exact number key.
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
  return { groupOf, groups }
}

/**
 * Faces around every position. Vertices are grouped by where they sit, not by
 * index, so UV and colour seams stay split while their neighbours are still found.
 */
function cornerTopology(geometry: THREE.BufferGeometry): CornerTopology | null {
  const pos = geometry.getAttribute('position')
  if (!pos) return null
  const count = pos.count
  const index = geometry.getIndex()
  const triCount = index ? index.count / 3 : count / 3
  if (triCount < 1) return null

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

  const { groupOf, groups } = positionGroups(geometry)

  // Faces touching each group (CSR layout), and the face each corner belongs to.
  const faceCount = new Int32Array(groups + 1)
  const cornerFace = new Int32Array(count).fill(-1)
  for (let t = 0; t < triCount; t += 1) {
    for (let j = 0; j < 3; j += 1) {
      const v = corner(t * 3 + j)
      faceCount[groupOf[v]! + 1]! += 1
      if (cornerFace[v] === -1) cornerFace[v] = t
    }
  }
  for (let g = 0; g < groups; g += 1) faceCount[g + 1]! += faceCount[g]!
  const faceList = new Int32Array(faceCount[groups]!)
  const fill = faceCount.slice(0, groups)
  for (let t = 0; t < triCount; t += 1) {
    for (let j = 0; j < 3; j += 1) {
      const g = groupOf[corner(t * 3 + j)]!
      faceList[fill[g]!] = t
      fill[g]! += 1
    }
  }
  return { count, triCount, corner, faceN, faceUnit, groupOf, faceCount, faceList, cornerFace }
}

/** For every vertex, the faces whose normals it averages (CSR), and the triangle corners. */
interface SoftFaces {
  start: Int32Array
  faces: Int32Array
  corners: Uint32Array
}

function softFaces(topo: CornerTopology, creaseDeg: number): SoftFaces {
  const { count, triCount, corner, faceUnit, groupOf, faceCount, faceList, cornerFace } = topo
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180)
  const start = new Int32Array(count + 1)
  const faces: number[] = []
  for (let i = 0; i < count; i += 1) {
    const own = cornerFace[i]!
    if (own >= 0) {
      const g = groupOf[i]!
      const ox = faceUnit[own * 3]!
      const oy = faceUnit[own * 3 + 1]!
      const oz = faceUnit[own * 3 + 2]!
      for (let j = faceCount[g]!; j < faceCount[g + 1]!; j += 1) {
        const f = faceList[j]!
        const dot = ox * faceUnit[f * 3]! + oy * faceUnit[f * 3 + 1]! + oz * faceUnit[f * 3 + 2]!
        if (dot >= cosCrease) faces.push(f)
      }
    }
    start[i + 1] = faces.length
  }
  const corners = new Uint32Array(triCount * 3)
  for (let c = 0; c < corners.length; c += 1) corners[c] = corner(c)
  return { start, faces: Int32Array.from(faces), corners }
}

/** Area-weighted average of each vertex's soft faces for these positions; `keep` where there are none. */
function averageNormals(soft: SoftFaces, pos: ArrayLike<number>, keep: ArrayLike<number>): Float32Array {
  const { start, faces, corners } = soft
  const faceN = new Float32Array(corners.length)
  for (let t = 0; t < corners.length; t += 3) {
    const a = corners[t]! * 3
    const b = corners[t + 1]! * 3
    const c = corners[t + 2]! * 3
    const e1x = pos[b]! - pos[a]!
    const e1y = pos[b + 1]! - pos[a + 1]!
    const e1z = pos[b + 2]! - pos[a + 2]!
    const e2x = pos[c]! - pos[a]!
    const e2y = pos[c + 1]! - pos[a + 1]!
    const e2z = pos[c + 2]! - pos[a + 2]!
    faceN[t] = e1y * e2z - e1z * e2y
    faceN[t + 1] = e1z * e2x - e1x * e2z
    faceN[t + 2] = e1x * e2y - e1y * e2x
  }
  const out = new Float32Array((start.length - 1) * 3)
  for (let i = 0; i < start.length - 1; i += 1) {
    let x = 0
    let y = 0
    let z = 0
    for (let j = start[i]!; j < start[i + 1]!; j += 1) {
      const f = faces[j]! * 3
      x += faceN[f]!
      y += faceN[f + 1]!
      z += faceN[f + 2]!
    }
    const len = Math.hypot(x, y, z)
    // Unused vertex or degenerate faces: keep what was there.
    out[i * 3] = len > 1e-12 ? x / len : keep[i * 3]!
    out[i * 3 + 1] = len > 1e-12 ? y / len : keep[i * 3 + 1]!
    out[i * 3 + 2] = len > 1e-12 ? z / len : keep[i * 3 + 2]!
  }
  return out
}

function floats(attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute): Float32Array {
  const out = new Float32Array(attr.count * 3)
  for (let i = 0; i < attr.count; i += 1) {
    out[i * 3] = attr.getX(i)
    out[i * 3 + 1] = attr.getY(i)
    out[i * 3 + 2] = attr.getZ(i)
  }
  return out
}

/**
 * Replace a flat-shaded geometry's normals with crease-aware smooth normals, in
 * place. The meshes come from Blender with split normals (one vertex per face
 * corner) so every facet reads; on people at close range that looks crude.
 * Each corner averages the area-weighted normals of the faces around its
 * position that lie within `creaseDeg` of its own face.
 *
 * Pure geometry, no allocation per vertex beyond the typed arrays: runs once
 * per part when a character is assembled.
 */
export function smoothCreaseNormals(
  geometry: THREE.BufferGeometry,
  creaseDeg: number = CHARACTER_CREASE_DEG,
): void {
  const normal = geometry.getAttribute('normal')
  if (!normal) return
  const topo = cornerTopology(geometry)
  if (!topo) return
  const soft = softFaces(topo, creaseDeg)
  softOf.set(geometry, soft)
  const out = averageNormals(soft, floats(geometry.getAttribute('position')), floats(normal))
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(out, 3))
}

/** Which edges of a smoothed geometry are soft. */
const softOf = new WeakMap<THREE.BufferGeometry, SoftFaces>()

/**
 * P12-T21: smooth normals for a copy of `source` whose vertices moved to
 * `positions` (a person's body shape), or `null` if `source` was never smoothed.
 * The asset's own normal deltas are flat per face: adding them brought every
 * panel back, hardest on the shapes furthest from the default. An edge that is
 * soft on the source stays soft, so a fuller shape does not grow new creases.
 */
export function reshapedNormals(source: THREE.BufferGeometry, positions: Float32Array): Float32Array | null {
  const soft = softOf.get(source)
  return soft ? averageNormals(soft, positions, floats(source.getAttribute('normal'))) : null
}

/**
 * P12-T13: blend a per-vertex value across the faces around each position, the
 * same way normals are smoothed: faces within `creaseDeg` of the corner's own
 * face count, weighted by area. Assets paint one shade per face (and hair one
 * palette cell per face), which reads as flat panels however soft the normals
 * are; blended, the same values become gradients. Returns a new array.
 */
export function smoothCornerValues(
  geometry: THREE.BufferGeometry,
  values: ArrayLike<number>,
  creaseDeg: number = CHARACTER_CREASE_DEG,
): Float32Array {
  const topo = cornerTopology(geometry)
  const out = Float32Array.from(values)
  if (!topo) return out
  const { count, corner, faceN, faceUnit, groupOf, faceCount, faceList, cornerFace } = topo
  const cosCrease = Math.cos((creaseDeg * Math.PI) / 180)
  for (let i = 0; i < count; i += 1) {
    const own = cornerFace[i]!
    if (own < 0) continue
    const g = groupOf[i]!
    const ox = faceUnit[own * 3]!
    const oy = faceUnit[own * 3 + 1]!
    const oz = faceUnit[own * 3 + 2]!
    let sum = 0
    let wsum = 0
    for (let j = faceCount[g]!; j < faceCount[g + 1]!; j += 1) {
      const f = faceList[j]!
      const dot = ox * faceUnit[f * 3]! + oy * faceUnit[f * 3 + 1]! + oz * faceUnit[f * 3 + 2]!
      if (dot < cosCrease) continue
      // The corner of face f that sits at this position.
      let v = corner(f * 3)
      if (groupOf[v] !== g) v = corner(f * 3 + 1)
      if (groupOf[v] !== g) v = corner(f * 3 + 2)
      const w = Math.hypot(faceN[f * 3]!, faceN[f * 3 + 1]!, faceN[f * 3 + 2]!)
      sum += values[v]! * w
      wsum += w
    }
    if (wsum > 1e-12) out[i] = sum / wsum
  }
  return out
}

/**
 * P12-T13: blend the painted shade (`COLOR_0` alpha) of a wardrobe part across
 * soft edges, in place. The tint mask (rgb) is left alone so colour regions stay sharp.
 */
export function smoothVertexShade(
  geometry: THREE.BufferGeometry,
  creaseDeg: number = CHARACTER_CREASE_DEG,
): void {
  const color = geometry.getAttribute('color')
  if (!color || color.itemSize < 4) return
  const n = color.count
  const shade = new Float32Array(n)
  for (let i = 0; i < n; i += 1) shade[i] = color.getW(i)
  const soft = smoothCornerValues(geometry, shade, creaseDeg)
  const arr = new Float32Array(n * 4)
  for (let i = 0; i < n; i += 1) {
    arr[i * 4] = color.getX(i)
    arr[i * 4 + 1] = color.getY(i)
    arr[i * 4 + 2] = color.getZ(i)
    arr[i * 4 + 3] = soft[i]!
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(arr, 4))
}

const smoothed = new WeakSet<THREE.BufferGeometry>()

/**
 * `smoothCreaseNormals` and `smoothVertexShade` once per loaded source geometry. Parts are cached and
 * shared by every character that wears them, so smoothing the source costs one pass
 * per asset; the per-person shape bake reuses its soft edges (`reshapedNormals`).
 */
export function ensureSmoothNormals(
  geometry: THREE.BufferGeometry,
  creaseDeg: number = CHARACTER_CREASE_DEG,
): void {
  if (smoothed.has(geometry)) return
  smoothCreaseNormals(geometry, creaseDeg)
  smoothVertexShade(geometry, creaseDeg)
  smoothed.add(geometry)
}

/**
 * P12-T25: blur one value per vertex over the surface, by distance rather than by
 * edges, so the result does not depend on how fine the mesh is. Only points that
 * face a similar way count: the lining of a shell never mixes with its outside.
 */
export function spreadOverSurface(geometry: THREE.BufferGeometry, values: Float32Array, radius: number): Float32Array {
  const P = floats(geometry.getAttribute('position'))
  const N = floats(geometry.getAttribute('normal'))
  // Vertices at one place facing one way are one sample.
  const samples = new Map<string, number>()
  const first: number[] = []
  const sampleOf = new Int32Array(values.length)
  for (let i = 0; i < values.length; i += 1) {
    const o = i * 3
    const key = [P[o]!, P[o + 1]!, P[o + 2]!].map((v) => Math.round(v * 1e4)).join() +
      `|${[N[o]!, N[o + 1]!, N[o + 2]!].map((v) => Math.round(v * 8)).join()}`
    let at = samples.get(key)
    if (at === undefined) {
      at = first.length
      samples.set(key, at)
      first.push(i)
    }
    sampleOf[i] = at
  }
  const blurred = first.map((a) => {
    let sum = 0
    let weight = 0
    for (const b of first) {
      const dx = P[a * 3]! - P[b * 3]!
      const dy = P[a * 3 + 1]! - P[b * 3 + 1]!
      const dz = P[a * 3 + 2]! - P[b * 3 + 2]!
      const t = 1 - (dx * dx + dy * dy + dz * dz) / (radius * radius)
      if (t <= 0) continue
      const facing = N[a * 3]! * N[b * 3]! + N[a * 3 + 1]! * N[b * 3 + 1]! + N[a * 3 + 2]! * N[b * 3 + 2]!
      if (facing <= 0) continue
      const w = t * t * facing
      sum += w * values[b]!
      weight += w
    }
    return weight > 0 ? sum / weight : values[a]!
  })
  return Float32Array.from(sampleOf, (at) => blurred[at]!)
}
