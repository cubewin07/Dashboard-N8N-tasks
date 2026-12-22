import { useCallback, useEffect, useMemo, useRef } from 'react'
import { Text } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import type { BuildingConfig, OrgConfig } from '@/domain/config'
import type { EmployeeId } from '@/domain/primitives'
import type { IdleBehaviours } from '@/domain/visual'
import type { OfficeState } from '@/domain/work'
import { useOfficeSelector } from '@/office/hooks'
import { getFeedClock, useOffice } from '@/office/store'
import { usePeopleUi } from '@/office/uiStore'
import { idleBehaviours, visualLanguage } from '@/office/visualConfig'
import { isFloorFaded, useViewStore } from '@/scene/camera/viewStore'
import { ClockRateEstimator } from '@/scene/director/clockRate'
import { Director, type DirectorOptions } from '@/scene/director/director'
import { moveFactor, TUNING } from '@/scene/director/tuning'
import { watchIdleDebug } from '@/scene/dev/idleDebug'
import type { BuildingLayout } from '@/scene/layout'
import { CharacterPeople, resolveCharacterMode } from '@/scene/characters/CharacterVisual'
import { bindSavedAppearances } from '@/scene/characters/appearanceSync'
import { CapsulePeople } from './CapsulePeople'
import { ContactShadows } from './ContactShadows'
import { toWorldX, toWorldZ } from './coords'
import { ElevatorCars } from './ElevatorCars'
import { LocomotionTracker, type LocomotionTarget } from './locomotion'
import { lodBand, lodRuntime, overrideBand, type LodBand, type LodOverride } from './lod'
import { NAME_LIFT, NameLabels, type NameLabelsHandle } from './NameLabels'
import { SCENE_PALETTE } from './palette'
import { peopleRuntime, resetPeopleRuntime, type PersonSight } from './peopleRuntime'
import { PersonIndicators } from './PersonIndicators'
import type { PersonVisualInput, PersonVisualSystem } from './PersonVisual'
import { isRestingActivity, statusLook } from './statusLook'
import { useArtLayout } from './assets/useArtLayout'

export interface PeopleProps {
  layout: BuildingLayout
  elevator: BuildingConfig['elevator']
  reducedMotion?: boolean
}

const FONT_URL = `${import.meta.env.BASE_URL}assets/fonts/BeVietnamPro-SemiBold.ttf`
/** The hovered, followed or selected person's name (m, before distance scaling). */
const LABEL_FONT_SIZE = 0.3
const IS_DEV = Boolean(import.meta.env.DEV)

/** Longest task title shown under a name (near band). */
const TITLE_MAX = 28

/** Shirt colour: the department's swatch; managers and owners wear their floor's. */
function buildTints(config: OrgConfig): Map<EmployeeId, string> {
  const swatchOfDept = new Map(config.departments.map((d) => [d.id, d.colorSwatch]))
  const roles = new Map(config.roles.map((r) => [r.key, r]))
  const out = new Map<EmployeeId, string>()
  for (const emp of config.employees) {
    const dept = emp.departmentId ? swatchOfDept.get(emp.departmentId) : undefined
    const workspace = roles.get(emp.roleKey)?.workspace
    out.set(emp.id, dept ?? (workspace === 'boss_office' ? 'boss' : 'management'))
  }
  return out
}

function nameMap(config: OrgConfig): Map<EmployeeId, string> {
  return new Map(config.employees.map((e) => [e.id, e.name]))
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`
}

function blankInput(): PersonVisualInput {
  return {
    id: '' as EmployeeId,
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
  }
}

const tmpHead = new THREE.Vector3()
const tmpNdc = new THREE.Vector2()
const tmpCentre = new THREE.Vector3()
/** Distance bands before camera overrides, kept for hysteresis. */
/** Feed time a hidden tab may skip before people snap instead of walking it off. */
const HIDDEN_SNAP_FEED_MS = 2 * 60_000

const rawBands: LodBand[] = []
const lodOverride: LodOverride = { mode: 'overview', focusedFloorIndex: null, followedFloorIndex: null }
const locoTarget: LocomotionTarget = {
  x: 0,
  z: 0,
  yaw: 0,
  floorIndex: 0,
  opacity: 1,
  seated: false,
  walking: false,
  riding: false,
}

/**
 * Everybody in the building. Owns the director, ticks it at a fixed 10 Hz
 * with visual seconds, and draws the result through a `PersonVisualSystem`.
 * No React state changes per frame: the store is read inside `useFrame`.
 */
export function People({ layout, elevator, reducedMotion = false }: PeopleProps) {
  const artLayout = useArtLayout(layout)
  const invalidate = useThree((s) => s.invalidate)
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)
  const raycaster = useThree((s) => s.raycaster)

  const director = useMemo(() => {
    // `idle` is read by the idle brain (P05-T09); passed as a variable so this
    // compiles whether or not `DirectorOptions` declares it yet.
    const options: DirectorOptions & { idle?: IdleBehaviours } = {
      seed: 'office',
      warn: IS_DEV ? (m) => console.warn(m) : undefined,
      idle: idleBehaviours,
    }
    return new Director(artLayout, elevator, options)
  },
    // The director outlives layout changes (`setLayout` below keeps everybody).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [elevator],
  )
  // GPU objects are made in an effect (and thrown away in its cleanup), so a
  // remount never ends up drawing something that was already disposed.
  const rootRef = useRef<THREE.Group>(null)
  const visualRef = useRef<PersonVisualSystem | null>(null)
  const characterPeopleRef = useRef<CharacterPeople | null>(null)
  const carsRef = useRef<ElevatorCars | null>(null)
  const indicatorsRef = useRef<PersonIndicators | null>(null)
  const shadowsRef = useRef<ContactShadows | null>(null)
  const namesRef = useRef<NameLabelsHandle | null>(null)
  const layoutRef = useRef(artLayout)
  const reducedMotionRef = useRef(reducedMotion)

  const inputsRef = useRef<PersonVisualInput[]>([])
  const accRef = useRef(0)
  /** Set when the tab comes back after the feed moved on: snap instead of catching up. */
  const snapRef = useRef(false)
  const clockRef = useRef(new ClockRateEstimator())
  /** P12: body mass on top of the director's positions (eases, lean, real ground speed). */
  const locomotionRef = useRef(new LocomotionTracker())
  const tintsRef = useRef<{
    config: OrgConfig | null
    map: Map<EmployeeId, string>
    names: Map<EmployeeId, string>
  }>({
    config: null,
    map: new Map(),
    names: new Map(),
  })
  const labelRef = useRef<THREE.Object3D>(null)
  const settleRef = useRef(0)

  const mode = useViewStore((s) => s.mode)
  const focusedFloorKey = useViewStore((s) => s.focusedFloorKey)
  const activeFloorIndex = useMemo(() => {
    if (mode !== 'floor' || !focusedFloorKey) return null
    return layout.byKey[focusedFloorKey] ?? null
  }, [mode, focusedFloorKey, layout])
  const activeFloorRef = useRef(activeFloorIndex)

  // The name shown above one person: hover first, then whoever is followed or selected.
  const hoveredId = usePeopleUi((s) => s.hoveredId)
  const followedId = usePeopleUi((s) => s.followedId)
  const selectedId = usePeopleUi((s) => s.selectedId)
  const labelId = hoveredId ?? followedId ?? selectedId
  const labelSelector = useCallback(
    (s: OfficeState | null) =>
      labelId ? (s?.config.employees.find((e) => e.id === labelId)?.name ?? '') : '',
    [labelId],
  )
  const labelName = useOfficeSelector(labelSelector)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const mode = resolveCharacterMode()
    const characterPeople =
      mode === 'capsule'
        ? null
        : new CharacterPeople({
            deferUntilAssetsSettled: true,
            onAssemblyUpdate: () => {
              settleRef.current = Math.max(settleRef.current, 2)
              invalidate()
            },
          })
    const visual: PersonVisualSystem = characterPeople ?? new CapsulePeople()
    const cars = new ElevatorCars()
    const indicators = new PersonIndicators()
    const shadows = new ContactShadows()
    visual.setReducedMotion(reducedMotionRef.current)
    indicators.setReducedMotion(reducedMotionRef.current)
    cars.build(layoutRef.current)
    root.add(shadows.object, visual.object, cars.object, indicators.object)
    visualRef.current = visual
    shadowsRef.current = shadows
    characterPeopleRef.current = characterPeople
    carsRef.current = cars
    indicatorsRef.current = indicators
    peopleRuntime.characters = characterPeople
      ? {
          snapshot: () => characterPeople.getDebugSnapshot(),
          setAppearance: (id, doc) => {
            const updated = characterPeople.setAppearance(id, doc)
            settleRef.current = Math.max(settleRef.current, 2)
            invalidate()
            return updated
          },
          setFailUrlForTest: (pattern) => {
            characterPeople.setFailUrlForTest(pattern)
          },
        }
      : null
    // Saved looks (wardrobe) show without reload; only the changed character re-assembles.
    const unbindAppearances = characterPeople
      ? bindSavedAppearances(characterPeople, () => {
          settleRef.current = Math.max(settleRef.current, 2)
          invalidate()
        })
      : null
    invalidate()
    return () => {
      unbindAppearances?.()
      peopleRuntime.characters = null
      visualRef.current = null
      characterPeopleRef.current = null
      carsRef.current = null
      indicatorsRef.current = null
      shadowsRef.current = null
      root.remove(shadows.object, visual.object, cars.object, indicators.object)
      shadows.dispose()
      visual.dispose()
      cars.dispose()
      indicators.dispose()
    }
  }, [invalidate])

  useEffect(() => {
    layoutRef.current = artLayout
    director.setLayout(artLayout)
    carsRef.current?.build(artLayout)
    invalidate()
  }, [director, artLayout, invalidate])

  useEffect(() => {
    activeFloorRef.current = activeFloorIndex
    director.setVisibility((floorIndex) => !isFloorFaded(floorIndex, activeFloorIndex))
    settleRef.current = 30
    invalidate()
  }, [director, activeFloorIndex, invalidate])

  useEffect(() => {
    reducedMotionRef.current = reducedMotion
    director.setReducedMotion(reducedMotion)
    visualRef.current?.setReducedMotion(reducedMotion)
    indicatorsRef.current?.setReducedMotion(reducedMotion)
    peopleRuntime.ringPulse = indicatorsRef.current?.rings.pulseAmplitude ?? 0
    settleRef.current = 30
    invalidate()
  }, [director, reducedMotion, invalidate])

  // Dev only: `#/office?debug=idle` opens the idle pose / emote gallery.
  useEffect(() => {
    return IS_DEV ? watchIdleDebug() : undefined
  }, [])

  // With on-demand rendering nothing draws while paused: wake up when the
  // office state or the selection changes.
  useEffect(() => {
    const wake = () => {
      settleRef.current = 30
      invalidate()
    }
    const offOffice = useOffice.subscribe(wake)
    const offUi = usePeopleUi.subscribe(wake)
    return () => {
      offOffice()
      offUi()
    }
  }, [invalidate])

  useEffect(() => {
    const sight = (id: EmployeeId, out: PersonSight): boolean => {
      const input = inputsRef.current.find((p) => p.id === id)
      const sim = director.person(id)
      if (!input || !sim) return false
      out.x = input.x
      out.y = input.y
      out.z = input.z
      out.riding = sim.inCar >= 0
      // In the car the floor is the destination (the car passes many floors);
      // '' when that is unknown, and the follow camera then keeps its floor.
      const floorIndex = out.riding ? director.rideDestination(id) : sim.floorIndex
      out.floorKey = floorIndex === null ? '' : (layout.floors[floorIndex]?.key ?? '')
      out.visible = sim.visible
      return true
    }
    peopleRuntime.director = director
    peopleRuntime.sightOf = sight
    peopleRuntime.pick = (ray) => visualRef.current?.pick(ray) ?? null
    return resetPeopleRuntime
  }, [director, layout])

  // Pointer: hover and click people. Capture phase, so the floor's own click
  // handler can see that a person is under the pointer.
  useEffect(() => {
    const el = gl.domElement
    let down: { x: number; y: number } | null = null
    const pickAt = (e: PointerEvent): EmployeeId | null => {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return null
      tmpNdc.set(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      )
      raycaster.setFromCamera(tmpNdc, camera)
      return visualRef.current?.pick(raycaster.ray) ?? null
    }
    const onMove = (e: PointerEvent) => {
      // While dragging the camera the hover would flicker over everyone.
      if (e.buttons !== 0 && down === null) return
      usePeopleUi.getState().hover(pickAt(e))
    }
    const onDown = (e: PointerEvent) => {
      down = { x: e.clientX, y: e.clientY }
      usePeopleUi.getState().hover(pickAt(e))
    }
    const onUp = (e: PointerEvent) => {
      const start = down
      down = null
      if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= 4) return
      const id = pickAt(e)
      if (id) usePeopleUi.getState().select(id)
    }
    const onLeave = () => {
      down = null
      usePeopleUi.getState().hover(null)
    }
    el.addEventListener('pointermove', onMove, true)
    el.addEventListener('pointerdown', onDown, true)
    el.addEventListener('pointerup', onUp, true)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      el.removeEventListener('pointermove', onMove, true)
      el.removeEventListener('pointerdown', onDown, true)
      el.removeEventListener('pointerup', onUp, true)
      el.removeEventListener('pointerleave', onLeave)
      usePeopleUi.getState().hover(null)
    }
  }, [gl, camera, raycaster])

  // Hidden tab (P11 §3.5): the browser stops frames, the feed keeps its time. When the
  // feed moved on by more than a couple of minutes, people snap to where they should be.
  useEffect(() => {
    let hiddenAtFeedMs: number | null = null
    const onVisibility = () => {
      const clock = getFeedClock()
      if (document.hidden) {
        hiddenAtFeedMs = clock?.nowMs ?? null
        return
      }
      if (hiddenAtFeedMs !== null && clock && clock.nowMs - hiddenAtFeedMs > HIDDEN_SNAP_FEED_MS) {
        snapRef.current = true
      }
      hiddenAtFeedMs = null
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])

  useFrame((frame, delta) => {
    const state: OfficeState | null = useOffice.getState().state
    const visual = visualRef.current
    const cars = carsRef.current
    const indicators = indicatorsRef.current
    if (!state || !visual || !cars || !indicators) return
    director.sync(state)
    if (snapRef.current) {
      snapRef.current = false
      director.snap()
      locomotionRef.current.reset()
      accRef.current = 0
    }

    if (tintsRef.current.config !== state.config) {
      tintsRef.current = {
        config: state.config,
        map: buildTints(state.config),
        names: nameMap(state.config),
      }
      characterPeopleRef.current?.setEmployeeNames(tintsRef.current.names)
    }
    indicators.setPlatforms(state.config.platforms)

    // Visual seconds: real seconds × a factor that grows slowly with the feed's speed.
    const clock = getFeedClock()
    const rate = clock
      ? (clock.rate ?? clockRef.current.sample(clock.nowMs, frame.clock.elapsedTime))
      : 0
    const factor = moveFactor(rate)
    const dt = Math.min(delta, 0.25)
    peopleRuntime.moveFactor = factor

    const tick = TUNING.tickSeconds
    if (factor > 0) {
      accRef.current += dt * factor
      let ticks = 0
      let spent = 0
      while (accRef.current >= tick && ticks < TUNING.maxTicksPerFrame) {
        cars.remember(director.elevators())
        const t0 = performance.now()
        director.tick(tick)
        spent += performance.now() - t0
        accRef.current -= tick
        ticks += 1
      }
      if (ticks > 0) {
        peopleRuntime.tickMs += (spent / ticks - peopleRuntime.tickMs) * 0.1
      }
      // Still behind after the cap: people slow down rather than freeze the tab.
      if (accRef.current >= tick) accRef.current = 0
    }
    const alpha = Math.min(1, accRef.current / tick)

    const sims = director.people()
    const inputs = inputsRef.current
    while (inputs.length < sims.length) inputs.push(blankInput())
    const ui = usePeopleUi.getState()
    const active = activeFloorRef.current

    // LOD band per floor (R12): camera distance to the floor centre, with
    // hysteresis, then camera-mode overrides.
    const view = useViewStore.getState()
    const followedSim = ui.followedId ? director.person(ui.followedId) : null
    lodOverride.mode = view.mode === 'floor' ? 'floor' : followedSim ? 'follow' : view.mode
    lodOverride.focusedFloorIndex = active
    lodOverride.followedFloorIndex = followedSim ? followedSim.floorIndex : null
    const bands = lodRuntime.bands
    bands.length = layout.floors.length
    for (let f = 0; f < layout.floors.length; f += 1) {
      const floor = layout.floors[f]!
      tmpCentre.set(0, floor.y + floor.size.h / 2, 0)
      const dist = frame.camera.position.distanceTo(tmpCentre)
      // Hysteresis runs on the distance band; the override only masks it.
      const raw = lodBand(dist, rawBands[f] ?? null)
      rawBands[f] = raw
      bands[f] = overrideBand(f, raw, lodOverride)
    }

    const halfW = layout.footprint.w
    const halfD = layout.footprint.d
    const tints = tintsRef.current.map
    const locomotion = locomotionRef.current
    locomotion.beginFrame()
    const motion = reducedMotionRef.current ? 0 : 1
    for (let i = 0; i < sims.length; i += 1) {
      const sim = sims[i]!
      const input = inputs[i]!
      const runtime = state.people[sim.id]
      const task = runtime?.taskId ? state.tasks[runtime.taskId] : undefined
      input.id = sim.id
      input.x = toWorldX(sim.prevX + (sim.x - sim.prevX) * alpha, halfW)
      input.z = toWorldZ(sim.prevZ + (sim.z - sim.prevZ) * alpha, halfD)
      input.y = sim.prevY + (sim.y - sim.prevY) * alpha
      // Floor-local heading (atan2(dx, dz), +z towards the back wall) → world yaw.
      input.yaw = Math.PI - sim.heading
      input.pose = sim.pose
      input.seated = sim.seated
      input.speed01 = sim.speed01
      input.carrying = sim.carrying
      input.tintSwatch = tints.get(sim.id) ?? 'management'
      input.status = runtime ? statusLook(runtime.activity, task?.status === 'blocked') : null
      input.platformKey = runtime?.platformKey ?? null
      input.emote = sim.emote ?? null
      input.saturation = !runtime || isRestingActivity(runtime.activity) ? visualLanguage.idle.saturation : 1
      input.floorIndex = sim.floorIndex
      input.hovered = ui.hoveredId === sim.id
      input.selected = ui.selectedId === sim.id
      input.followed = ui.followedId === sim.id
      // Floors above the focused one are cut away, and so are the people on them.
      const hidden = !sim.visible || isFloorFaded(sim.floorIndex, active)
      input.opacity = hidden ? 0 : sim.opacity
      input.lod = 0

      // P12: ease the body after the director's point (start/stop, corners, facing, lean).
      locoTarget.x = input.x
      locoTarget.z = input.z
      locoTarget.yaw = input.yaw
      locoTarget.floorIndex = sim.floorIndex
      locoTarget.opacity = sim.visible ? sim.opacity : 0
      locoTarget.seated = sim.seated
      locoTarget.walking = sim.pose === 'walk' || sim.pose === 'carry_walk'
      locoTarget.riding = sim.inCar >= 0
      const body = locomotion.step(sim.id, locoTarget, dt, motion)
      input.x = body.x
      input.z = body.z
      input.yaw = body.yaw
      input.moveSpeed = body.speed
      input.lean = body.lean
      input.bank = body.bank
      input.turnRate = body.yawVel
    }
    if (characterPeopleRef.current) {
      characterPeopleRef.current.setCamera(frame.camera)
      characterPeopleRef.current.setFocusedFloorIndex(active)
    }
    const animDt = factor > 0 ? dt : 0
    visual.sync(inputs, sims.length, dt, animDt)
    shadowsRef.current?.sync(inputs, sims.length)
    cars.update(director.elevators(), alpha)
    const counts = indicators.sync(inputs, sims.length, visual, frame.camera.position, animDt, dt)
    peopleRuntime.indicators = counts
    peopleRuntime.ringPulse = indicators.rings.pulseAmplitude

    const shownId = ui.hoveredId ?? ui.followedId ?? ui.selectedId
    const names = tintsRef.current.names
    // The one big label: readable from the overview and not huge up close.
    let labelScale = 1
    const shownOnScreen = shownId !== null && visual.headOf(shownId, tmpHead)
    if (shownOnScreen) {
      tmpHead.y += NAME_LIFT
      labelScale = Math.max(0.8, Math.min(4.5, frame.camera.position.distanceTo(tmpHead) / 14))
    }
    peopleRuntime.namesInUse =
      namesRef.current?.update({
        inputs,
        count: sims.length,
        visual,
        camera: frame.camera,
        excludeId: shownId,
        excludeLabel: shownOnScreen
          ? { text: names.get(shownId) ?? '', fontSize: LABEL_FONT_SIZE * labelScale }
          : null,
        textOf: (id) => {
          const name = names.get(id) ?? ''
          const taskId = state.people[id]?.taskId
          const title = taskId ? state.tasks[taskId]?.title : undefined
          return title ? `${name}\n${clip(title, TITLE_MAX)}` : name
        },
      }) ?? 0

    const label = labelRef.current
    if (label) {
      label.visible = shownOnScreen
      if (shownOnScreen) {
        label.position.copy(tmpHead)
        label.quaternion.copy(frame.camera.quaternion)
        label.scale.setScalar(labelScale)
      }
    }

    // Keep drawing while anything moves; a few extra frames let fades finish
    // or queued 3D character assemblies complete.
    if (factor > 0) invalidate()
    else if (locomotionRef.current.settling > 0) {
      // Bodies still easing into place after a pause or an arrival.
      invalidate()
    } else if (
      characterPeopleRef.current &&
      characterPeopleRef.current.canProcessQueue &&
      characterPeopleRef.current.getDebugSnapshot().queued > 0
    ) {
      invalidate()
    } else if (settleRef.current > 0) {
      settleRef.current -= 1
      invalidate()
    }
  })

  return (
    <group name="people-root" ref={rootRef}>
      <NameLabels ref={namesRef} />
      <Text
        ref={labelRef}
        visible={false}
        font={FONT_URL}
        fontSize={LABEL_FONT_SIZE}
        anchorX="center"
        anchorY="bottom"
        color={SCENE_PALETTE.people.label}
        outlineWidth={0.03}
        outlineColor={SCENE_PALETTE.people.labelOutline}
        renderOrder={20}
        material-depthTest={false}
        material-toneMapped={false}
      >
        {labelName}
      </Text>
    </group>
  )
}
