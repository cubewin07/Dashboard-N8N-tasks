import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { getFeedClock } from '@/office/store'
import { useOfficePrefs } from '@/office/prefs'
import { visualLanguage } from '@/office/visualConfig'
import { dayLight, localMinutes, NOON, type DayLight } from './clock'
import { LIGHT_BASE, lightRig } from './Lights'
import { getSwatchColor, SCENE_PALETTE } from './palette'
import { hasSunIntensityChanged, hasSunMoved, requestShadowUpdate } from './shadowCache'
import { getSharedMaterials } from './assets/materials'
import { skyColors, updateSkyColors } from './sky'

/** Swatches the light leans towards at night and at dawn/dusk. */
const NIGHT_SWATCH = 'indigo_600'
const DARK_SWATCH = 'neutral_900'
const WARM_SWATCH = 'orange_500'
/**
 * Share of full brightness left at deepest night. P12: the office lights stay on, so
 * the interior keeps more fill (warm) while the sun becomes a dim, cool moon.
 */
const NIGHT_FLOOR = { hemi: 0.68, sun: 0.22, env: 0.3 } as const
/** P12: lamps and screens glow brighter at night; windows give off a faint warm light. */
export const NIGHT_GLOW = { emissiveDay: 0.9, emissiveNight: 1.6, glassNight: 0.22 } as const
const WINDOW_GLOW = new THREE.Color('#fde68a')

const sky = new THREE.Color(SCENE_PALETTE.skyBg)
const tmp = new THREE.Color()

/** Light colours for a day/night factor (noon reproduces the base look). */
export function applyDayLight(
  light: DayLight,
  out: {
    background: THREE.Color | null
    hemi: THREE.HemisphereLight | null
    sun: THREE.DirectionalLight | null
    scene?: THREE.Scene | null
    /** P12: sky dome / horizon colours to update from the background. */
    sky?: typeof skyColors | null
    /** P12: the shared emissive (lamps, screens) and glass materials. */
    glow?: { emissive: THREE.Material; glass: THREE.Material } | null
  },
): void {
  const night = 1 - light.daylight
  const nightTint = getSwatchColor(NIGHT_SWATCH)
  const warm = getSwatchColor(WARM_SWATCH)
  if (out.background) {
    out.background
      .copy(sky)
      .lerp(warm, light.warmth * 0.25)
      .lerp(nightTint, night * 0.35)
      .lerp(getSwatchColor(DARK_SWATCH), night * 0.55)
    if (out.sky) updateSkyColors(out.background, light.daylight, out.sky)
  }
  if (out.glow) {
    const emissive = out.glow.emissive as THREE.MeshStandardMaterial
    if (typeof emissive.emissiveIntensity === 'number') {
      emissive.emissiveIntensity =
        NIGHT_GLOW.emissiveDay + (NIGHT_GLOW.emissiveNight - NIGHT_GLOW.emissiveDay) * night
    }
    const glass = out.glow.glass as THREE.MeshStandardMaterial
    if (glass.emissive) {
      glass.emissive.copy(WINDOW_GLOW)
      glass.emissiveIntensity = NIGHT_GLOW.glassNight * night
    }
  }
  if (out.hemi) {
    out.hemi.intensity = LIGHT_BASE.hemi * (NIGHT_FLOOR.hemi + (1 - NIGHT_FLOOR.hemi) * light.daylight)
    out.hemi.color
      .copy(SCENE_PALETTE.hemiSky)
      .lerp(nightTint, night * 0.22)
      .lerp(WINDOW_GLOW, night * 0.28)
  }
  if (out.sun) {
    out.sun.intensity = LIGHT_BASE.sun * (NIGHT_FLOOR.sun + (1 - NIGHT_FLOOR.sun) * light.daylight)
    tmp.copy(SCENE_PALETTE.sunLight).lerp(warm, light.warmth * 0.5).lerp(nightTint, night * 0.5)
    out.sun.color.copy(tmp)
  }
  if (out.scene && typeof out.scene.environmentIntensity === 'number') {
    out.scene.environmentIntensity =
      LIGHT_BASE.env * (NIGHT_FLOOR.env + (1 - NIGHT_FLOOR.env) * light.daylight)
  }
}

export interface DayNightProps {
  reducedMotion?: boolean
}

/**
 * P05-T12 (R11, D7): cosmetic lighting by sim hour. With the toggle off,
 * or under reduced motion (no transitions, R14), lighting stays at noon.
 */
export function DayNight({ reducedMotion = false }: DayNightProps) {
  const enabled = useOfficePrefs((s) => s.dayNight) && !reducedMotion
  const scene = useThree((s) => s.scene)
  const invalidate = useThree((s) => s.invalidate)
  const appliedNoon = useRef(false)
  const lastIntensityRef = useRef<number>(LIGHT_BASE.sun)
  const lastSunPosRef = useRef<[number, number, number] | null>(null)

  useEffect(() => {
    invalidate()
  }, [enabled, invalidate])

  useFrame(() => {
    const background = scene.background instanceof THREE.Color ? scene.background : null
    const shared = getSharedMaterials()
    const target = {
      background,
      hemi: lightRig.hemi,
      sun: lightRig.sun,
      scene,
      sky: skyColors,
      glow: { emissive: shared.emissive, glass: shared.glass },
    }
    const sunPos = lightRig.sun
      ? ([lightRig.sun.position.x, lightRig.sun.position.y, lightRig.sun.position.z] as [
          number,
          number,
          number,
        ])
      : null
    if (sunPos && lastSunPosRef.current === null) {
      lastSunPosRef.current = sunPos
    }
    const sunMoved =
      sunPos !== null &&
      lastSunPosRef.current !== null &&
      hasSunMoved(lastSunPosRef.current, sunPos, 0.05)

    const feed = getFeedClock()
    if (!enabled || !feed) {
      if (!appliedNoon.current) {
        applyDayLight(NOON, target)
        appliedNoon.current = true
        if (
          sunMoved ||
          hasSunIntensityChanged(lastIntensityRef.current, LIGHT_BASE.sun, 0.05)
        ) {
          lastIntensityRef.current = LIGHT_BASE.sun
          if (sunPos) lastSunPosRef.current = sunPos
          requestShadowUpdate()
        }
      }
      return
    }
    appliedNoon.current = false
    const { dawn, dusk } = visualLanguage.dayNight
    const dl = dayLight(localMinutes(feed.nowMs), dawn, dusk)
    applyDayLight(dl, target)

    const currentIntensity = lightRig.sun?.intensity ?? LIGHT_BASE.sun
    if (
      sunMoved ||
      hasSunIntensityChanged(lastIntensityRef.current, currentIntensity, 0.05)
    ) {
      lastIntensityRef.current = currentIntensity
      if (sunPos) lastSunPosRef.current = sunPos
      requestShadowUpdate()
    }
  })

  return null
}
