import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

export type HeldPropKind =
  | 'document'
  | 'laptop'
  | 'phone'
  | 'tablet'
  | 'box'
  | 'camera'
  | 'cup'
  | 'mic'
  | 'paddle'
  | 'bowl'

export const HELD_PROP_MODELS: Readonly<Record<HeldPropKind, string>> = {
  document: 'models/props/held_document_01.glb',
  laptop: 'models/props/held_laptop_01.glb',
  phone: 'models/props/held_phone_01.glb',
  tablet: 'models/props/held_tablet_01.glb',
  box: 'models/props/held_box_01.glb',
  camera: 'models/props/held_camera_01.glb',
  cup: 'models/props/held_cup_01.glb',
  mic: 'models/props/held_mic_01.glb',
  paddle: 'models/props/held_paddle_01.glb',
  bowl: 'models/props/held_bowl_01.glb',
}

export interface HeldPropDeps {
  loader?: { loadAsync(url: string): Promise<GLTF> }
  baseUrl?: string
}

const DESK_SURFACE_CLIPS = new Set<string>([
  'sit_type',
  'sit_read',
  'sit_phone',
  'sleep_desk',
  'sit_work',
  'nap_desk',
  'review',
])

const DESK_HIDDEN_CARRIED = new Set<string>(['laptop', 'document', 'phone'])

const SLEEP_CLIPS = new Set<string>(['sleep_desk', 'sleep_bed', 'nap_desk'])

const propPromiseCache = new Map<string, Promise<THREE.Object3D>>()
const propSceneCache = new Map<string, THREE.Object3D>()
const failedKinds = new Set<string>()

let defaultLoader: GLTFLoader | null = null

const tmpInvParent = new THREE.Matrix4()
const tmpLocalMat = new THREE.Matrix4()
const tmpEuler = new THREE.Euler()
const tmpOffHand = new THREE.Vector3()
const tmpGrip = new THREE.Vector3()
const tmpQuat = new THREE.Quaternion()

const DEG = Math.PI / 180

/** A held prop's rotation in the body frame (degrees): `pitch` tilts the top forward, `yaw` turns it. */
export interface HeldPropOrient {
  pitch: number
  yaw: number
  /** How it is held while both hands are together (`TWO_HANDS`). */
  both?: TwoHandGrip
}

/** Held between the hands: its rotation, and the prop's origin from their midpoint, in its own frame (m). */
export interface TwoHandGrip {
  pitch: number
  yaw: number
  offset: readonly [number, number, number]
}

/**
 * Hands closer than `near` hold a thing between them, further apart than `far` the right
 * hand holds it alone (m, for a body of scale 1). Measured: 0.18 in `carry_walk`, 0 in
 * `listen`, 0.32 in `idle`. The hands' own distance decides, so a crossfade between two
 * clips also blends the grip.
 */
const TWO_HANDS = { near: 0.22, far: 0.3 } as const

/**
 * How each prop is held, in the body frame, not the hand bone's: the hand
 * bones' axes point every which way across the clips (a cup measured 84-103°
 * off vertical in `drink`, the phone's screen faced away in `sit_phone`).
 * `use` while doing the thing (seated clips, drinking, singing), `carry` while
 * walking or standing about. Screens and pages tilt their -Z face toward the eyes.
 */
const HELD_PROP_ORIENT: Readonly<Record<HeldPropKind, { use: HeldPropOrient; carry: HeldPropOrient }>> = {
  document: {
    use: { pitch: 50, yaw: 0 },
    // One hand: at the side. Both: like a tray, a little past the fingers, page to the eyes.
    carry: { pitch: 0, yaw: 90, both: { pitch: 62, yaw: 0, offset: [0.063, -0.07, 0.029] } },
  },
  phone: { use: { pitch: 55, yaw: 0 }, carry: { pitch: 0, yaw: 90 } },
  tablet: { use: { pitch: 40, yaw: 0 }, carry: { pitch: 0, yaw: 90 } },
  laptop: { use: { pitch: 0, yaw: 90 }, carry: { pitch: 0, yaw: 90 } },
  box: { use: { pitch: 0, yaw: 0 }, carry: { pitch: 0, yaw: 0 } },
  camera: { use: { pitch: 0, yaw: 0 }, carry: { pitch: 0, yaw: 0 } },
  cup: { use: { pitch: 0, yaw: 0 }, carry: { pitch: 0, yaw: 0 } },
  // Built along +Z (see gen_held_props.py): a -90° pitch stands it upright.
  bowl: { use: { pitch: -90, yaw: 0 }, carry: { pitch: -90, yaw: 0 } },
  mic: { use: { pitch: -25, yaw: 0 }, carry: { pitch: 0, yaw: 0 } },
  paddle: { use: { pitch: 0, yaw: 0 }, carry: { pitch: 0, yaw: 0 } },
}

const CARRY_CLIPS = new Set<string>(['walk', 'carry_walk', 'idle', 'think', 'elevator_wait', 'listen', 'stand_talk_a', 'stand_talk_b', 'wave'])

/** The body-frame orientation for `kind` in `clip`, or null for an unknown kind. */
export function heldPropOrientation(kind: string | null, clip: string): HeldPropOrient | null {
  if (!kind || !isHeldPropKind(kind)) return null
  const o = HELD_PROP_ORIENT[kind]
  return CARRY_CLIPS.has(clip) ? o.carry : o.use
}

function getDefaultLoader(): GLTFLoader {
  if (!defaultLoader) {
    defaultLoader = new GLTFLoader()
    defaultLoader.setMeshoptDecoder(MeshoptDecoder)
  }
  return defaultLoader
}

export function heldPropAssetUrl(kind: string, baseUrl: string = import.meta.env.BASE_URL): string | null {
  const relPath = HELD_PROP_MODELS[kind as HeldPropKind]
  if (!relPath) return null
  const cleanBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return `${cleanBase}assets/${relPath}`
}

export function isHeldPropKind(kind: string): kind is HeldPropKind {
  return Object.prototype.hasOwnProperty.call(HELD_PROP_MODELS, kind)
}

/**
 * Determine which held prop (if any) should be attached to `Attach_HandR`.
 * Reading shows the paper and a call shows the phone, whatever was carried in.
 * Otherwise `laptop`, `document` and `phone` are hidden at the other desk clips
 * (typing, napping) so the carried item does not clip through the desk.
 */
export function resolveHeldProp(
  poseOrClip: string,
  carrying: string | null | undefined,
  seated: boolean,
): string | null {
  if (poseOrClip === 'play_pingpong' || poseOrClip === 'pingpong') return 'paddle'
  if (poseOrClip === 'karaoke') return 'mic'
  if (poseOrClip === 'coffee' || poseOrClip === 'coffee_drink' || poseOrClip === 'drink') return 'cup'
  if (poseOrClip === 'tea') return seated ? null : 'cup'
  // Eating: the bowl is in the left hand and the right hand goes to the mouth empty.
  if (poseOrClip === 'sit_eat' || poseOrClip === 'eat') return null
  // The seated clips that are about a thing in the hand show that thing.
  if (seated && poseOrClip === 'sit_read') return 'document'
  if (seated && poseOrClip === 'sit_phone') return 'phone'

  if (!carrying) return null
  if (SLEEP_CLIPS.has(poseOrClip)) return null
  if (seated && DESK_SURFACE_CLIPS.has(poseOrClip) && DESK_HIDDEN_CARRIED.has(carrying)) {
    return null
  }
  return isHeldPropKind(carrying) ? carrying : null
}

/**
 * The prop in the LEFT hand (`Attach_HandL`), if any: only the lunch bowl.
 * One left-hand prop at most keeps it to one extra draw call per person.
 */
export function resolveOffHandProp(poseOrClip: string, seated: boolean): HeldPropKind | null {
  return seated && (poseOrClip === 'sit_eat' || poseOrClip === 'eat') ? 'bowl' : null
}

/** Load and cache a held-prop GLB scene by kind. */
export async function loadHeldProp(kind: string, deps?: HeldPropDeps): Promise<THREE.Object3D | null> {
  const url = heldPropAssetUrl(kind, deps?.baseUrl)
  if (!url) return null

  const cached = propSceneCache.get(kind)
  if (cached) return cached

  const existing = propPromiseCache.get(kind)
  if (existing) return existing

  const loader = deps?.loader ?? getDefaultLoader()
  const promise = loader
    .loadAsync(url)
    .then((gltf) => {
      const root = gltf.scene
      root.name = `held_${kind}`
      propSceneCache.set(kind, root)
      failedKinds.delete(kind)
      return root
    })
    .catch((err: unknown) => {
      propPromiseCache.delete(kind)
      if (!failedKinds.has(kind)) {
        failedKinds.add(kind)
        console.warn(`[props] Failed to load held prop "${kind}" from "${url}"`, err)
      }
      throw err
    })

  propPromiseCache.set(kind, promise)
  return promise
}

export async function preloadHeldProps(deps?: HeldPropDeps): Promise<void> {
  const kinds = Object.keys(HELD_PROP_MODELS) as HeldPropKind[]
  await Promise.allSettled(kinds.map((kind) => loadHeldProp(kind, deps)))
}

export function getCachedHeldProp(kind: string): THREE.Object3D | null {
  return propSceneCache.get(kind) ?? null
}

export function registerHeldPropModel(kind: string, model: THREE.Object3D): void {
  propSceneCache.set(kind, model)
  failedKinds.delete(kind)
}

export function clearHeldPropCache(): void {
  propPromiseCache.clear()
  propSceneCache.clear()
  failedKinds.clear()
}

function getManagedChildren(propRoot: THREE.Object3D): Map<string, THREE.Object3D> {
  let map = propRoot.userData.__heldPropChildren as Map<string, THREE.Object3D> | undefined
  if (!map) {
    map = new Map<string, THREE.Object3D>()
    propRoot.userData.__heldPropChildren = map
  }
  return map
}

function hasUnmanagedChild(propRoot: THREE.Object3D): boolean {
  for (const child of propRoot.children) {
    if (!child.userData.__heldPropKind) return true
  }
  return false
}

/** Moves a prop already placed in the right hand to between the hands, as far as they are together. */
function holdWithBoth(propRoot: THREE.Object3D, grip: TwoHandGrip, offHand: THREE.Object3D): void {
  offHand.updateWorldMatrix(true, false)
  tmpOffHand.setFromMatrixPosition(offHand.matrixWorld).applyMatrix4(tmpInvParent)
  const apart = tmpOffHand.distanceTo(propRoot.position) / Math.max(1e-3, propRoot.scale.x)
  const k = Math.max(0, Math.min(1, (TWO_HANDS.far - apart) / (TWO_HANDS.far - TWO_HANDS.near)))
  if (k === 0) return
  const weight = k * k * (3 - 2 * k)
  tmpEuler.set(grip.pitch * DEG, grip.yaw * DEG, 0, 'YXZ')
  tmpQuat.setFromEuler(tmpEuler)
  tmpGrip.set(...grip.offset).multiply(propRoot.scale).applyQuaternion(tmpQuat)
  tmpGrip.addScaledVector(tmpOffHand, 0.5).addScaledVector(propRoot.position, 0.5)
  propRoot.position.lerp(tmpGrip, weight)
  propRoot.quaternion.slerp(tmpQuat, weight)
}

/**
 * Sync `propRoot` to follow `boneHandR`'s world transform and show the mesh for `kind`.
 * With `orient`, only the grip position (and scale) follows the hand; the
 * rotation is `orient` in the parent's frame (the character wrapper, which
 * carries the body's yaw). With `orient.both` and `offHand` it moves between the
 * two hands as they come together. Returns `true` when `propRoot` is visible.
 */
export function syncHeldProp(
  propRoot: THREE.Object3D,
  kind: string | null,
  boneHandR: THREE.Object3D | null,
  deps?: HeldPropDeps,
  orient?: HeldPropOrient | null,
  offHand?: THREE.Object3D | null,
): boolean {
  if (!kind || !boneHandR) {
    propRoot.visible = false
    propRoot.userData.heldKind = null
    return false
  }

  boneHandR.updateWorldMatrix(true, false)
  if (propRoot.parent) {
    propRoot.parent.updateWorldMatrix(true, false)
    tmpInvParent.copy(propRoot.parent.matrixWorld).invert()
    tmpLocalMat.multiplyMatrices(tmpInvParent, boneHandR.matrixWorld)
    tmpLocalMat.decompose(propRoot.position, propRoot.quaternion, propRoot.scale)
  } else {
    boneHandR.matrixWorld.decompose(propRoot.position, propRoot.quaternion, propRoot.scale)
  }
  if (orient) {
    tmpEuler.set(orient.pitch * DEG, orient.yaw * DEG, 0, 'YXZ')
    propRoot.quaternion.copy(tmpQuat.setFromEuler(tmpEuler))
    if (orient.both && offHand && propRoot.parent) holdWithBoth(propRoot, orient.both, offHand)
  }
  propRoot.updateMatrixWorld(true)

  const managed = getManagedChildren(propRoot)
  for (const [k, child] of managed) {
    child.visible = k === kind
  }

  let activeChild = managed.get(kind)
  if (!activeChild) {
    const cached = propSceneCache.get(kind)
    if (cached) {
      activeChild = cached.clone(true)
      activeChild.userData.__heldPropKind = kind
      activeChild.visible = true
      managed.set(kind, activeChild)
      propRoot.add(activeChild)
    } else if (!failedKinds.has(kind)) {
      void loadHeldProp(kind, deps).catch(() => {})
    }
  }

  propRoot.userData.heldKind = kind
  propRoot.visible = Boolean(activeChild) || hasUnmanagedChild(propRoot)
  return propRoot.visible
}
