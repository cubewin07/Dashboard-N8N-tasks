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

/**
 * P12: each person plays standing and seated loops a little faster or slower
 * (±8 %), so a room that started out of phase also drifts apart over time instead
 * of breathing in a fixed pattern. Walks keep the speed-matched rate; one-shots 1.
 */
export function loopRate(seed: number, clip: string): number {
  if (WALKS.has(clip) || ONE_SHOTS.has(clip)) return 1
  return 0.92 + phaseFraction(seed ^ 0x51ed27, clip) * 0.16
}

/** Turn (rad) from a heading `yaw` to the point (dx, dz) away, wrapped to [-π, π]. */
export function bearing(yaw: number, dx: number, dz: number): number {
  let a = Math.atan2(dx, dz) - yaw
  while (a > Math.PI) a -= 2 * Math.PI
  while (a < -Math.PI) a += 2 * Math.PI
  return a
}

/** How far people notice others (m) and how far the neck turns toward them (rad). */
export const GAZE_RANGE_M = 3.2
export const GAZE_MAX_TURN = 0.7

/**
 * How interesting another person is to look at, 0 = not at all. Closer is better,
 * someone in front beats someone at the edge of view, a passer-by (moving) beats
 * someone standing still, and nobody looks behind themselves or at another floor.
 */
export function gazeScore(
  self: { x: number; y: number; z: number; yaw: number },
  other: { x: number; y: number; z: number },
  moving: boolean,
): number {
  if (Math.abs(other.y - self.y) > 1) return 0
  const dx = other.x - self.x
  const dz = other.z - self.z
  const d = Math.hypot(dx, dz)
  if (d < 0.25 || d > GAZE_RANGE_M) return 0
  const turn = Math.abs(bearing(self.yaw, dx, dz))
  if (turn > 1.45) return 0
  const front = Math.cos(turn * 0.9)
  return (1 - d / GAZE_RANGE_M) * front * (moving ? 1.6 : 1)
}

/** Neck turn toward a target at `turn` rad, scaled by how free the pose is. */
export function gazeTurn(turn: number, poseWeight: number, motion: number): number {
  if (motion === 0 || poseWeight === 0) return 0
  return Math.max(-GAZE_MAX_TURN, Math.min(GAZE_MAX_TURN, turn * 0.8)) * poseWeight * motion
}

/**
 * How much a clip lets the head turn toward someone: free when standing or sitting
 * back, less when typing or reading (eyes on work, a short glance), none while
 * sleeping, during gestures that aim the head, or on the move (the walk lead does).
 */
export function gazePoseWeight(clip: string): number {
  switch (clip) {
    case 'idle':
    case 'elevator_wait':
    case 'drink':
    case 'sit_idle':
    case 'sofa_sit':
    case 'think':
      return 1
    case 'stand_talk_a':
    case 'stand_talk_b':
      return 0.5
    case 'sit_type':
    case 'sit_read':
    case 'sit_phone':
      return 0.55
    default:
      return 0
  }
}
