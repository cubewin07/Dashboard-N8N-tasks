import { useEffect, useMemo, useRef, type MutableRefObject } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { AppearanceV1 } from '@/domain/appearance'
import type { EmployeeId } from '@/domain/primitives'
import { useSavedAppearance } from '@/office/appearanceStore'
import { hashString } from '@/scene/director/rng'
import { getLoadProgress, subscribeModels } from '@/scene/render/assets/modelStore'
import { CapsulePeople } from '@/scene/render/CapsulePeople'
import { headLead } from '@/scene/render/locomotion'
import { SCENE_PALETTE } from '@/scene/render/palette'
import type { PersonVisualInput, PersonVisualSystem } from '@/scene/render/PersonVisual'
import { hashAppearance, migrateAppearance } from './appearance'
import {
  CLIP_META,
  loadAnimLibrary,
  resolveActionClip,
  type ActionClipResolution,
  type AnimLibraryDeps,
} from './animLibrary'
import {
  assembleCharacter,
  type AssembleCharacterInput,
  type AssembledCharacter,
  type BodyInputObject,
  type WardrobePartInput,
} from './assemble'
import { effectiveLimits, mapBodySliders, type WardrobeLimitMeta } from './bodyMap'
import { DEFAULT_CATALOG, getCatalogItem, type Catalog, type CatalogItem } from './catalog'
import {
  applyFaceCells,
  createBlinkState,
  createBrowState,
  createMouthState,
  mouthModeForClip,
  stepBlink,
  stepBrows,
  stepMouth,
  type BlinkState,
  type EyeState,
  type BrowState,
  type MouthState,
} from './faceAnim'
import { generateAppearance } from './generate'
import { CharacterLodScheduler } from './lod'
import {
  bearing,
  clipStartPhase,
  CONVERSATION_VIEW_RAD,
  createFidgetState,
  crossfadeSeconds,
  type FidgetState,
  gazePoseWeight,
  gazeScore,
  GAZE_VIEW_RAD,
  gazeTurn,
  holdLocomotion,
  inConversation,
  loopRate,
  stepFidget,
  stepTurnWeight,
  isSeatedClip,
  sitFootWeight,
  sitLeanAt,
  TURN_STEP_TIME_SCALE,
  WALK_CLIP_SPEED_MPS,
  walkTimeScale,
} from './motion'
import {
  loadBodyMeta,
  loadBodyPart,
  loadWardrobeMeta,
  loadWardrobePart,
  preloadCatalogParts,
  type BodyMeta,
  type CharacterBase,
  type PartLoaderDeps,
  type WardrobeMeta,
} from './partLoader'
import {
  heldPropOrientation,
  preloadHeldProps,
  resolveHeldProp,
  resolveOffHandProp,
  syncHeldProp,
  type HeldPropDeps,
} from './props'

export type CharacterRenderMode = 'capsule' | 'full'

/** Resolve `VITE_CHARACTERS` feature flag (`'capsule'` or default `'full'`). */
export function resolveCharacterMode(
  modeFlag: string | undefined = import.meta.env.VITE_CHARACTERS as string | undefined,
): CharacterRenderMode {
  return modeFlag?.trim().toLowerCase() === 'capsule' ? 'capsule' : 'full'
}

export interface CharacterDebugSnapshot {
  assembled: number
  /** Cumulative finished assemblies (a saved look re-assembles that one character once). */
  assemblies: number
  total: number
  queued: number
  failed: number
  cacheSize: number
  mixersPerSec: number
  avgAssemblyMs: number
}

export interface CharacterPeopleDeps {
  catalog?: Catalog
  partLoaderDeps?: PartLoaderDeps
  animLoaderDeps?: AnimLibraryDeps
  propDeps?: HeldPropDeps
  assembleFn?: (input: AssembleCharacterInput) => AssembledCharacter
  loadAnimFn?: () => Promise<Map<string, THREE.AnimationClip>>
  loadBodyPartFn?: (base: CharacterBase) => Promise<THREE.Object3D | BodyInputObject>
  loadBodyMetaFn?: () => Promise<BodyMeta>
  loadWardrobePartFn?: (pathOrId: string, base: CharacterBase) => Promise<THREE.Object3D | THREE.BufferGeometry>
  loadWardrobeMetaFn?: (idOrPath: string) => Promise<WardrobeMeta>
  preloadFn?: () => Promise<unknown>
  onAssemblyUpdate?: () => void
  deferUntilAssetsSettled?: boolean
  maxAssembliesPerFrame?: number
  capacity?: number
  logger?: Pick<Console, 'error' | 'warn'>
}

interface CharacterSlot {
  id: EmployeeId
  seed: number
  desiredAppearance: AppearanceV1
  desiredHash: string
  hasCustomAppearance: boolean
  hasResolvedName: boolean
  assembled: AssembledCharacter | null
  assembledHash: string | null
  heightScale: number
  assembling: boolean
  assemblingHash: string | null
  failed: boolean
  wrapper: THREE.Group
  propRoot: THREE.Group
  /** Follows the left hand (the lunch bowl). */
  propRootL: THREE.Group
  mixer: THREE.AnimationMixer | null
  actions: Map<string, THREE.AnimationAction>
  currentClip: string | null
  currentAction: THREE.AnimationAction | null
  oneShotClip: string | null
  /** The one-shot has played to the end; hold the fallback until the pose changes. */
  oneShotDone: boolean
  /** P12: eased seat / mattress offset, so sitting down never pops. */
  seatY: number
  /** False until the assembled body has been placed once (then the seat offset eases). */
  seatPlaced: boolean
  /** P12: still showing the walk cycle while the body slides to a stop. */
  locoHold: boolean
  /** P12: neck bone for the procedural head lead (null until assembled / missing). */
  headBone: THREE.Bone | null
  /** The neck as the clips left it, before the head lead and glances turned it. */
  neckPose: THREE.Quaternion
  /** P12: eased head turn (rad). */
  headTurn: number
  /** Write the pose on the next step even at stepDt 0 (new clip or body while paused). */
  needsPose: boolean
  /** P12: who this person is looking at (null = looking away / nobody). */
  gazeId: EmployeeId | null
  /** Index of `gazeId` in the last inputs (re-checked by id every frame). */
  gazeIndex: number
  /** Seconds left in the current look / look-away phase. */
  gazeTimer: number
  /** Neck turn toward the gaze target (rad), and its eased value. */
  gazeTarget: number
  gazeEased: number
  /** P12-T11: occasional small actions during long idles and seated work. */
  fidget: FidgetState
  /** P12-T14: the pose turn steps may blend into ('fidget' / 'holding' = none). */
  turnBase: string
  /** P12-T14: weight of the in-place steps while turning, and their action. */
  turnStep: number
  turnAction: THREE.AnimationAction | null
  turnPlaying: boolean
  /** P12-T15: spine bone and the pose the clip left on it (see `neckPose`). */
  spineBone: THREE.Bone | null
  spinePose: THREE.Quaternion
  /** P12-T15: seconds into / length of the current sit-down or get-up (0 = none). */
  sitLeanT: number
  sitLeanTotal: number
  /** P12-T15: foot and toe bones with their standing height, and the lift that keeps them on the floor. */
  feet: { bone: THREE.Bone; restY: number }[]
  footLift: number
  blink: BlinkState
  lastEyeState: EyeState | null
  /** P12: talking / singing / reacting mouth, and the cell last written (null = own). */
  mouth: MouthState
  lastMouthCell: string | null
  /** P12-T12: brow raises while talking, celebrating, frowning; last lift written. */
  brows: BrowState
  lastBrowLift: number
  fade: number
  sat: number
  ring: number
  lastSeenFrame: number
  lastX: number
  lastY: number
  lastZ: number
  lastTop: number
  lastFade: number
  disposed: boolean
}

interface MixerRateSample {
  dt: number
  updates: number
}

const DEFAULT_CAPACITY = 256
const DEFAULT_MAX_ASSEMBLIES_PER_FRAME = 2
const PICK_RADIUS = 0.3
const CAPSULE_FALLBACK_TOP = 1.51
const RIG_DEFAULT_TOP = 1.72

const FLAT_QUAT = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0))
const TMP_MATRIX = new THREE.Matrix4()
const TMP_POS = new THREE.Vector3()
const TMP_SCALE = new THREE.Vector3()
const TMP_SPHERE = new THREE.Sphere()
const TMP_PROJ_SCREEN = new THREE.Matrix4()
const TMP_FRUSTUM = new THREE.Frustum()
const TMP_SEG_A = new THREE.Vector3()
const TMP_SEG_B = new THREE.Vector3()
const TMP_SEG_CLOSEST = new THREE.Vector3()
const TMP_HEAD_WORLD = new THREE.Vector3()
const TMP_PARENT_QUAT = new THREE.Quaternion()
const TMP_TURN_QUAT = new THREE.Quaternion()
const TMP_UP = new THREE.Vector3()
const TMP_BODY_QUAT = new THREE.Quaternion()
const TMP_FOOT = new THREE.Vector3()
/** P12-T16: camera distance (m) at which a body gets / loses its rounded copy, and how many may have one. */
const ROUND_ENTER_M = 14
const ROUND_EXIT_M = 18
const ROUND_MAX_PEOPLE = 12
/** Frames between builds: one takes a few ms, so a crowd coming into view is spread out. */
const ROUND_EVERY_FRAMES = 3
const FOOT_BONES = ['LeftFoot', 'RightFoot', 'LeftToeBase', 'RightToeBase'] as const

function checkFailPattern(pattern: string | null, target: string): void {
  if (pattern && target.includes(pattern)) {
    throw new Error(`Simulated asset load failure matching "${pattern}" on "${target}"`)
  }
}

function collectDesiredWardrobeItems(
  appearance: AppearanceV1,
  catalog: Catalog,
): CatalogItem[] {
  const candidates: Array<{ slot: string; id: string }> = []
  if (appearance.hair.item) candidates.push({ slot: 'hair', id: appearance.hair.item })
  if (appearance.face.facialHair) {
    candidates.push({ slot: 'facial_hair', id: appearance.face.facialHair })
  }
  if (appearance.outfit.fullbody) {
    candidates.push({ slot: 'fullbody', id: appearance.outfit.fullbody })
  }
  if (appearance.outfit.outer) candidates.push({ slot: 'outer', id: appearance.outfit.outer })
  if (appearance.outfit.top) candidates.push({ slot: 'top', id: appearance.outfit.top })
  if (appearance.outfit.bottom) candidates.push({ slot: 'bottom', id: appearance.outfit.bottom })
  if (appearance.outfit.shoes) candidates.push({ slot: 'shoes', id: appearance.outfit.shoes })
  for (const [slot, id] of Object.entries(appearance.accessories)) {
    if (id) candidates.push({ slot, id })
  }

  const resolved: CatalogItem[] = []
  const hiddenSlots = new Set<string>()

  for (const entry of candidates) {
    const item = getCatalogItem(catalog, entry.id)
    if (!item) continue
    resolved.push(item)
    for (const h of item.hides) {
      hiddenSlots.add(h)
    }
  }

  const visible = resolved.filter((item) => !hiddenSlots.has(item.slot))
  // `requires` is any-of: an outer layer with nothing under it is not rendered.
  const presentSlots = new Set<string>(visible.map((item) => item.slot))
  return visible.filter(
    (item) => !item.requires || item.requires.length === 0 || item.requires.some((s) => presentSlots.has(s)),
  )
}

/** Hair file to load: the hat-cut variant when a worn item clips the crown (`hairClip: 'crown'`). */
export function resolveHairModelPath(
  item: CatalogItem,
  meta: WardrobeMeta,
  wornMetas: ReadonlyArray<WardrobeMeta | undefined>,
  defaultPath: string,
): string {
  if (item.slot !== 'hair' || !meta.hatcut) return defaultPath
  const clipped = wornMetas.some((m) => m !== undefined && m !== meta && m.hairClip === 'crown')
  return clipped ? meta.hatcut : defaultPath
}

/**
 * Full 3D articulated character renderer implementing `PersonVisualSystem`
 * with capsule fallback per person, ≤2 assemblies/frame queueing,
 * staggered 30/15/5/0 Hz mixer LOD, frustum culling, and geometry disposal.
 */
export class CharacterPeople implements PersonVisualSystem {
  readonly object = new THREE.Group()

  private readonly catalog: Catalog
  private readonly deps: CharacterPeopleDeps
  private readonly assembleFn: (input: AssembleCharacterInput) => AssembledCharacter
  private readonly maxAssembliesPerFrame: number
  private readonly logger: Pick<Console, 'error' | 'warn'>

  private readonly fallbackCapsules: CapsulePeople
  private readonly fallbackInputs: PersonVisualInput[] = []
  private readonly fallbackIndexById = new Map<EmployeeId, number>()

  private readonly ringMesh: THREE.InstancedMesh
  private readonly capacity: number

  private readonly slots = new Map<EmployeeId, CharacterSlot>()
  private readonly assemblyQueue: EmployeeId[] = []
  private readonly queuedSet = new Set<EmployeeId>()
  private readonly loggedErrorIds = new Set<EmployeeId>()
  private readonly employeeNames = new Map<EmployeeId, string>()

  private readonly lodScheduler = new CharacterLodScheduler()
  /** P12-T16: the bodies drawn rounded, and the frame the last one was built. */
  private readonly roundedBodies = new Set<AssembledCharacter>()
  private lastRoundedFrame = -ROUND_EVERY_FRAMES
  private readonly mixerRateSamples: MixerRateSample[] = []
  private mixerWindowDt = 0
  private mixerWindowUpdates = 0

  private readonly lastIds: EmployeeId[] = []
  private readonly lastPx: Float32Array
  private readonly lastPy: Float32Array
  private readonly lastPz: Float32Array
  private readonly lastTop: Float32Array
  private readonly lastFade: Float32Array
  private lastCount = 0

  private animClips: Map<string, THREE.AnimationClip> | null = null
  private readonly fidgetDuration = (clip: string): number =>
    this.animClips?.get(clip)?.duration ?? CLIP_META[clip]?.duration ?? 2.5
  private animLoadPromise: Promise<Map<string, THREE.AnimationClip>> | null = null
  private unsubscribeModels: (() => void) | null = null
  private assetsGateOpen = false
  private preloaded = false
  private disposed = false

  private camera: THREE.Camera | null = null
  private focusedFloorIndex: number | null = null
  private failUrlPattern: string | null = null
  private motion = 1
  private time = 0
  private frame = 0
  private totalDisposedCount = 0
  private totalAssemblyMs = 0
  private totalAssemblyCount = 0
  private assembliesDone = 0
  private inFlightCount = 0

  constructor(deps: CharacterPeopleDeps = {}) {
    this.object.name = 'character-people'
    this.deps = deps
    this.catalog = deps.catalog ?? DEFAULT_CATALOG
    this.assembleFn = deps.assembleFn ?? assembleCharacter
    this.maxAssembliesPerFrame = Math.max(
      1,
      deps.maxAssembliesPerFrame ?? DEFAULT_MAX_ASSEMBLIES_PER_FRAME,
    )
    this.logger = deps.logger ?? console
    this.capacity = deps.capacity ?? DEFAULT_CAPACITY
    this.assetsGateOpen = !deps.deferUntilAssetsSettled || getLoadProgress().settled

    this.fallbackCapsules = new CapsulePeople(this.capacity)
    this.object.add(this.fallbackCapsules.object)

    const ringGeometry = new THREE.RingGeometry(0.34, 0.44, 28)
    const ringMaterial = new THREE.MeshBasicMaterial({ toneMapped: false })
    this.ringMesh = new THREE.InstancedMesh(ringGeometry, ringMaterial, this.capacity)
    this.ringMesh.name = 'character-rings'
    this.ringMesh.count = 0
    this.ringMesh.frustumCulled = false
    this.ringMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.ringMesh.setColorAt(0, new THREE.Color(1, 1, 1))
    this.ringMesh.instanceColor!.setUsage(THREE.DynamicDrawUsage)
    this.ringMesh.raycast = () => {}
    this.object.add(this.ringMesh)


    this.lastPx = new Float32Array(this.capacity)
    this.lastPy = new Float32Array(this.capacity)
    this.lastPz = new Float32Array(this.capacity)
    this.lastTop = new Float32Array(this.capacity)
    this.lastFade = new Float32Array(this.capacity)
  }

  setCamera(camera: THREE.Camera | null): void {
    this.camera = camera
  }

  setFocusedFloorIndex(floorIndex: number | null): void {
    this.focusedFloorIndex = floorIndex
  }

  setEmployeeNames(names: ReadonlyMap<EmployeeId, string>): void {
    for (const [id, name] of names) {
      const prev = this.employeeNames.get(id)
      if (prev === name) continue
      this.employeeNames.set(id, name)
      const slot = this.slots.get(id)
      if (slot && !slot.hasCustomAppearance && !slot.hasResolvedName) {
        const regenerated = generateAppearance(id, this.catalog, { name })
        slot.desiredAppearance = regenerated
        slot.desiredHash = hashAppearance(regenerated)
        slot.hasResolvedName = true
        if (slot.assembledHash !== slot.desiredHash && !slot.failed) {
          this.enqueue(id)
        }
      }
    }
  }

  setAppearance(employeeId: EmployeeId, doc: unknown): AppearanceV1 {
    const migrated = migrateAppearance(doc, this.catalog)
    const nextHash = hashAppearance(migrated)
    let slot = this.slots.get(employeeId)
    if (!slot) {
      slot = this.createSlot(employeeId, migrated, nextHash, true)
      this.slots.set(employeeId, slot)
    } else {
      slot.desiredAppearance = migrated
      slot.desiredHash = nextHash
      slot.hasCustomAppearance = true
      slot.failed = false
      this.loggedErrorIds.delete(employeeId)
    }

    if (slot.assembledHash !== nextHash) {
      this.enqueue(employeeId)
    }
    this.deps.onAssemblyUpdate?.()
    return migrated
  }

  setFailUrlForTest(pattern: string | null): void {
    this.failUrlPattern = pattern
  }

  get canProcessQueue(): boolean {
    return this.assetsGateOpen
  }

  get disposeCount(): number {
    return this.totalDisposedCount
  }

  getDebugSnapshot(): CharacterDebugSnapshot {
    let assembled = 0
    let failed = 0
    for (const slot of this.slots.values()) {
      if (slot.failed) failed += 1
      if (slot.assembled && !slot.failed) assembled += 1
    }
    const mixersPerSec =
      this.mixerWindowDt > 0
        ? Math.round((this.mixerWindowUpdates / this.mixerWindowDt) * 10) / 10
        : 0

    const avgAssemblyMs =
      this.totalAssemblyCount > 0
        ? Math.round((this.totalAssemblyMs / this.totalAssemblyCount) * 100) / 100
        : 0

    return {
      assembled,
      assemblies: this.assembliesDone,
      total: this.lastCount > 0 ? this.lastCount : this.slots.size,
      queued: this.assemblyQueue.length + this.inFlightCount,
      failed,
      cacheSize: assembled,
      mixersPerSec,
      avgAssemblyMs,
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.motion = reduced ? 0 : 1
    this.fallbackCapsules.setReducedMotion(reduced)
  }

  /**
   * `dt` is real time (fades and selection rings keep easing while the office
   * is paused); `animDt` is animation time, 0 while paused so poses freeze.
   */
  sync(inputs: readonly PersonVisualInput[], count: number, dt: number, animDt: number = dt): void {
    if (this.disposed) return

    this.ensurePreloaded()

    const n = Math.min(count, this.capacity)
    this.frame += 1
    this.time += animDt
    this.lodScheduler.beginFrame()

    const fadeStep = dt > 0 ? 1 - Math.exp(-9 * dt) : 1

    let hasFrustum = false
    if (this.camera) {
      this.camera.updateMatrixWorld()
      TMP_PROJ_SCREEN.multiplyMatrices(
        this.camera.projectionMatrix,
        this.camera.matrixWorldInverse,
      )
      TMP_FRUSTUM.setFromProjectionMatrix(TMP_PROJ_SCREEN)
      hasFrustum = true
    }

    let fallbackCount = 0
    let ringCount = 0
    this.fallbackIndexById.clear()

    for (let i = 0; i < n; i += 1) {
      const p = inputs[i]!
      let slot = this.slots.get(p.id)
      if (!slot) {
        const name = this.employeeNames.get(p.id)
        const appearance = generateAppearance(p.id, this.catalog, { name })
        slot = this.createSlot(p.id, appearance, hashAppearance(appearance), false)
        slot.hasResolvedName = name !== undefined
        slot.fade = p.opacity
        slot.sat = p.saturation
        this.slots.set(p.id, slot)
      }
      slot.lastSeenFrame = this.frame

      if (slot.assembledHash !== slot.desiredHash && !slot.failed) {
        this.enqueue(p.id)
      }

      slot.fade += (p.opacity - slot.fade) * fadeStep
      const fade = slot.fade < 0.02 ? 0 : slot.fade > 0.98 ? 1 : slot.fade
      slot.sat += (p.saturation - slot.sat) * fadeStep

      this.lastIds[i] = p.id
      this.lastPx[i] = p.x
      this.lastPy[i] = p.y
      this.lastPz[i] = p.z
      this.lastFade[i] = fade

      const assembled = slot.assembled
      if (!assembled || slot.failed) {
        slot.wrapper.visible = false
        this.fallbackInputs[fallbackCount] = p
        this.fallbackIndexById.set(p.id, fallbackCount)
        fallbackCount += 1
        this.lastTop[i] = CAPSULE_FALLBACK_TOP
        continue
      }

      const scale = slot.heightScale
      const groundSpeed = p.moveSpeed ?? p.speed01 * WALK_CLIP_SPEED_MPS
      let resolution = resolveActionClip(p.pose, {
        carrying: p.carrying,
        speed: p.moveSpeed,
        speed01: p.speed01,
        personSeed: slot.seed,
        heightScale: scale,
        seated: p.seated,
      })
      // The director stops dead; the body still slides a few centimetres. Keep the
      // feet stepping until it has (hysteresis, so it never flickers).
      slot.locoHold = holdLocomotion(resolution.clip, p.seated, groundSpeed, slot.locoHold)
      if (slot.locoHold) {
        resolution = resolveActionClip('walk', {
          carrying: p.carrying,
          speed: groundSpeed,
          heightScale: scale,
        })
      }
      if (resolution.clip === 'walk' || resolution.clip === 'carry_walk') {
        // Longer legs cover more ground per stride, so they step less often.
        resolution.timeScale = walkTimeScale(groundSpeed / scale)
      } else if (resolution.loop) {
        resolution.timeScale *= loopRate(slot.seed, resolution.clip)
      }
      // P12-T11: now and then a small fidget stands in for a long idle or seated loop
      // (renderer only, like the glances; the seat height stays the base pose's).
      // Nobody fidgets with something showing in their hands (it would fly up with
      // the arm); a laptop put down on the desk does not count.
      const fidgetBase =
        resolveHeldProp(resolution.clip, p.carrying, p.seated) !== null ? 'holding' : resolution.clip
      const fidget = stepFidget(slot.fidget, slot.seed, fidgetBase, animDt, this.motion, this.fidgetDuration)
      if (fidget !== null) {
        resolution.clip = fidget
        resolution.loop = false
        resolution.timeScale = 1
        resolution.oneShotPrev = false
      }
      slot.turnBase = fidget !== null ? 'fidget' : fidgetBase

      // Sitting down / lying down: ease the seat offset instead of snapping.
      slot.seatY =
        !slot.seatPlaced || fade === 0 || dt <= 0
          ? resolution.seatOffsetY
          : slot.seatY + (resolution.seatOffsetY - slot.seatY) * (1 - Math.exp(-10 * dt))
      slot.seatPlaced = true
      slot.wrapper.position.set(p.x, p.y + slot.seatY + slot.footLift, p.z)
      // Yaw first, then lean forward (X) and bank into the turn (Z), pivoting at the feet.
      slot.wrapper.rotation.set((p.lean ?? 0) * this.motion, p.yaw, (p.bank ?? 0) * this.motion, 'YXZ')
      slot.wrapper.scale.setScalar(scale)

      if (fade === 0) {
        slot.wrapper.visible = false
        this.dropRounding(assembled)
        this.lodScheduler.step(
          p.id,
          { distance: Infinity, opacity: 0, inFrustum: false, visible: false },
          animDt,
        )
        this.lastTop[i] = RIG_DEFAULT_TOP * scale
        continue
      }

      let distance = 10
      let inFrustum = true
      if (hasFrustum && this.camera) {
        TMP_POS.set(p.x, p.y + 0.9 * scale, p.z)
        distance = this.camera.position.distanceTo(TMP_POS)
        TMP_SPHERE.set(TMP_POS, 1.2 * scale)
        inFrustum = TMP_FRUSTUM.intersectsSphere(TMP_SPHERE)
      }

      const onFocusedFloor =
        this.focusedFloorIndex === null || p.floorIndex === this.focusedFloorIndex

      // Animation time (0 while the office is paused, so poses freeze); fades,
      // rings and heading keep easing on real time.
      const lodStep = this.lodScheduler.step(
        p.id,
        {
          distance,
          opacity: fade,
          inFrustum,
          visible: true,
          onFocusedFloor,
          followed: p.followed,
          selected: p.selected,
          moving: resolution.clip === 'walk' || resolution.clip === 'carry_walk',
        },
        animDt,
      )

      slot.wrapper.visible = lodStep.visible
      if (lodStep.visible) {
        this.updateGaze(slot, p, i, inputs, n, resolution.clip, groundSpeed, animDt)
        setFadeSat(assembled, fade, slot.sat)
        this.updateRounding(assembled, distance, p.followed || p.selected)
        this.applyAnimation(slot, assembled, p, resolution, lodStep.shouldUpdate ? lodStep.stepDt : 0, animDt <= 0)
      } else if (distance > ROUND_EXIT_M || this.roundedBodies.size >= ROUND_MAX_PEOPLE) {
        this.dropRounding(assembled)
      }

      const ringTarget = p.followed ? 1.15 : p.selected ? 1 : p.hovered ? 0.85 : 0
      slot.ring += (ringTarget - slot.ring) * (dt > 0 ? 1 - Math.exp(-16 * dt) : 1)
      if (lodStep.visible && slot.ring > 0.02) {
        const pulse = p.followed ? 1 + Math.sin(this.time * 4) * 0.06 * this.motion : 1
        TMP_POS.set(p.x, p.y + 0.035, p.z)
        TMP_SCALE.setScalar(slot.ring * pulse)
        TMP_MATRIX.compose(TMP_POS, FLAT_QUAT, TMP_SCALE)
        this.ringMesh.setMatrixAt(ringCount, TMP_MATRIX)
        this.ringMesh.setColorAt(
          ringCount,
          p.followed
            ? SCENE_PALETTE.people.ringFollowed
            : p.selected
              ? SCENE_PALETTE.people.ringSelected
              : SCENE_PALETTE.people.ringHover,
        )
        ringCount += 1
      }

      this.lastTop[i] = computeRigTop(slot, assembled, resolution.clip, scale)
      slot.lastX = p.x
      slot.lastY = p.y
      slot.lastZ = p.z
      slot.lastTop = this.lastTop[i]!
      slot.lastFade = fade
    }

    this.lastCount = n
    this.lastIds.length = n

    this.fallbackCapsules.sync(this.fallbackInputs, fallbackCount, dt, animDt)

    this.ringMesh.count = ringCount
    if (ringCount > 0) {
      this.ringMesh.instanceMatrix.needsUpdate = true
      if (this.ringMesh.instanceColor) this.ringMesh.instanceColor.needsUpdate = true
    }

    this.recordMixerRate(animDt, this.lodScheduler.updatesThisFrame)
    this.processQueue()

    if (this.frame % 120 === 0) {
      this.pruneStaleSlots()
    }
  }

  pick(ray: THREE.Ray): EmployeeId | null {
    let best: EmployeeId | null = null
    let bestAlong = Infinity

    for (let i = 0; i < this.lastCount; i += 1) {
      if (this.lastFade[i]! < 0.5) continue
      const id = this.lastIds[i]!
      const fallbackIdx = this.fallbackIndexById.get(id)
      const top = this.lastTop[i]!
      TMP_SEG_A.set(this.lastPx[i]!, this.lastPy[i]! + 0.15, this.lastPz[i]!)
      TMP_SEG_B.set(this.lastPx[i]!, this.lastPy[i]! + Math.max(0.4, top - 0.1), this.lastPz[i]!)
      const d2 = ray.distanceSqToSegment(TMP_SEG_A, TMP_SEG_B, TMP_SEG_CLOSEST)
      if (d2 > PICK_RADIUS * PICK_RADIUS) continue
      if (fallbackIdx === undefined || this.fallbackCapsules) {
        const along = TMP_SEG_CLOSEST.distanceToSquared(ray.origin)
        if (along < bestAlong) {
          bestAlong = along
          best = id
        }
      }
    }

    return best
  }

  headOf(id: EmployeeId, out: THREE.Vector3): boolean {
    return this.headAt(this.lastIds.indexOf(id), out)
  }

  headAt(index: number, out: THREE.Vector3): boolean {
    if (index < 0 || index >= this.lastCount || this.lastFade[index]! < 0.5) {
      return false
    }
    const id = this.lastIds[index]!
    const fallbackIdx = this.fallbackIndexById.get(id)
    if (fallbackIdx !== undefined && this.fallbackCapsules.headAt(fallbackIdx, out)) {
      return true
    }
    out.set(this.lastPx[index]!, this.lastPy[index]! + this.lastTop[index]!, this.lastPz[index]!)
    return true
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    if (this.unsubscribeModels) {
      this.unsubscribeModels()
      this.unsubscribeModels = null
    }

    for (const slot of this.slots.values()) {
      this.disposeSlot(slot)
    }
    this.slots.clear()
    this.assemblyQueue.length = 0
    this.queuedSet.clear()
    this.loggedErrorIds.clear()
    this.lodScheduler.reset()

    this.fallbackCapsules.dispose()
    this.ringMesh.geometry.dispose()
    ;(this.ringMesh.material as THREE.Material).dispose()
    this.ringMesh.dispose()
    this.object.clear()
  }

  private createSlot(
    id: EmployeeId,
    appearance: AppearanceV1,
    hash: string,
    hasCustomAppearance: boolean,
  ): CharacterSlot {
    const wrapper = new THREE.Group()
    wrapper.name = `character-slot-${id}`
    wrapper.visible = false
    const propRoot = new THREE.Group()
    propRoot.name = `character-prop-${id}`
    propRoot.visible = false
    wrapper.add(propRoot)
    const propRootL = new THREE.Group()
    propRootL.name = `character-prop-l-${id}`
    propRootL.visible = false
    wrapper.add(propRootL)
    this.object.add(wrapper)

    return {
      id,
      seed: hashString(id),
      desiredAppearance: appearance,
      desiredHash: hash,
      hasCustomAppearance,
      hasResolvedName: false,
      assembled: null,
      assembledHash: null,
      heightScale: 1,
      assembling: false,
      assemblingHash: null,
      failed: false,
      wrapper,
      propRoot,
      propRootL,
      mixer: null,
      actions: new Map<string, THREE.AnimationAction>(),
      currentClip: null,
      currentAction: null,
      oneShotClip: null,
      oneShotDone: false,
      seatY: 0,
      seatPlaced: false,
      locoHold: false,
      headBone: null,
      neckPose: new THREE.Quaternion(),
      headTurn: 0,
      needsPose: true,
      gazeId: null,
      gazeIndex: -1,
      gazeTimer: 0,
      gazeTarget: 0,
      gazeEased: 0,
      fidget: createFidgetState(hashString(id)),
      turnBase: 'idle',
      turnStep: 0,
      turnAction: null,
      turnPlaying: false,
      spineBone: null,
      spinePose: new THREE.Quaternion(),
      sitLeanT: 0,
      sitLeanTotal: 0,
      feet: [],
      footLift: 0,
      blink: createBlinkState(id),
      mouth: createMouthState(id),
      lastMouthCell: null,
      brows: createBrowState(id),
      lastBrowLift: 0,
      lastEyeState: null,
      fade: 1,
      sat: 1,
      ring: 0,
      lastSeenFrame: this.frame,
      lastX: 0,
      lastY: 0,
      lastZ: 0,
      lastTop: RIG_DEFAULT_TOP,
      lastFade: 1,
      disposed: false,
    }
  }

  private disposeSlot(slot: CharacterSlot): void {
    slot.disposed = true
    this.releaseAssembled(slot)
    slot.wrapper.clear()
    this.object.remove(slot.wrapper)
  }

  private releaseAssembled(slot: CharacterSlot): void {
    if (!slot.assembled) return
    if (slot.mixer) {
      slot.mixer.stopAllAction()
      slot.mixer.uncacheRoot(slot.assembled.mesh)
    }
    slot.wrapper.remove(slot.assembled.mesh)
    this.dropRounding(slot.assembled)
    slot.assembled.dispose()
    slot.assembled = null
    slot.assembledHash = null
    slot.mixer = null
    slot.actions.clear()
    slot.turnAction = null
    slot.turnStep = 0
    slot.turnPlaying = false
    slot.spineBone = null
    slot.sitLeanTotal = 0
    slot.feet = []
    slot.footLift = 0
    slot.currentAction = null
    slot.currentClip = null
    slot.oneShotClip = null
    slot.oneShotDone = false
    slot.lastEyeState = null
    slot.lastMouthCell = null
    slot.lastBrowLift = 0
    slot.headBone = null
    slot.headTurn = 0
    slot.seatPlaced = false
    this.totalDisposedCount += 1
  }

  private enqueue(id: EmployeeId): void {
    if (this.queuedSet.has(id)) return
    const slot = this.slots.get(id)
    if (!slot || slot.assembling) return
    this.queuedSet.add(id)
    this.assemblyQueue.push(id)
  }

  private processQueue(): void {
    if (!this.assetsGateOpen) return
    let started = 0
    while (started < this.maxAssembliesPerFrame && this.assemblyQueue.length > 0) {
      const id = this.assemblyQueue.shift()!
      this.queuedSet.delete(id)
      const slot = this.slots.get(id)
      if (!slot || slot.disposed || slot.failed) continue
      if (slot.assembledHash === slot.desiredHash || slot.assembling) continue

      started += 1
      void this.assembleSlot(slot)
    }
  }

  private ensurePreloaded(): void {
    if (this.preloaded) return
    if (!this.assetsGateOpen) {
      if (getLoadProgress().settled) {
        this.assetsGateOpen = true
      } else if (!this.unsubscribeModels) {
        this.unsubscribeModels = subscribeModels(() => {
          if (this.disposed || !getLoadProgress().settled) return
          if (this.unsubscribeModels) {
            this.unsubscribeModels()
            this.unsubscribeModels = null
          }
          this.assetsGateOpen = true
          this.ensurePreloaded()
          this.deps.onAssemblyUpdate?.()
        })
        return
      } else {
        return
      }
    }
    this.preloaded = true
    void this.ensureAnimClips().catch(() => {})
    if (this.deps.preloadFn) {
      void this.deps.preloadFn().catch(() => {})
      return
    }
    if (
      !this.deps.loadBodyPartFn &&
      !this.deps.loadBodyMetaFn &&
      !this.deps.loadWardrobePartFn &&
      !this.deps.loadWardrobeMetaFn
    ) {
      void this.loadBodyMetaSafe().catch(() => {})
      void this.loadBodyAssetSafe('female').catch(() => {})
      void this.loadBodyAssetSafe('male').catch(() => {})
      void preloadCatalogParts(this.deps.partLoaderDeps).catch(() => {})
      void preloadHeldProps(this.deps.propDeps).catch(() => {})
    }
  }

  private ensureAnimClips(): Promise<Map<string, THREE.AnimationClip>> {
    if (this.animClips) return Promise.resolve(this.animClips)
    if (this.animLoadPromise) return this.animLoadPromise

    const loaderPromise = this.deps.loadAnimFn
      ? this.deps.loadAnimFn()
      : loadAnimLibrary(this.deps.animLoaderDeps).then((data) => data.clips)

    this.animLoadPromise = loaderPromise
      .then((clips) => {
        this.animClips = clips
        return clips
      })
      .catch((err: unknown) => {
        this.animLoadPromise = null
        throw err
      })

    return this.animLoadPromise
  }

  private async loadBodyMetaSafe(): Promise<BodyMeta> {
    checkFailPattern(this.failUrlPattern, 'models/characters/body.meta.json')
    if (this.deps.loadBodyMetaFn) return this.deps.loadBodyMetaFn()
    return loadBodyMeta(this.deps.partLoaderDeps)
  }

  private async loadBodyAssetSafe(base: CharacterBase): Promise<THREE.Object3D | BodyInputObject> {
    checkFailPattern(this.failUrlPattern, `models/characters/body_${base}.glb`)
    if (this.deps.loadBodyPartFn) return this.deps.loadBodyPartFn(base)
    const gltf = await loadBodyPart(base, this.deps.partLoaderDeps)
    return gltf.scene
  }

  private async loadWardrobeMetaSafe(item: CatalogItem): Promise<WardrobeMeta> {
    checkFailPattern(this.failUrlPattern, `models/wardrobe/${item.id}.meta.json`)
    if (this.deps.loadWardrobeMetaFn) return this.deps.loadWardrobeMetaFn(item.id)
    return loadWardrobeMeta(item.id, this.deps.partLoaderDeps)
  }

  private async loadWardrobeAssetSafe(
    base: CharacterBase,
    modelPath: string,
  ): Promise<THREE.Object3D | THREE.BufferGeometry> {
    checkFailPattern(this.failUrlPattern, modelPath)
    if (this.deps.loadWardrobePartFn) {
      return this.deps.loadWardrobePartFn(modelPath, base)
    }
    const gltf = await loadWardrobePart(modelPath, base, this.deps.partLoaderDeps)
    return gltf.scene
  }

  private async assembleSlot(slot: CharacterSlot): Promise<void> {
    const appearance = slot.desiredAppearance
    const targetHash = slot.desiredHash
    const base: CharacterBase = appearance.base

    slot.assembling = true
    slot.assemblingHash = targetHash
    this.inFlightCount += 1

    try {
      const items = collectDesiredWardrobeItems(appearance, this.catalog)

      const [, bodyMeta, bodyAsset, partResults] = await Promise.all([
        this.ensureAnimClips().catch(() => new Map<string, THREE.AnimationClip>()),
        this.loadBodyMetaSafe(),
        this.loadBodyAssetSafe(base),
        Promise.all(
          items.map(async (item): Promise<WardrobePartInput | null> => {
            const meta = await this.loadWardrobeMetaSafe(item)
            const wornMetas = await Promise.all(items.map((it) => this.loadWardrobeMetaSafe(it)))
            const modelPath = resolveHairModelPath(
              item,
              meta,
              wornMetas,
              item.model?.[base] ?? meta.bases[base]?.file ?? `models/wardrobe/${item.id}.glb`,
            )
            const asset = await this.loadWardrobeAssetSafe(base, modelPath)
            return {
              id: item.id,
              slot: item.slot,
              asset,
              meta,
              defaultColors: item.tint?.defaults,
              hides: item.hides,
            }
          }),
        ),
      ])

      if (this.disposed || slot.disposed) return

      const parts = partResults.filter((entry): entry is WardrobePartInput => entry !== null)
      const metasById = new Map<string, WardrobeLimitMeta>()
      for (const p of parts) {
        if (p.meta) {
          metasById.set(p.id, p.meta as WardrobeLimitMeta)
        }
      }
      const limits = effectiveLimits(appearance, this.catalog, metasById)
      const mappedBody = mapBodySliders(appearance.body, limits)

      const tAssembleStart = performance.now()
      const assembled = this.assembleFn({
        appearance,
        body: bodyAsset,
        parts,
        morphWeights: mappedBody.weights,
        heightScale: mappedBody.scale,
        bodyRegions: bodyMeta.regions,
        faceAtlas: this.catalog.faceAtlas,
      })
      this.totalAssemblyMs += performance.now() - tAssembleStart
      this.totalAssemblyCount += 1
      this.assembliesDone += 1

      if (this.disposed || slot.disposed) {
        assembled.dispose()
        return
      }

      // P12: not a shadow caster. The sun's shadow map is cached and only redrawn when
      // the building changes, so a walking person left a frozen shadow behind
      // (`ContactShadows` grounds people instead, every frame).
      assembled.mesh.castShadow = false
      assembled.mesh.receiveShadow = false
      for (const extra of assembled.extraMeshes) {
        extra.castShadow = false
        extra.receiveShadow = false
      }

      this.releaseAssembled(slot)

      slot.assembled = assembled
      slot.assembledHash = targetHash
      slot.heightScale = assembled.heightScale
      slot.failed = false
      slot.mixer = new THREE.AnimationMixer(assembled.mesh)
      slot.needsPose = true
      slot.headBone = findNeckBone(assembled.mesh)
      if (slot.headBone) slot.neckPose.copy(slot.headBone.quaternion)
      slot.spineBone = findBone(assembled.mesh, 'Spine')
      if (slot.spineBone) slot.spinePose.copy(slot.spineBone.quaternion)
      // Still in the rest pose and outside the wrapper: heights above the soles, unscaled.
      slot.feet = FOOT_BONES.flatMap((name) => {
        const bone = findBone(assembled.mesh, name)
        return bone ? [{ bone, restY: bone.getWorldPosition(TMP_FOOT).y }] : []
      })
      slot.wrapper.add(assembled.mesh)

      if (slot.desiredHash !== targetHash) {
        this.enqueue(slot.id)
      }
    } catch (err: unknown) {
      if (this.disposed || slot.disposed) return
      slot.failed = true
      this.releaseAssembled(slot)
      if (!this.loggedErrorIds.has(slot.id)) {
        this.loggedErrorIds.add(slot.id)
        this.logger.error(`[CharacterPeople] Failed to assemble "${slot.id}":`, err)
      }
    } finally {
      slot.assembling = false
      slot.assemblingHash = null
      this.inFlightCount = Math.max(0, this.inFlightCount - 1)
      this.deps.onAssemblyUpdate?.()
    }
  }

  /**
   * P12-T16: people close to the camera (or followed / selected) are drawn with
   * the rounded copy of their body. One is built every few frames.
   */
  private updateRounding(assembled: AssembledCharacter, distance: number, focused: boolean): void {
    if (this.roundedBodies.has(assembled)) {
      if (!focused && distance > ROUND_EXIT_M) this.dropRounding(assembled)
      return
    }
    if (this.frame - this.lastRoundedFrame < ROUND_EVERY_FRAMES || (!focused && distance > ROUND_ENTER_M)) return
    if (this.roundedBodies.size >= (focused ? ROUND_MAX_PEOPLE + 2 : ROUND_MAX_PEOPLE)) return
    assembled.setRounded(true)
    this.lastRoundedFrame = this.frame
    this.roundedBodies.add(assembled)
  }

  private dropRounding(assembled: AssembledCharacter): void {
    if (this.roundedBodies.delete(assembled)) assembled.setRounded(false)
  }

  /**
   * P12-T14: someone turning on the spot steps round: the walk cycle (a shared
   * copy, so it never fights the walk action's own crossfades) is blended in, in
   * place, by how fast the body turns.
   */
  private applyTurnSteps(
    slot: CharacterSlot,
    mixer: THREE.AnimationMixer,
    clips: ReadonlyMap<string, THREE.AnimationClip>,
    input: PersonVisualInput,
    stepDt: number,
  ): void {
    const walking = slot.currentClip === 'walk' || slot.currentClip === 'carry_walk'
    const base = walking || input.seated ? 'walking' : slot.turnBase
    const w = stepTurnWeight(slot.turnStep, input.turnRate ?? 0, base, stepDt, this.motion)
    slot.turnStep = w
    let action = slot.turnAction
    if (w <= 0) {
      if (action && slot.turnPlaying) action.stop()
      slot.turnPlaying = false
      return
    }
    if (!action) {
      const walk = clips.get('walk')
      if (!walk) return
      action = mixer.clipAction(turnStepClip(walk))
      action.setLoop(THREE.LoopRepeat, Infinity)
      slot.turnAction = action
    }
    if (!slot.turnPlaying) {
      action.reset()
      // Start just before a foot leaves the ground, at this person's own side.
      action.time = (slot.seed % 2 === 0 ? 0.05 : 0.55) * action.getClip().duration
      action.play()
      slot.turnPlaying = true
    }
    action.setEffectiveTimeScale(TURN_STEP_TIME_SCALE)
    action.setEffectiveWeight(w)
  }

  private applyAnimation(
    slot: CharacterSlot,
    assembled: AssembledCharacter,
    input: PersonVisualInput,
    resolution: ActionClipResolution,
    /** Seconds to advance the mixer; also 0 on frames this person's update rate skips. */
    stepDt: number,
    paused: boolean,
  ): void {
    const mixer = slot.mixer
    const clips = this.animClips

    if (mixer && clips) {
      const desiredClipName = resolution.clip
      // A missing clip never stands a seated person up.
      let clip = clips.get(desiredClipName) ?? clips.get(input.seated ? 'sit_idle' : 'idle') ?? clips.get('idle')
      if (!clip) {
        const first = clips.values().next()
        clip = first.done ? undefined : first.value
      }

      if (clip) {
        let targetName = clip.name || desiredClipName
        if (!resolution.loop && slot.oneShotClip === targetName && slot.currentAction) {
          // Played once: hold the rest pose until the director asks for something else.
          if (slot.oneShotDone || (!slot.currentAction.isRunning() && resolution.oneShotPrev)) {
            slot.oneShotDone = true
            const fallbackName = input.seated ? 'sit_idle' : 'idle'
            const fallbackClip = clips.get(fallbackName)
            if (fallbackClip) {
              clip = fallbackClip
              targetName = fallbackName
            }
          }
        } else if (resolution.loop) {
          slot.oneShotClip = null
          slot.oneShotDone = false
        }

        let action = slot.actions.get(targetName)
        if (!action) {
          action = mixer.clipAction(clip)
          slot.actions.set(targetName, action)
        }

        // The rest pose after a one-shot loops, whatever the director's pose says.
        const loops = targetName === resolution.clip ? resolution.loop : true
        const effectiveTimeScale = this.motion === 0 ? 0 : resolution.timeScale
        if (slot.currentClip !== targetName) {
          // Paused: a crossfade could not advance, so cut straight to the new pose.
          if (paused) {
            mixer.stopAllAction()
            slot.currentAction = null
            slot.turnPlaying = false
          }
          if (loops) {
            action.setLoop(THREE.LoopRepeat, Infinity)
            action.clampWhenFinished = false
          } else {
            action.setLoop(THREE.LoopOnce, 1)
            action.clampWhenFinished = true
            slot.oneShotClip = targetName
            slot.oneShotDone = false
          }
          action.reset()
          // People do not all breathe, type or step in sync: each starts a loop at
          // their own phase; walk <-> carry_walk keeps the stride going.
          // P12-T15: crossing between seated and standing bends the trunk forward.
          if (!paused && this.motion > 0 && slot.currentClip !== null && isSeatedClip(slot.currentClip) !== isSeatedClip(targetName)) {
            slot.sitLeanTotal = crossfadeSeconds(slot.currentClip, targetName) * 1.2
            slot.sitLeanT = 0
          }
          const previous = slot.currentAction
          action.time = clipStartPhase(
            targetName,
            slot.currentClip,
            previous ? previous.time : 0,
            clip.duration,
            resolution.loop ? slot.seed : null,
          )
          action.enabled = true
          action.setEffectiveTimeScale(effectiveTimeScale)
          action.setEffectiveWeight(1)
          action.play()
          if (previous && previous !== action) {
            action.crossFadeFrom(previous, crossfadeSeconds(slot.currentClip, targetName), false)
          }
          slot.currentClip = targetName
          slot.currentAction = action
          slot.needsPose = true
        } else {
          action.setEffectiveTimeScale(effectiveTimeScale)
        }

        if (stepDt > 0 || slot.needsPose) {
          // Paused (stepDt 0): still write the pose once after a clip change or a new
          // body, so nobody stands in the bind pose until the office resumes.
          slot.needsPose = false
          // The mixer rewrites a bone only when its animated value changes, so a clip that
          // holds the neck still leaves last frame's turn in place. Take it out first, or
          // the turns add up and the head spins.
          slot.headBone?.quaternion.copy(slot.neckPose)
          slot.spineBone?.quaternion.copy(slot.spinePose)
          this.applyTurnSteps(slot, mixer, clips, input, stepDt)
          mixer.update(stepDt)
          if (slot.headBone) slot.neckPose.copy(slot.headBone.quaternion)
          if (slot.spineBone) slot.spinePose.copy(slot.spineBone.quaternion)
          if (slot.sitLeanTotal > 0) {
            slot.sitLeanT += stepDt
            const progress = slot.sitLeanT / slot.sitLeanTotal
            if (progress >= 1 || this.motion === 0) slot.sitLeanTotal = 0
            const lean = sitLeanAt(progress, this.motion)
            if (slot.spineBone && lean > 1e-4) pitchBone(slot.spineBone, slot.wrapper, lean)
            // Blended knees do not match the blended hip height, so the feet would
            // dip through the floor halfway: carry the body by what they are short.
            let sunk = 0
            for (const foot of slot.feet) {
              const above = foot.bone.getWorldPosition(TMP_FOOT).y - slot.wrapper.position.y + slot.seatY
              sunk = Math.max(sunk, foot.restY * slot.heightScale - above)
            }
            slot.footLift = sunk * sitFootWeight(progress, this.motion)
            slot.wrapper.position.y = input.y + slot.seatY + slot.footLift
          }
          // The head leads a turn, on top of the pose the mixer wrote.
          const lead = headLead(input.turnRate ?? 0, input.moveSpeed ?? 0, this.motion)
          slot.headTurn += (lead - slot.headTurn) * (1 - Math.exp(-9 * stepDt))
          // Glances toward people nearby ease in slower than the turn lead (P12).
          slot.gazeEased += (slot.gazeTarget - slot.gazeEased) * (1 - Math.exp(-3.5 * stepDt))
          const neck = slot.headTurn + slot.gazeEased
          if (slot.headBone && Math.abs(neck) > 1e-3) {
            turnBone(slot.headBone, neck)
          }
        }
      }
    }

    if (stepDt > 0 || slot.lastEyeState === null) {
      const eyeState = stepBlink(slot.blink, stepDt, {
        eyesOverride: resolution.eyes,
      })
      const mouthMode = this.motion === 0 ? null : mouthModeForClip(slot.currentClip ?? resolution.clip)
      const mouthCell = stepMouth(slot.mouth, stepDt, mouthMode)
      const browLift = stepBrows(slot.brows, stepDt, mouthMode)
      if (
        (eyeState !== slot.lastEyeState || mouthCell !== slot.lastMouthCell || browLift !== slot.lastBrowLift) &&
        assembled.faceRegions
      ) {
        const uv = assembled.mesh.geometry.getAttribute('uv') as THREE.BufferAttribute | undefined
        if (uv) {
          applyFaceCells(uv, assembled.faceRegions, {
            eyes: slot.desiredAppearance.face.eyes,
            brows: slot.desiredAppearance.face.brows,
            mouth: mouthCell ?? slot.desiredAppearance.face.mouth,
            eyeState,
            browLift,
          })
        }
        slot.lastEyeState = eyeState
        slot.lastMouthCell = mouthCell
        slot.lastBrowLift = browLift
      }
    }

    // During a fidget the base pose decides the prop (a laptop stays on the desk).
    const propClip = slot.fidget.clip !== null && slot.fidget.base !== null ? slot.fidget.base : resolution.clip
    const heldKind = resolveHeldProp(propClip, input.carrying, input.seated)
    const playing = slot.fidget.clip !== null ? propClip : (slot.currentClip ?? propClip)
    syncHeldProp(
      slot.propRoot,
      heldKind,
      assembled.attach.handR,
      this.deps.propDeps,
      heldPropOrientation(heldKind, playing),
      assembled.attach.handL,
    )
    const offHandKind = resolveOffHandProp(propClip, input.seated)
    syncHeldProp(
      slot.propRootL,
      offHandKind,
      assembled.attach.handL,
      this.deps.propDeps,
      heldPropOrientation(offHandKind, playing),
    )
  }

  /**
   * P12: who a person glances at. Attention comes in phases: look at the most
   * interesting person nearby (a passer-by, someone close and in front) for 2–5 s,
   * then look away for 1.5–4.5 s. A passer-by can cut a look-away short. Only the
   * target turn is decided here; `applyAnimation` eases and applies it.
   */
  private updateGaze(
    slot: CharacterSlot,
    p: PersonVisualInput,
    index: number,
    inputs: readonly PersonVisualInput[],
    n: number,
    clip: string,
    groundSpeed: number,
    dt: number,
  ): void {
    const weight = groundSpeed > 0.3 ? 0 : gazePoseWeight(clip)
    if (weight === 0 || this.motion === 0) {
      slot.gazeId = null
      slot.gazeTarget = 0
      return
    }
    slot.gazeTimer -= dt
    const talking = inConversation(clip)
    const view = talking ? CONVERSATION_VIEW_RAD : GAZE_VIEW_RAD
    // Keep following the current target while it stays in range and in view.
    let target: PersonVisualInput | undefined
    if (slot.gazeId !== null) {
      // `inputs` is a pool: past `n` it still holds people who have left.
      target = slot.gazeIndex < n ? inputs[slot.gazeIndex] : undefined
      if (target?.id !== slot.gazeId) {
        target = undefined
        for (let j = 0; j < n; j += 1) {
          if (inputs[j]!.id === slot.gazeId) {
            target = inputs[j]
            slot.gazeIndex = j
            break
          }
        }
      }
      if (!target || target.opacity < 0.5 || gazeScore(p, target, false, view) === 0) {
        slot.gazeId = null
        slot.gazeTimer = Math.min(slot.gazeTimer, 1.2)
        target = undefined
      }
    }

    const roll = ((slot.seed ^ Math.imul(this.frame, 0x9e3779b1)) >>> 0) / 4294967296
    const looking = slot.gazeId !== null
    // Talking and listening hold the look; everyone else glances in phases.
    const hold = looking && talking
    // Starting to talk cuts a look-away short; otherwise scan when a phase ends,
    // or now and then while looking away.
    if (talking && !looking) slot.gazeTimer = Math.min(slot.gazeTimer, 0)
    if (!hold && (slot.gazeTimer <= 0 || (!looking && (this.frame + index) % 12 === 0))) {
      if (looking) {
        slot.gazeId = null
        slot.gazeTimer = 1.5 + roll * 3
        target = undefined
      } else {
        let best = -1
        let bestScore = slot.gazeTimer <= 0 ? 0.08 : 0.45
        for (let j = 0; j < n; j += 1) {
          if (j === index) continue
          const o = inputs[j]!
          if (o.opacity < 0.5) continue
          const moving = (o.moveSpeed ?? o.speed01) > 0.2
          if (slot.gazeTimer > 0 && !moving) continue
          // A passer-by never steals the eyes of someone in a conversation.
          if (talking && moving) continue
          const score = gazeScore(p, o, moving, view)
          if (score > bestScore) {
            bestScore = score
            best = j
          }
        }
        if (best >= 0) {
          target = inputs[best]!
          slot.gazeId = target.id
          slot.gazeIndex = best
          slot.gazeTimer = 2 + roll * 3
        } else if (slot.gazeTimer <= 0) {
          slot.gazeTimer = 0.8 + roll
        }
      }
    }

    slot.gazeTarget = target
      ? gazeTurn(bearing(p.yaw, target.x - p.x, target.z - p.z), weight, this.motion)
      : 0
  }

  private recordMixerRate(dt: number, updates: number): void {
    if (dt <= 0) {
      this.mixerRateSamples.length = 0
      this.mixerWindowDt = 0
      this.mixerWindowUpdates = 0
      return
    }
    this.mixerRateSamples.push({ dt, updates })
    this.mixerWindowDt += dt
    this.mixerWindowUpdates += updates
    while (this.mixerWindowDt > 1.0 && this.mixerRateSamples.length > 1) {
      const oldest = this.mixerRateSamples.shift()!
      this.mixerWindowDt -= oldest.dt
      this.mixerWindowUpdates -= oldest.updates
    }
  }

  private pruneStaleSlots(): void {
    for (const [id, slot] of this.slots) {
      if (this.frame - slot.lastSeenFrame > 240 && !slot.hasCustomAppearance) {
        this.disposeSlot(slot)
        this.slots.delete(id)
        this.lodScheduler.delete(id)
      }
    }
  }
}

/** The neck (or head) bone the procedural head lead turns. */
const turnStepClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>()

/** One copy of the walk clip for the turn steps, shared by everyone. */
function turnStepClip(walk: THREE.AnimationClip): THREE.AnimationClip {
  let clip = turnStepClips.get(walk)
  if (!clip) {
    clip = walk.clone()
    clip.name = 'walk_turn_steps'
    turnStepClips.set(walk, clip)
  }
  return clip
}

function findNeckBone(mesh: THREE.Object3D): THREE.Bone | null {
  const skinned = mesh as THREE.SkinnedMesh
  const bones = skinned.skeleton?.bones
  if (!bones) return null
  return bones.find((b) => b.name === 'Neck') ?? bones.find((b) => b.name === 'Head') ?? null
}

/**
 * Turn a bone about the character's up axis (expressed in the bone's parent frame).
 * Only the local rotation changes: `getWorldQuaternion` refreshes just the parent chain it
 * reads, and the renderer updates the skeleton's world matrices once before drawing, so
 * there is no need to walk every character's whole skeleton here each step.
 */
function turnBone(bone: THREE.Bone, angle: number): void {
  const parent = bone.parent
  if (!parent) return
  parent.getWorldQuaternion(TMP_PARENT_QUAT)
  TMP_UP.set(0, 1, 0).applyQuaternion(TMP_PARENT_QUAT.invert())
  TMP_TURN_QUAT.setFromAxisAngle(TMP_UP, angle)
  bone.quaternion.premultiply(TMP_TURN_QUAT)
}

function findBone(mesh: THREE.Object3D, name: string): THREE.Bone | null {
  const bones = (mesh as THREE.SkinnedMesh).skeleton?.bones
  return bones?.find((b) => b.name === name) ?? null
}

/** Tip a bone forward (positive angle) about the body's left-right axis, like `turnBone`. */
function pitchBone(bone: THREE.Bone, body: THREE.Object3D, angle: number): void {
  const parent = bone.parent
  if (!parent) return
  parent.getWorldQuaternion(TMP_PARENT_QUAT)
  body.getWorldQuaternion(TMP_BODY_QUAT)
  TMP_UP.set(1, 0, 0).applyQuaternion(TMP_BODY_QUAT).applyQuaternion(TMP_PARENT_QUAT.invert())
  TMP_TURN_QUAT.setFromAxisAngle(TMP_UP, angle)
  bone.quaternion.premultiply(TMP_TURN_QUAT)
}

function setFadeSat(assembled: AssembledCharacter, fade: number, sat: number): void {
  assembled.mesh.userData.fade = fade
  assembled.mesh.userData.sat = sat
  for (const extra of assembled.extraMeshes) {
    extra.userData.fade = fade
    extra.userData.sat = sat
  }
}

function computeRigTop(
  slot: CharacterSlot,
  assembled: AssembledCharacter,
  clipName: string,
  scale: number,
): number {
  if (clipName === 'sleep_bed') return 0.55 * scale
  if (assembled.attach.head) {
    assembled.attach.head.getWorldPosition(TMP_HEAD_WORLD)
    const relY = TMP_HEAD_WORLD.y - slot.wrapper.position.y + 0.18 * scale
    if (Number.isFinite(relY) && relY > 0.35) {
      return relY
    }
  }
  return RIG_DEFAULT_TOP * scale
}

export interface CharacterVisualAction {
  pose: string
  seated?: boolean
  speed01?: number
  carrying?: PersonVisualInput['carrying']
  opacity?: number
  saturation?: number
  hovered?: boolean
  selected?: boolean
  followed?: boolean
  floorIndex?: number
}

export interface CharacterVisualTransform {
  x: number
  y: number
  z: number
  yaw: number
}

export interface CharacterVisualProps {
  employeeId: EmployeeId
  transformRef: MutableRefObject<CharacterVisualTransform>
  actionRef: MutableRefObject<CharacterVisualAction>
  carrying?: PersonVisualInput['carrying']
  selected?: boolean
  lodHint?: 0 | 1 | 2
}

/**
 * Single-character React/R3F wrapper around `CharacterPeople` for isolated
 * inspection or preview scenes.
 */
export function CharacterVisual({
  employeeId,
  transformRef,
  actionRef,
  carrying = null,
  selected = false,
  lodHint = 0,
}: CharacterVisualProps) {
  const { camera } = useThree()
  const system = useMemo(() => new CharacterPeople({ capacity: 1 }), [])
  const scratchInput = useRef<PersonVisualInput>({
    id: employeeId,
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pose: 'stand',
    seated: false,
    speed01: 0,
    carrying: null,
    tintSwatch: 'management',
    status: null,
    platformKey: null,
    emote: null,
    saturation: 1,
    floorIndex: 0,
    hovered: false,
    selected: false,
    followed: false,
    opacity: 1,
    lod: 0,
  })

  useEffect(() => {
    return () => {
      system.dispose()
    }
  }, [system])

  // A saved look (wardrobe) re-assembles this character only; with none saved, the
  // generated default (same as the office) is used.
  const saved = useSavedAppearance(employeeId)
  useEffect(() => {
    if (saved) system.setAppearance(employeeId, saved)
  }, [system, employeeId, saved])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.05)
    const tr = transformRef.current
    const act = actionRef.current
    const input = scratchInput.current
    input.id = employeeId
    input.x = tr.x
    input.y = tr.y
    input.z = tr.z
    input.yaw = tr.yaw
    input.pose = (act.pose as PersonVisualInput['pose']) ?? 'stand'
    input.seated = Boolean(act.seated)
    input.speed01 = act.speed01 ?? 0
    input.carrying = act.carrying ?? carrying
    input.selected = act.selected ?? selected
    input.hovered = Boolean(act.hovered)
    input.followed = Boolean(act.followed)
    input.opacity = act.opacity ?? 1
    input.saturation = act.saturation ?? 1
    input.floorIndex = act.floorIndex ?? 0
    input.lod = lodHint

    system.setCamera(camera)
    system.sync([input], 1, dt)
  })

  return <primitive object={system.object} />
}
