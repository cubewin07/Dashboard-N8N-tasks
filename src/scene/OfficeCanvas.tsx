import { useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'
import { PerformanceMonitor } from '@react-three/drei'
import { addAfterEffect, Canvas, useFrame, useThree } from '@react-three/fiber'
import type CameraControlsImpl from 'camera-controls'
import * as THREE from 'three'
import type { Department, OrgConfig } from '@/domain/config'
import type { DepartmentId } from '@/domain/primitives'
import { ActivityTicker } from '@/features/activity/ActivityTicker'
import { CameraModeBar } from '@/features/office/CameraModeBar'
import { FloorPicker } from '@/features/office/FloorPicker'
import { LoadProgress } from '@/features/office/LoadProgress'
import { PeopleList } from '@/features/office/PeopleList'
import { PersonDrawer } from '@/features/office/PersonDrawer'
import { ShortcutHint } from '@/features/office/ShortcutHint'
import { useFollowUrlSync } from '@/features/office/useFollowUrlSync'
import { qualitySettings } from '@/office/capabilities'
import { useConfigStore } from '@/office/configStore'
import { useDiagnostics } from '@/office/diagnostics'
import { useOfficeSelector } from '@/office/hooks'
import { useOfficeQuality, useReducedMotionPref } from '@/office/prefs'
import { useI18n } from '@/i18n'
import { Button } from '@/components/ui/button'
import { usePeopleUi } from '@/office/uiStore'
import { CameraRig } from '@/scene/camera/CameraRig'
import { FrameStats } from '@/scene/debug/frameStats'
import { PerfOverlay } from '@/scene/debug/PerfOverlay'
import { currentStats, readStats, setStatsSource, type OfficeStats } from '@/scene/debug/stats'
import { useKeyboardShortcuts } from '@/scene/camera/useKeyboardShortcuts'
import {
  parseViewSearch,
  serializeViewSearch,
  useViewStore,
} from '@/scene/camera/viewStore'
import {
  charactersDebug,
  directorDebug,
  makeCameraDebug,
  type CameraDebug,
  type CharactersDebug,
  type DirectorDebug,
} from '@/scene/debug'
import { buildBuildingLayout, type BuildingLayout } from '@/scene/layout'
import { useLoadProgress, useModelsVersion } from '@/scene/render/assets/useModels'
import { Building } from '@/scene/render/Building'
import { Environment } from '@/scene/render/Environment'
import { Lights } from '@/scene/render/Lights'
import { OfficeLife } from '@/scene/render/OfficeLife'
import { useRouterBusy } from '@/lib/useRouterBusy'
import { People } from '@/scene/render/People'
import { activeFloorIndexOf } from '@/scene/render/place'
import {
  getShadowRenders,
  onAfterRenderFrame,
  onBeforeRenderFrame,
  requestShadowUpdate,
} from '@/scene/render/shadowCache'

export interface OfficeDebugInfo {
  drawCalls: number
  triangles: number
  geometries: number
  textures: number
  fps: number
  shadowRenders?: number
  floorKeys: string[]
  addDepartment: (key?: string, labelVi?: string, labelEn?: string) => void
  removeDepartment: (key: string) => void
  director?: DirectorDebug
  camera?: CameraDebug
  characters?: CharactersDebug
  getState?: () => unknown
  sim?: unknown
  /** P11-T01: frame timing + renderer counters (null before the scene renders). */
  stats?: () => OfficeStats | null
}

declare global {
  interface Window {
    __office_debug?: OfficeDebugInfo
  }
}

const IS_E2E = Boolean(import.meta.env.VITE_E2E)
const IS_DEBUG_ENABLED =
  import.meta.env.DEV || IS_E2E || Boolean(import.meta.env.VITE_DEBUG)

function addDepartmentToStore(
  key = 'logistics',
  labelVi = 'Vận hành kho',
  labelEn = 'Logistics',
): void {
  const curr = useConfigStore.getState().config
  if (!curr) return
  if (curr.departments.some((d) => d.key === key)) return
  const nextOrder =
    curr.departments.reduce((max, d) => Math.max(max, d.order), 0) + 1
  const newDept: Department = {
    id: `dep_${key}` as DepartmentId,
    key,
    label: { vi: labelVi, en: labelEn },
    order: nextOrder,
    colorSwatch: 'cs',
    icon: 'Truck',
    hours: 'office',
    floorTemplate: 'department',
    active: true,
  }
  useConfigStore.setState({
    config: {
      ...curr,
      departments: [...curr.departments, newDept],
    },
  })
}

function removeDepartmentFromStore(key: string): void {
  const curr = useConfigStore.getState().config
  if (!curr) return
  useConfigStore.setState({
    config: {
      ...curr,
      departments: curr.departments.map((d) =>
        d.key === key ? { ...d, active: false } : d,
      ),
    },
  })
}

/** The view's own share of the URL: other keys (`follow`, …) belong to others. */
function viewPart(search: string): string {
  const parsed = parseViewSearch(search)
  return `${parsed.mode}:${parsed.focusedFloorKey ?? ''}`
}

interface SceneTelemetryProps {
  floorKeys: readonly string[]
  onFirstFrame: () => void
  /** Time frames for `stats()` and the `?perf=1` overlay. */
  collectStats: boolean
}

const debugTarget = new THREE.Vector3()

function SceneTelemetry({ floorKeys, onFirstFrame, collectStats }: SceneTelemetryProps) {
  const { gl } = useThree()
  const getThree = useThree((s) => s.get)
  const cameraDebug = useMemo(
    () =>
      makeCameraDebug(
        () => {
          const controls = getThree().controls as CameraControlsImpl | null
          if (!controls || typeof controls.getTarget !== 'function') return null
          controls.getTarget(debugTarget)
          return [debugTarget.x, debugTarget.y, debugTarget.z]
        },
        (x, y, z) => {
          const { camera, gl: renderer } = getThree()
          const rect = renderer.domElement.getBoundingClientRect()
          debugTarget.set(x, y, z).project(camera)
          return [
            rect.left + ((debugTarget.x + 1) / 2) * rect.width,
            rect.top + ((1 - debugTarget.y) / 2) * rect.height,
          ]
        },
      ),
    [getThree],
  )
  const reportedReadyRef = useRef(false)
  const frameCountRef = useRef(0)
  const elapsedRef = useRef(0)
  const fpsRef = useRef(60)
  const floorKeysRef = useRef<readonly string[]>(floorKeys)
  const frames = useMemo(() => new FrameStats(), [])

  useEffect(() => {
    if (!collectStats) return
    setStatsSource(() => readStats(gl, frames))
    return () => setStatsSource(null)
  }, [collectStats, gl, frames])

  useEffect(() => {
    floorKeysRef.current = floorKeys
    if (IS_DEBUG_ENABLED && window.__office_debug) window.__office_debug.floorKeys = [...floorKeys]
  }, [floorKeys])

  useFrame((_, delta) => {
    onBeforeRenderFrame()
    if (collectStats) frames.push(delta * 1000)
    if (!reportedReadyRef.current) {
      reportedReadyRef.current = true
      onFirstFrame()
    }

    if (!IS_DEBUG_ENABLED) return

    frameCountRef.current += 1
    elapsedRef.current += delta
    if (elapsedRef.current >= 0.25) {
      fpsRef.current = Math.round(frameCountRef.current / elapsedRef.current)
      frameCountRef.current = 0
      elapsedRef.current = 0
    }

    // P11-T02: the debug object is built once (effect below); a frame only updates numbers.
    const debug = window.__office_debug
    if (!debug) return
    debug.drawCalls = gl.info.render.calls
    debug.triangles = gl.info.render.triangles
    debug.geometries = gl.info.memory.geometries
    debug.textures = gl.info.memory.textures
    debug.fps = fpsRef.current
    debug.shadowRenders = getShadowRenders()
  })

  useEffect(() => {
    if (!IS_DEBUG_ENABLED) return
    window.__office_debug = {
      ...window.__office_debug,
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      fps: 0,
      addDepartment: addDepartmentToStore,
      removeDepartment: removeDepartmentFromStore,
      director: directorDebug,
      camera: cameraDebug,
      characters: charactersDebug,
      stats: currentStats,
      floorKeys: [...floorKeysRef.current],
    }
  }, [cameraDebug])

  // useFrame runs before the render, so its numbers are one frame old. With
  // on-demand rendering that frame may never be followed by another: refresh
  // the render counters right after each render as well.
  useEffect(() => {
    return addAfterEffect(() => {
      onAfterRenderFrame()
      if (!IS_DEBUG_ENABLED) return
      const debug = window.__office_debug
      if (!debug) return
      debug.drawCalls = gl.info.render.calls
      debug.triangles = gl.info.render.triangles
      debug.geometries = gl.info.memory.geometries
      debug.textures = gl.info.memory.textures
      debug.shadowRenders = getShadowRenders()
    })
  }, [gl])

  return null
}

/** Never render more pixels than the screen has: a 1x monitor stays at 1x. */
function maxDpr(): number {
  return Math.min(2, Math.max(1, window.devicePixelRatio || 1))
}

/** How long a lost WebGL context may stay lost before the canvas is rebuilt (once). */
const CONTEXT_RESTORE_WAIT_MS = 2500

type ContextStatus = 'ok' | 'lost' | 'failed'

/**
 * WebGL context loss (P11 §3.5): wait for the browser to restore it; if it does not,
 * rebuild the canvas once by itself, then offer "Tải lại cảnh".
 */
function useContextRecovery() {
  const [status, setStatus] = useState<ContextStatus>('ok')
  const [canvasKey, setCanvasKey] = useState(0)
  const autoRetried = useRef(false)
  // R3F forces a context loss on the canvas it disposes (on unmount and on every rebuild):
  // only the canvas on screen counts.
  const current = useRef<HTMLCanvasElement | null>(null)
  useEffect(
    () => () => {
      current.current = null
    },
    [],
  )

  useEffect(() => {
    if (status !== 'lost') return
    const id = window.setTimeout(() => {
      if (!autoRetried.current) {
        autoRetried.current = true
        setCanvasKey((k) => k + 1)
        setStatus('ok')
      } else {
        setStatus('failed')
      }
    }, CONTEXT_RESTORE_WAIT_MS)
    return () => window.clearTimeout(id)
  }, [status])

  const watch = (canvas: HTMLCanvasElement) => {
    current.current = canvas
    canvas.addEventListener('webglcontextlost', (event) => {
      if (canvas !== current.current) return
      // Without preventDefault the browser never tries to restore it.
      event.preventDefault()
      useDiagnostics.getState().record('context_lost', 'webglcontextlost')
      setStatus('lost')
    })
    canvas.addEventListener('webglcontextrestored', () => {
      if (canvas !== current.current) return
      useDiagnostics.getState().record('context_restored', 'webglcontextrestored')
      requestShadowUpdate()
      setStatus('ok')
    })
  }

  const reload = () => {
    setCanvasKey((k) => k + 1)
    setStatus('ok')
  }

  return { status, canvasKey, watch, reload }
}

/**
 * Observes layout, floor focus / cut-away, and model streaming version to request
 * shadow map updates only when the scene structure or visibility changes.
 */
function ShadowCoordinator({ layout }: { layout: BuildingLayout }) {
  const mode = useViewStore((s) => s.mode)
  const focusedFloorKey = useViewStore((s) => s.focusedFloorKey)
  const modelsVersion = useModelsVersion()

  const activeIndex = useMemo(
    () => activeFloorIndexOf(layout, { mode, focusedFloorKey }),
    [layout, mode, focusedFloorKey],
  )

  const prevActiveRef = useRef<number | null>(activeIndex)
  const prevLayoutRef = useRef<BuildingLayout>(layout)
  const prevModelsRef = useRef<number>(modelsVersion)

  useEffect(() => {
    if (
      prevActiveRef.current !== activeIndex ||
      prevLayoutRef.current !== layout ||
      prevModelsRef.current !== modelsVersion
    ) {
      prevActiveRef.current = activeIndex
      prevLayoutRef.current = layout
      prevModelsRef.current = modelsVersion
      requestShadowUpdate()
    }
  }, [activeIndex, layout, modelsVersion])

  return null
}

/**
 * Layouts for a changing staff list: each one keeps the seats of the one
 * before it, so a hire gets a free desk and nobody else moves.
 */
function createLayoutBuilder(): (config: OrgConfig) => BuildingLayout {
  let previous: BuildingLayout | null = null
  let previousConfig: OrgConfig | null = null
  return (config) => {
    if (previous && previousConfig === config) return previous
    previous = buildBuildingLayout(config, previous)
    previousConfig = config
    return previous
  }
}

export function OfficeCanvas() {
  const config = useConfigStore((s) => s.config)
  const { t } = useI18n()
  const [ready, setReady] = useState(false)
  const quality = useOfficeQuality()
  const settings = qualitySettings(quality === 'off' ? 'low' : quality)
  const dprCap = Math.min(maxDpr(), settings.maxDpr)
  const [dpr, setDpr] = useState(IS_E2E ? 1 : Math.min(1.5, dprCap))
  const recovery = useContextRecovery()
  const reducedMotion = useReducedMotionPref()
  const assets = useLoadProgress()

  const location = useLocation()
  const [searchParams, setSearchParams] = useSearchParams()
  // `?perf=1` (in the hash or the page URL): the frame-stats overlay, in any build.
  const perfOverlay =
    searchParams.get('perf') === '1' || new URLSearchParams(window.location.search).get('perf') === '1'
  // Never write the URL while another route is loading: that would cancel the navigation.
  const routerBusy = useRouterBusy()
  const lastWrittenSearchRef = useRef<string | null>(null)
  const initializedUrlRef = useRef(false)

  // The building comes from the config; who sits in it from the live staff
  // list, so hires and leavers get and give up desks without a reload.
  const liveEmployees = useOfficeSelector((s) => s?.config.employees ?? null)
  const [buildLayout] = useState(createLayoutBuilder)
  const layoutConfig = useMemo(
    () =>
      config
        ? liveEmployees && liveEmployees !== config.employees
          ? { ...config, employees: liveEmployees }
          : config
        : null,
    [config, liveEmployees],
  )
  const layout = useMemo(
    () => (layoutConfig ? buildLayout(layoutConfig) : null),
    [layoutConfig, buildLayout],
  )

  const floorKeys = useMemo(
    () => (layout ? layout.floors.map((f) => f.key) : []),
    [layout],
  )

  const mode = useViewStore((s) => s.mode)
  const focusedFloorKey = useViewStore((s) => s.focusedFloorKey)
  const hoveredFloorKey = useViewStore((s) => s.hoveredFloorKey)
  const personHovered = usePeopleUi((s) => s.hoveredId !== null)

  useKeyboardShortcuts(floorKeys)
  useFollowUrlSync()

  // 1. Sync URL -> viewStore on initial load and external URL changes (e.g. Back/Forward or direct link)
  useEffect(() => {
    if (floorKeys.length === 0) return

    if (
      !initializedUrlRef.current ||
      (lastWrittenSearchRef.current !== null &&
        viewPart(location.search) !== viewPart(lastWrittenSearchRef.current))
    ) {
      const parsed = parseViewSearch(location.search, floorKeys)
      useViewStore.setState({
        mode: parsed.mode,
        focusedFloorKey: parsed.focusedFloorKey,
      })
      const canonical = serializeViewSearch(
        parsed.mode,
        parsed.focusedFloorKey,
        location.search,
      )
      lastWrittenSearchRef.current = canonical
      initializedUrlRef.current = true
      if (location.search !== canonical && !routerBusy) {
        setSearchParams(canonical.slice(1), { replace: true })
      }
    }
  }, [location.search, floorKeys, setSearchParams, routerBusy])

  // 2. R11: If the focused floor disappears after a config change, fall back to overview
  useEffect(() => {
    if (!initializedUrlRef.current || floorKeys.length === 0) return
    useViewStore.getState().ensureValidFloor(floorKeys)
  }, [floorKeys])

  // 3. Sync viewStore -> URL when mode or focusedFloorKey changes
  useEffect(() => {
    if (!initializedUrlRef.current || routerBusy) return
    const latest = useViewStore.getState()
    if (mode !== latest.mode || focusedFloorKey !== latest.focusedFloorKey) {
      return
    }
    const nextSearch = serializeViewSearch(
      mode,
      focusedFloorKey,
      location.search,
    )
    if (location.search !== nextSearch) {
      lastWrittenSearchRef.current = nextSearch
      setSearchParams(nextSearch.slice(1), { replace: true })
    }
  }, [mode, focusedFloorKey, location.search, setSearchParams, routerBusy])

  if (!config || !layout) {
    return null
  }

  return (
    <div
      data-office-canvas
      data-ready={ready ? 'true' : 'false'}
      data-context={recovery.status}
      data-quality={quality}
      data-assets={assets.settled ? 'ready' : 'loading'}
      data-camera-mode-state={mode}
      data-focused-floor={focusedFloorKey ?? ''}
      style={{ cursor: hoveredFloorKey || personHovered ? 'pointer' : 'default' }}
      className="relative h-[calc(100dvh-15.5rem)] min-h-[460px] w-full overflow-hidden rounded-[14px] border border-border bg-surface"
    >
      <Canvas
        key={recovery.canvasKey}
        frameloop={IS_E2E ? 'demand' : 'always'}
        shadows={
          IS_E2E ? true : settings.shadows === 'soft' ? 'soft' : settings.shadows === 'basic'
        }
        dpr={Math.min(dpr, dprCap)}
        onCreated={({ gl }) => {
          setReady(false)
          recovery.watch(gl.domElement)
        }}
        gl={{
          // P12: Khronos PBR Neutral keeps palette hues and base colours, and rolls off
          // sunlit highlights that used to clip to flat white.
          toneMapping: THREE.NeutralToneMapping,
          toneMappingExposure: 1,
          outputColorSpace: THREE.SRGBColorSpace,
          preserveDrawingBuffer: IS_DEBUG_ENABLED,
        }}
        camera={{ position: [14, 24, 52], fov: 35, near: 0.5, far: 320 }}
      >
        {!IS_E2E && settings.adaptive && (
          <PerformanceMonitor
            flipflops={3}
            onFallback={() => setDpr(1)}
            onChange={({ factor }) => {
              const nextDpr = Math.round((1 + factor) * 100) / 100
              setDpr(Math.min(dprCap, nextDpr))
            }}
          />
        )}
        <Environment />
        <Lights layout={layout} />
        <Building layout={layout} reducedMotion={reducedMotion} />
        <ShadowCoordinator layout={layout} />
        <People
          layout={layout}
          elevator={config.building.elevator}
          reducedMotion={reducedMotion}
        />
        <OfficeLife layout={layout} reducedMotion={reducedMotion} />
        <CameraRig layout={layout} reducedMotion={reducedMotion} />
        <SceneTelemetry
          floorKeys={floorKeys}
          onFirstFrame={() => setReady(true)}
          collectStats={IS_DEBUG_ENABLED || perfOverlay}
        />
      </Canvas>

      {perfOverlay ? <PerfOverlay /> : null}

      {/* HTML overlays: Tab order FloorPicker -> PeopleList -> CameraModeBar */}
      <div className="pointer-events-none absolute inset-4 flex flex-col justify-between gap-3">
        <div className="flex min-h-0 flex-1 items-start justify-between gap-4">
          <div className="flex max-h-full min-h-0 flex-col items-start gap-2">
            <div className="shrink-0">
              <FloorPicker floors={layout.floors} palette={config.palette} />
            </div>
            <PeopleList
              variant="panel"
              defaultCollapsed
              className="hidden min-h-0 shrink md:flex"
            />
          </div>
          <div className="@container flex min-w-0 flex-1 justify-center">
            <CameraModeBar floorKeys={floorKeys} />
          </div>
          {/* The simulator panel floats here (OfficePage). */}
          <div className="hidden w-60 shrink-0 lg:block" aria-hidden="true" />
        </div>

        <div className="flex items-end justify-between gap-4">
          <LoadProgress progress={assets} />
          <ActivityTicker />
          <ShortcutHint />
        </div>
      </div>

      <PersonDrawer placement="canvas" />

      {recovery.status !== 'ok' ? (
        <div
          role="status"
          data-context-overlay
          className="absolute inset-0 z-30 grid place-items-center bg-background/80 p-6 backdrop-blur-sm"
        >
          <div className="max-w-sm space-y-3 rounded-[14px] border border-border bg-surface p-5 text-center shadow-soft">
            <p className="text-sm">
              {recovery.status === 'lost' ? t.office.contextLost : t.office.contextFailed}
            </p>
            {recovery.status === 'failed' ? (
              <Button onClick={recovery.reload} data-reload-scene>
                {t.office.reloadScene}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}

export default OfficeCanvas
