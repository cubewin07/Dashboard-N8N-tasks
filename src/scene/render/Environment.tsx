import { useEffect, useMemo, useSyncExternalStore } from 'react'
import { invalidate, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { LIGHT_BASE } from './Lights'
import { SCENE_PALETTE } from './palette'
import { skyColors } from './sky'
import { SkyDome } from './SkyDome'
import {
  createProceduralEnvironment,
  type ProceduralEnvironmentResult,
} from './proceduralEnvironment'

const IS_E2E = Boolean(import.meta.env.VITE_E2E)
const IS_DEBUG_ENABLED =
  import.meta.env.DEV || IS_E2E || Boolean(import.meta.env.VITE_DEBUG)

export const UNLIT_QUAD_POS = [-18, 5, 5] as const

let unlitQuadVisible = false
const quadListeners = new Set<() => void>()

export function setUnlitQuadVisible(visible: boolean): void {
  if (!IS_DEBUG_ENABLED || unlitQuadVisible === visible) return
  unlitQuadVisible = visible
  for (const listener of quadListeners) listener()
  try {
    invalidate()
  } catch {
    // Outside R3F context
  }
}

function subscribeUnlitQuad(listener: () => void): () => void {
  quadListeners.add(listener)
  return () => quadListeners.delete(listener)
}

function getUnlitQuadVisible(): boolean {
  return unlitQuadVisible
}

function bindSceneEnvironment(
  targetScene: THREE.Scene,
  env: ProceduralEnvironmentResult | null,
  intensity: number,
): () => void {
  const envTexture = env?.texture ?? null
  targetScene.environment = envTexture
  targetScene.environmentIntensity = intensity
  return () => {
    if (targetScene.environment === envTexture) {
      targetScene.environment = null
    }
    env?.dispose()
  }
}

/** P12 outer land: a ring from just inside the plaza (r 44–46) out to `radius`, melting into the horizon haze between `start` and `end` (m from the centre). */
export const GROUND_FADE = { inner: 43.5, radius: 170, start: 46, end: 135 } as const

/**
 * The land around the plaza: lit and shadowed like everything else, then blended
 * into the sky's horizon colour with distance, so the world has no hard edge.
 */
function makeHorizonGroundMaterial(): THREE.MeshStandardMaterial {
  const material = new THREE.MeshStandardMaterial({
    color: SCENE_PALETTE.groundLawn,
    roughness: 0.95,
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uHorizon = { value: skyColors.horizon }
    shader.uniforms.uFade = { value: new THREE.Vector2(GROUND_FADE.start, GROUND_FADE.end) }
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vGroundWorld;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvGroundWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform vec3 uHorizon;\nuniform vec2 uFade;\nvarying vec3 vGroundWorld;',
      )
      .replace(
        '#include <tonemapping_fragment>',
        [
          'float groundFade = smoothstep(uFade.x, uFade.y, length(vGroundWorld.xz));',
          'gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizon, groundFade);',
          '#include <tonemapping_fragment>',
        ].join('\n'),
      )
  }
  material.customProgramCacheKey = () => 'horizon-ground'
  return material
}

export function Environment() {
  const { gl, scene } = useThree()
  const showUnlitQuad = useSyncExternalStore(
    subscribeUnlitQuad,
    getUnlitQuadVisible,
    getUnlitQuadVisible,
  )

  useEffect(() => {
    const env = createProceduralEnvironment(gl)
    return bindSceneEnvironment(scene, env, LIGHT_BASE.env)
  }, [gl, scene])

  const horizonGround = useMemo(() => makeHorizonGroundMaterial(), [])
  useEffect(() => () => horizonGround.dispose(), [horizonGround])

  return (
    <>
      <color attach="background" args={[SCENE_PALETTE.skyBg]} />
      <SkyDome />
      <group name="environment">
        {/* Ground plaza disc centred on origin */}
        <mesh position={[0, -0.34, 0]} receiveShadow>
          <cylinderGeometry args={[44, 46, 0.08, 48]} />
          <meshStandardMaterial color={SCENE_PALETTE.groundDisc} roughness={0.95} />
        </mesh>

        {/* Land beyond the plaza, fading into the horizon (P12) */}
        <mesh
          name="horizon-ground"
          position={[0, -0.38, 0]}
          rotation={[-Math.PI / 2, 0, 0]}
          receiveShadow
          material={horizonGround}
        >
          {/* A ring from just under the plaza's edge: nothing is shaded twice beneath the plaza. */}
          <ringGeometry args={[GROUND_FADE.inner, GROUND_FADE.radius, 72, 1]} />
        </mesh>

        {/* Acceptance reference: unlit palette swatch jade_600 quad (#0F766E, palette3d.json) */}
        {IS_DEBUG_ENABLED && showUnlitQuad && (
          <mesh
            name="debug-unlit-jade-quad"
            position={UNLIT_QUAD_POS}
            rotation={[-0.35, 0.45, 0.15]}
          >
            <planeGeometry args={[3, 3]} />
            <meshBasicMaterial color="#0F766E" toneMapped={false} fog={false} />
          </mesh>
        )}
      </group>
    </>
  )
}
