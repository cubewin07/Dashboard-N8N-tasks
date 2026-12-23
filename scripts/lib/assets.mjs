// Shared helpers for the asset tooling (docs/plan/assets.md §3).
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS } from '@gltf-transform/extensions'
import { getBounds } from '@gltf-transform/functions'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const RAW_DIR = join(ROOT, 'art', '.cache', 'raw')
export const ASSETS_DIR = join(ROOT, 'public', 'assets')
export const MODELS_DIR = join(ASSETS_DIR, 'models')
export const BLENDER = process.env.BLENDER_BIN ?? '/Applications/Blender.app/Contents/MacOS/Blender'
export const ALLOWED_MATERIALS = ['M_Palette', 'M_Glass', 'M_Emissive', 'M_Face']
export const TRI_BUDGET = { small: 150, furniture: 1000, large: 3000, kit: 400, body: 3000, garment: 1500, hair: 1500, accessory: 400 }
export const ANCHOR_KINDS = ['seat', 'stand', 'pile', 'hand_r']

export async function createIO() {
  await MeshoptDecoder.ready
  await MeshoptEncoder.ready
  return new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder })
}

export function loadTargets() {
  const p = join(ROOT, 'art', 'targets.json')
  return existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')).targets : []
}

export function walk(dir, out = []) {
  if (!existsSync(dir)) return out
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}

export const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
export const rel = (p) => relative(ROOT, p).split('\\').join('/')
const r3 = (n) => Math.round(n * 1000) / 1000

/**
 * Closed shells whose triangles face inwards (negative signed volume): the app would draw
 * their back side. Shells with open edges are skipped, they have no inside.
 * @returns {number[]} triangle count of each inside-out shell
 */
export function insideOutShells(positions, triangles) {
  const ids = new Map()
  const points = []
  const weld = (i) => {
    const p = positions[i]
    const key = p.map((v) => v.toFixed(4)).join()
    if (!ids.has(key)) {
      ids.set(key, points.length)
      points.push(p)
    }
    return ids.get(key)
  }
  const tris = triangles.map((t) => t.map(weld)).filter((t) => new Set(t).size === 3)
  const edges = new Map()
  tris.forEach((t, i) => {
    for (let k = 0; k < 3; k++) {
      const a = t[k]
      const b = t[(k + 1) % 3]
      const key = a < b ? `${a}_${b}` : `${b}_${a}`
      if (!edges.has(key)) edges.set(key, [])
      edges.get(key).push({ tri: i, forward: a < b })
    }
  })
  const parent = tris.map((_, i) => i)
  const find = (x) => {
    while (parent[x] !== x) {
      parent[x] = parent[parent[x]]
      x = parent[x]
    }
    return x
  }
  for (const uses of edges.values()) for (const u of uses) parent[find(u.tri)] = find(uses[0].tri)
  const open = new Set()
  for (const uses of edges.values()) {
    if (uses.filter((u) => u.forward).length * 2 !== uses.length) open.add(find(uses[0].tri))
  }
  const shells = new Map()
  tris.forEach((t, i) => {
    const root = find(i)
    const [a, b, c] = t.map((k) => points[k])
    const s = shells.get(root) ?? { volume: 0, tris: 0 }
    s.volume += (a[0] * (b[1] * c[2] - b[2] * c[1]) + a[1] * (b[2] * c[0] - b[0] * c[2]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    s.tris++
    shells.set(root, s)
  })
  return [...shells].filter(([root, s]) => !open.has(root) && s.volume < -1e-9).map(([, s]) => s.tris)
}

/** Everything the manifest and the checks need to know about one GLB. */
export async function inspectGlb(io, file) {
  const doc = await io.read(file)
  const root = doc.getRoot()
  const scene = root.getDefaultScene() ?? root.listScenes()[0]
  let tris = 0
  let maxUvSets = 0
  let primitives = 0
  let hasExtraWeights = false
  let invalidWeightSums = 0
  const noVertexColor = [] // mesh names with a primitive that lacks COLOR_0 (the baked AO)
  const morphTargetSets = []
  const insideOut = [] // `mesh (n tris)` per inside-out closed shell
  for (const mesh of root.listMeshes()) {
    const points = []
    const faces = []
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION')
      const idx = prim.getIndices()
      const base = points.length
      for (let v = 0; v < pos.getCount(); v++) points.push(pos.getElement(v, []))
      const n = idx ? idx.getCount() : pos.getCount()
      for (let k = 0; k < n; k += 3) faces.push([0, 1, 2].map((c) => base + (idx ? idx.getScalar(k + c) : k + c)))
    }
    for (const n of insideOutShells(points, faces)) insideOut.push(`${mesh.getName() || '(unnamed mesh)'} (${n} tris)`)
    const extrasNames = Array.isArray(mesh.getExtras()?.targetNames) ? mesh.getExtras().targetNames : []
    for (const prim of mesh.listPrimitives()) {
      primitives++
      if (!prim.getAttribute('COLOR_0')) noVertexColor.push(mesh.getName() || '(unnamed mesh)')
      const idx = prim.getIndices()
      const pos = prim.getAttribute('POSITION')
      tris += (idx ? idx.getCount() : pos.getCount()) / 3
      const semantics = prim.listSemantics()
      maxUvSets = Math.max(maxUvSets, semantics.filter((s) => s.startsWith('TEXCOORD_')).length)
      if (semantics.includes('JOINTS_1') || semantics.includes('WEIGHTS_1')) hasExtraWeights = true
      const wAttr = prim.getAttribute('WEIGHTS_0')
      if (wAttr) {
        const w = [0, 0, 0, 0]
        for (let vi = 0; vi < wAttr.getCount(); vi++) {
          wAttr.getElement(vi, w)
          const sum = w[0] + w[1] + w[2] + w[3]
          if (w[0] < -1e-4 || w[1] < -1e-4 || w[2] < -1e-4 || w[3] < -1e-4 || Math.abs(sum - 1.0) > 0.02) {
            invalidWeightSums++
          }
        }
      }
      const targets = prim.listTargets()
      if (targets.length > 0) {
        const primTargetNames = targets.map((t, ti) => extrasNames[ti] ?? t.getName() ?? '')
        morphTargetSets.push({
          mesh: mesh.getName() || '(unnamed mesh)',
          count: targets.length,
          names: primTargetNames,
        })
      }
    }
  }
  const jointNodes = new Set()
  const skins = root.listSkins().map((skin) => ({
    name: skin.getName() || '(unnamed skin)',
    joints: skin.listJoints().map((j) => {
      jointNodes.add(j)
      return j.getName()
    }),
  }))
  const rootNodes = scene.listChildren()
  const rootName = rootNodes.length === 1 ? rootNodes[0].getName() : null
  const anchors = []
  const nodes = []
  scene.traverse((node) => {
    const name = node.getName()
    if (name === rootName || jointNodes.has(node)) return
    const isLeafEmpty = !node.getMesh() && node.listChildren().length === 0
    const short = rootName && name.startsWith(rootName + '_') ? name.slice(rootName.length + 1) : name
    if (isLeafEmpty) {
      const m = short.match(/^(.*?)(?:_(\d+))?$/)
      const kind = ANCHOR_KINDS.includes(short) ? short : m[1]
      const t = node.getWorldTranslation()
      const q = node.getWorldRotation()
      const rotY = Math.atan2(2 * (q[3] * q[1] + q[0] * q[2]), 1 - 2 * (q[1] * q[1] + q[0] * q[0]))
      anchors.push({ kind, pos: t.map(r3), rotY: r3(rotY) })
    } else if (!short.endsWith('_mesh') && short !== 'mesh') {
      nodes.push(short)
    }
  })
  const b = getBounds(scene)
  const snap = (v) => Math.max(0.5, Math.ceil((v - 0.02) / 0.5) * 0.5)
  return {
    tris,
    bytes: statSync(file).size,
    bbox: { min: b.min.map(r3), max: b.max.map(r3) },
    footprint: [snap(b.max[0] - b.min[0]), snap(b.max[2] - b.min[2])],
    anchors,
    nodes: nodes.sort(),
    rootName,
    rootCount: rootNodes.length,
    materials: root.listMaterials().map((m) => m.getName()),
    textures: root.listTextures().map((t) => ({ name: t.getName(), size: t.getSize(), bytes: t.getImage()?.byteLength ?? 0 })),
    maxUvSets,
    primitives,
    noVertexColor,
    skins,
    morphTargetSets,
    insideOut,
    hasExtraWeights,
    invalidWeightSums,
  }
}
