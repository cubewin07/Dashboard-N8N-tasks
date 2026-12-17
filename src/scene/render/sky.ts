import * as THREE from 'three'
import { getSwatchColor, SCENE_PALETTE } from './palette'

/**
 * Sky colours (P12), shared by reference: `DayNight` writes them, the sky dome and
 * the ground's horizon fade read them as shader uniforms, so nothing is copied per
 * frame. Linear colour space, like every `THREE.Color`.
 */
export const skyColors = {
  zenith: new THREE.Color(),
  horizon: new THREE.Color(),
  ground: new THREE.Color(),
}

/** Haze (lighter) at the horizon, a little blue overhead, a muted band below it. */
const SKY_MIX = {
  horizonLift: 0.55,
  zenithBlue: 0.58,
  groundShade: 0.1,
} as const

const white = new THREE.Color(1, 1, 1)
const blue = getSwatchColor('sky_500')
const slate = SCENE_PALETTE.groundLawn

/**
 * Sky gradient from the scene background (which `DayNight` already tints for the
 * hour) and how much daylight there is (0 night … 1 day). At night the haze and the
 * blue fade, so the sky darkens with the background instead of glowing.
 */
export function updateSkyColors(
  background: THREE.Color,
  daylight: number,
  out: typeof skyColors = skyColors,
): void {
  const d = Math.max(0, Math.min(1, daylight))
  out.horizon.copy(background).lerp(white, SKY_MIX.horizonLift * (0.25 + 0.75 * d))
  out.zenith.copy(background).lerp(blue, SKY_MIX.zenithBlue * d)
  out.ground.copy(out.horizon).lerp(slate, SKY_MIX.groundShade)
}

updateSkyColors(new THREE.Color(SCENE_PALETTE.skyBg), 1)
