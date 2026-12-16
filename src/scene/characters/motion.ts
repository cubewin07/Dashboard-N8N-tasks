/**
 * Animation policy for rigged characters (P12): which clip to keep while the body
 * still moves, how fast the walk cycle runs, how long two clips blend, and where a
 * loop starts. Pure functions, unit-tested; `CharacterVisual` applies them.
 */

/** Walk clips are authored at this ground speed (`library.json` `speedMps`). */
export const WALK_CLIP_SPEED_MPS = 1.3

/** Standing loops that may keep showing the walk cycle while the body slides to a stop. */
const HOLDABLE = new Set(['idle', 'think', 'elevator_wait'])

/** Start / stop showing the walk cycle above / below these ground speeds (m/s). */
export const HOLD_ENTER_MPS = 0.5
export const HOLD_EXIT_MPS = 0.22

/**
 * Whether to show the walk cycle instead of a standing loop, given the body's real
 * ground speed. Hysteresis: `wasHolding` keeps it on until the speed falls clearly.
 */
export function holdLocomotion(
  clip: string,
  seated: boolean,
  groundSpeed: number,
  wasHolding: boolean,
): boolean {
  if (seated || !HOLDABLE.has(clip)) return false
  return wasHolding ? groundSpeed > HOLD_EXIT_MPS : groundSpeed > HOLD_ENTER_MPS
}

/**
 * Walk cycle rate for a ground speed, so a stride covers the ground it should
 * (no skating at 30× / 120× sim speed or while easing in). A small floor keeps the
 * legs visibly stepping on the first frames of a start.
 */
export function walkTimeScale(groundSpeed: number): number {
  if (!(groundSpeed > 0)) return 0.35
  return Math.min(3, Math.max(0.35, groundSpeed / WALK_CLIP_SPEED_MPS))
}

const SEATED = new Set(['sit_idle', 'sit_type', 'sit_read', 'sit_phone', 'sleep_desk', 'sofa_sit'])
const WALKS = new Set(['walk', 'carry_walk'])
const ONE_SHOTS = new Set(['wave', 'celebrate', 'frustrated'])

/**
 * Blend time (s) from one clip to the next. Big body changes (sitting down, lying
 * down) take longer than switching between two standing loops.
 */
export function crossfadeSeconds(from: string | null, to: string): number {
  if (from === null || from === to) return 0.25
  if (from === 'sleep_bed' || to === 'sleep_bed') return 0.6
  const seatedFrom = SEATED.has(from)
  const seatedTo = SEATED.has(to)
  if (seatedFrom !== seatedTo) return 0.45
  if (seatedFrom && seatedTo) return 0.35
  if (WALKS.has(from) && WALKS.has(to)) return 0.2
  if (ONE_SHOTS.has(to)) return 0.2
  if (ONE_SHOTS.has(from)) return 0.3
  if (WALKS.has(from) || WALKS.has(to)) return 0.28
  return 0.3
}

/** Small deterministic hash of a seed and a clip name to a fraction in [0, 1). */
function phaseFraction(seed: number, clip: string): number {
  let h = (seed ^ 0x9e3779b9) >>> 0
  for (let i = 0; i < clip.length; i += 1) {
    h = Math.imul(h ^ clip.charCodeAt(i), 0x01000193) >>> 0
  }
  h ^= h >>> 15
  h = Math.imul(h, 0x2c1b3c6d) >>> 0
  h ^= h >>> 12
  return (h >>> 0) / 4294967296
}

/**
 * Where a newly started clip begins (seconds into it):
 * - walk ↔ carry_walk continues the stride of the clip it replaces;
 * - another loop starts at a per-person phase (`seed`), so a room of people does
 *   not breathe or type in unison;
 * - one-shots (`seed` null) start at the beginning.
 */
export function clipStartPhase(
  clip: string,
  previousClip: string | null,
  previousTime: number,
  duration: number,
  seed: number | null,
): number {
  if (!(duration > 0)) return 0
  if (previousClip !== null && WALKS.has(clip) && WALKS.has(previousClip)) {
    const t = previousTime % duration
    return t < 0 ? t + duration : t
  }
  if (seed === null) return 0
  return phaseFraction(seed, clip) * duration
}
