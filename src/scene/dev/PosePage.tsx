import { useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { OrbitControls, Text } from '@react-three/drei'
import { Canvas, useFrame } from '@react-three/fiber'
import type * as THREE from 'three'
import platformsJson from '@/content/platforms.json'
import type { Platform } from '@/domain/config'
import type { EmployeeId } from '@/domain/primitives'
import { VISUAL_STATUS_KEYS, type VisualStatusKey } from '@/domain/visual'
import { idleBehaviours, visualLanguage } from '@/office/visualConfig'
import { isSeatedPose, POSE_KEYS, toPoseKey, type PoseKey } from '@/scene/director/poses'
import { CharacterPeople } from '@/scene/characters/CharacterVisual'
import { CapsulePeople } from '@/scene/render/CapsulePeople'
import { lodRuntime } from '@/scene/render/lod'
import { SCENE_PALETTE } from '@/scene/render/palette'
import { PersonIndicators } from '@/scene/render/PersonIndicators'
import type { PersonVisualInput, PersonVisualSystem } from '@/scene/render/PersonVisual'

const COLUMNS = 6
const SPACING = 2.2
const SWATCHES = ['cs', 'marketing', 'design', 'accounting', 'management', 'boss']
const STATUSES: (VisualStatusKey | null)[] = [null, ...VISUAL_STATUS_KEYS]
const PLATFORMS = (platformsJson as Platform[]).map((p) => p.key)
const FONT_URL = `${import.meta.env.BASE_URL}assets/fonts/BeVietnamPro-SemiBold.ttf`

interface Tile {
  input: PersonVisualInput
  caption: string
  x: number
  z: number
}

function grid(index: number, total: number, z0: number): [number, number] {
  const rows = Math.ceil(total / COLUMNS)
  const col = index % COLUMNS
  const row = Math.floor(index / COLUMNS)
  return [(col - (COLUMNS - 1) / 2) * SPACING, z0 + (row - (rows - 1) / 2) * SPACING * 1.25]
}

const CARRY: Partial<Record<PoseKey, PersonVisualInput['carrying']>> = {
  carry_walk: 'document',
  sit_phone: 'phone',
  sit_work: 'laptop',
  sit_read: 'document',
  coffee: 'document',
}

function base(id: string, pose: PoseKey, x: number, z: number, i: number): PersonVisualInput {
  return {
    id: id as EmployeeId,
    x,
    y: 0,
    z,
    yaw: 0,
    pose,
    seated: isSeatedPose(pose),
    speed01: pose === 'walk' || pose === 'carry_walk' ? 1 : 0,
    carrying: null,
    tintSwatch: SWATCHES[i % SWATCHES.length]!,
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
  }
}

/** Every pose key, cycling through the status looks, carried items and badges. */
function poseTiles(z0: number): Tile[] {
  return POSE_KEYS.map((pose, i) => {
    const [x, z] = grid(i, POSE_KEYS.length, z0)
    const input = base(`pose_${pose}`, pose, x, z, i)
    input.carrying = CARRY[pose] ?? null
    input.status = STATUSES[i % STATUSES.length]!
    input.saturation = input.status ? 1 : visualLanguage.idle.saturation
    input.platformKey = i % 3 === 1 ? PLATFORMS[i % PLATFORMS.length]! : null
    input.selected = i === 1
    input.followed = i === 2
    input.opacity = i === POSE_KEYS.length - 1 ? 0.5 : 1
    return { input, caption: input.status ? `${pose} · ${input.status}` : pose, x, z }
  })
}

/** P05-T10 gallery: every idle option in `idle-behaviours.json` with its pose and emote. */
function idleTiles(z0: number): Tile[] {
  const options = idleBehaviours.options
  return options.map((o, i) => {
    const [x, z] = grid(i, options.length, z0)
    const pose = toPoseKey(o.anim)
    const input = base(`idle_${o.key}`, pose, x, z, i)
    input.emote = o.emote ?? null
    input.saturation = visualLanguage.idle.saturation
    return { input, caption: `${o.key}\n${o.anim}${o.emote ? ` · ${o.emote}` : ''}`, x, z }
  })
}

interface GalleryProps {
  tiles: Tile[]
  full: boolean
  spin?: boolean
  /** Pose the focused person switches to and back every 2.4 s. */
  alt?: PoseKey | null
  /** Playback speed (0.25 = slow motion). */
  rate?: number
}

function Gallery({ tiles, full, spin = false, alt = null, rate = 1 }: GalleryProps) {
  const clockRef = useRef(0)
  const rootRef = useRef<THREE.Group>(null)
  const peopleRef = useRef<PersonVisualSystem | null>(null)
  const indicatorsRef = useRef<PersonIndicators | null>(null)
  const inputs = useMemo(() => tiles.map((t) => t.input), [tiles])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    // The gallery is one "floor" seen up close.
    lodRuntime.bands.length = 0
    lodRuntime.bands[0] = 'near'
    const people: PersonVisualSystem = full ? new CharacterPeople() : new CapsulePeople()
    const indicators = new PersonIndicators()
    indicators.setPlatforms(platformsJson as Platform[])
    peopleRef.current = people
    indicatorsRef.current = indicators
    root.add(people.object, indicators.object)
    return () => {
      peopleRef.current = null
      indicatorsRef.current = null
      root.remove(people.object, indicators.object)
      people.dispose()
      indicators.dispose()
      lodRuntime.bands.length = 0
    }
  }, [full])

  useFrame((frame, delta) => {
    const dt = Math.min(delta, 0.1) * rate
    clockRef.current += dt
    const t = clockRef.current
    if (peopleRef.current instanceof CharacterPeople) peopleRef.current.setCamera(frame.camera)
    tiles.forEach((tile) => {
      const input = tile.input
      if (alt && tiles.length === 1) {
        // `?alt=<pose>` (P12-T15): sit down / get up, over and over.
        const pose = Math.floor(t / 2.4) % 2 === 0 ? (tile.caption as PoseKey) : alt
        input.pose = pose
        input.seated = isSeatedPose(pose)
        return
      }
      if (spin && tiles.length === 1) {
        // `?spin=1` (P12-T14): half a turn on the spot every 2.4 s, at the pace the
        // office turns people, so the turn steps can be judged.
        const period = 2.4
        const turn = 0.65
        const k = Math.floor(t / period)
        const u = Math.min(1, (t - k * period) / turn)
        const from = k % 2 === 0 ? 0 : Math.PI * 0.9
        const to = k % 2 === 0 ? Math.PI * 0.9 : 0
        input.yaw = from + (to - from) * u * u * (3 - 2 * u)
        input.turnRate = u < 1 ? ((to - from) * 6 * u * (1 - u)) / turn : 0
        return
      }
      if (input.speed01 === 0) return
      if (tiles.length === 1) {
        // Focused walker: a steady 1.2 m/s circle, so the gait can be judged.
        const w = 1.2
        input.x = tile.x + Math.cos(t * w)
        input.z = tile.z + Math.sin(t * w)
        input.yaw = Math.atan2(-Math.sin(t * w), Math.cos(t * w))
        return
      }
      input.x = tile.x + Math.sin(t * 1.3) * 0.6
      input.yaw = Math.cos(t * 1.3) >= 0 ? Math.PI / 2 : -Math.PI / 2
    })
    const people = peopleRef.current
    if (!people) return
    people.sync(inputs, inputs.length, dt)
    indicatorsRef.current?.sync(inputs, inputs.length, people, frame.camera.position, dt)
  })

  return (
    <group ref={rootRef}>
      {tiles.map((tile) => (
        <Text
          key={tile.input.id}
          position={[tile.x, 0.02, tile.z + 0.75]}
          rotation={[-Math.PI / 2, 0, 0]}
          font={FONT_URL}
          fontSize={0.17}
          lineHeight={1.2}
          textAlign="center"
          anchorX="center"
          anchorY="top"
          color={SCENE_PALETTE.people.label}
        >
          {tile.caption}
        </Text>
      ))}
    </group>
  )
}

/**
 * Dev only (`#/dev/people`): the capsule look for every pose the director can
 * ask for, with status rings, icons and badges, and (P05-T10) every idle
 * option with its pose and emote. `?gallery=idle` (where
 * `#/office?debug=idle` forwards) shows only the idle options. `?full=1`
 * draws the real characters (P12) instead of the capsules, for close-up QA;
 * with `?focus=<pose>&spin=1` the focused person turns on the spot (P12-T14),
 * with `&alt=<pose>` they switch to that pose and back (P12-T15); `&rate=0.25` is slow motion;
 * `&who=<employee id>` dresses them as that employee.
 */
export function PosePage() {
  const [params] = useSearchParams()
  const idleOnly = params.get('gallery') === 'idle'
  const full = params.get('full') === '1'
  const tiles = useMemo(() => {
    const idle = idleTiles(0)
    if (idleOnly) return idle
    const idleRows = Math.ceil(idle.length / COLUMNS)
    const poseRows = Math.ceil(POSE_KEYS.length / COLUMNS)
    const gap = ((idleRows + poseRows) / 2 + 0.6) * SPACING * 1.25
    return [...poseTiles(-gap / 2), ...idleTiles(gap / 2)]
  }, [idleOnly])
  // `?focus=<pose>` frames one tile up close (P12 character QA screenshots).
  const focus = useMemo(() => {
    const tile = tiles.find((t) => t.input.pose === params.get('focus') && t.input.id.startsWith('pose_'))
    if (!tile) return undefined
    const id = (params.get('who') as EmployeeId | null) ?? tile.input.id
    const input = { ...tile.input, id, status: null, platformKey: null, selected: false, followed: false, opacity: 1, saturation: 1 }
    return { ...tile, input, caption: tile.input.pose }
  }, [tiles, params])
  const side = params.get('side') === '1'
  const spin = params.get('spin') === '1'
  const alt = POSE_KEYS.find((k) => k === params.get('alt')) ?? null
  const rate = Math.min(1, Math.max(0.05, Number(params.get('rate')) || 1))
  const target: [number, number, number] = focus ? [focus.x, 0.82, focus.z] : [0, 0.6, 0]
  const camPos: [number, number, number] = focus
    ? side
      ? [focus.x + 2.3, 1.35, focus.z + 2.3]
      : [focus.x + 0.3, 1.3, focus.z + 3.6]
    : [0, idleOnly ? 8 : 14, idleOnly ? 9 : 16]

  return (
    <div
      data-pose-page
      data-gallery={idleOnly ? 'idle' : 'all'}
      className="h-[calc(100dvh-8rem)] min-h-[420px] w-full overflow-hidden rounded-[14px] border border-border bg-surface"
    >
      <Canvas key={`${idleOnly ? 'idle' : 'all'}-${full ? 'full' : 'capsule'}-${focus?.input.id ?? ''}-${side}`} shadows camera={{ position: camPos, fov: 35 }}>
        <ambientLight intensity={0.9} />
        <directionalLight position={[6, 12, 8]} intensity={1.6} castShadow />
        <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
          <planeGeometry args={[60, 60]} />
          <meshStandardMaterial color={SCENE_PALETTE.people.labelOutline} roughness={1} />
        </mesh>
        <Gallery tiles={focus ? [focus] : tiles} full={full} spin={spin} alt={alt} rate={rate} />
        <OrbitControls makeDefault target={target} />
      </Canvas>
    </div>
  )
}
