/**
 * Animation policy for rigged characters (P12): which clip to keep while the body
 * still moves, how fast the walk cycle runs, how long two clips blend, and where a
 * loop starts. Pure functions, unit-tested; `CharacterVisual` applies them.
 */

import { TUNING } from '@/scene/director/tuning'

/** Walk clips are authored at this ground speed (`library.json` `speedMps`). */
export const WALK_CLIP_SPEED_MPS = 1.3

/** Standing loops that may keep showing the walk cycle while the body slides to a stop. */
const HOLDABLE = new Set(['idle', 'think', 'listen', 'elevator_wait'])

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

const SEATED = new Set([
  'sit_idle',
  'sit_type',
  'sit_read',
  'sit_phone',
  'sleep_desk',
  'sofa_sit',
  'sit_talk',
  'sit_listen',
  'sit_pleased',
  'sit_frustrated',
  'sit_eat',
  'sit_lean_back',
  'sit_stretch',
])
const WALKS = new Set(['walk', 'carry_walk'])
const ONE_SHOTS = new Set(['wave', 'celebrate', 'frustrated', 'sit_pleased', 'sit_stretch'])

/** P12-T11: small one-shots slipped into long idles and seated work. */
export const FIDGETS_STANDING = ['fidget_stretch', 'fidget_watch', 'fidget_scratch'] as const
export const FIDGETS_SEATED = ['sit_stretch'] as const
const FIDGET_CLIPS = new Set<string>([...FIDGETS_STANDING, ...FIDGETS_SEATED])
/** Bases a fidget may interrupt: nothing held, nobody talking. */
const FIDGET_BASES_STANDING = new Set(['idle', 'elevator_wait'])
const FIDGET_BASES_SEATED = new Set(['sit_idle', 'sit_type'])
/** Crossfade into and out of a fidget (s). */
export const FIDGET_FADE_S = 0.4
/** Seconds of the same base pose between fidgets. */
export const FIDGET_MIN_GAP_S = 15
export const FIDGET_MAX_GAP_S = 40
/** Seated people fidget less often (the only seated fidget is a big stretch). */
export const FIDGET_SEATED_GAP_SCALE = 1.5

/**
 * Blend time (s) from one clip to the next. Big body changes (sitting down, lying
 * down) take longer than switching between two standing loops.
 */
export function crossfadeSeconds(from: string | null, to: string): number {
  if (from === null || from === to) return 0.25
  if (from === 'sleep_bed' || to === 'sleep_bed') return 0.6
  if (FIDGET_CLIPS.has(from) || FIDGET_CLIPS.has(to)) return FIDGET_FADE_S
  const seatedFrom = SEATED.has(from)
  const seatedTo = SEATED.has(to)
  // Sitting down and getting up blend over the director's lowering time, so the hips travel.
  if (seatedFrom !== seatedTo) return TUNING.sitDownSeconds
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
/** How far round someone may be to be glanced at, and to be talked to (rad). */
export const GAZE_VIEW_RAD = 1.45
export const CONVERSATION_VIEW_RAD = 2.2

/**
 * How interesting another person is to look at, 0 = not at all. Closer is better,
 * someone in front beats someone at the edge of view, a passer-by (moving) beats
 * someone standing still, and nobody looks behind themselves or at another floor.
 */
export function gazeScore(
  self: { x: number; y: number; z: number; yaw: number },
  other: { x: number; y: number; z: number },
  moving: boolean,
  view: number = GAZE_VIEW_RAD,
): number {
  if (Math.abs(other.y - self.y) > 1) return 0
  const dx = other.x - self.x
  const dz = other.z - self.z
  const d = Math.hypot(dx, dz)
  if (d < 0.25 || d > GAZE_RANGE_M) return 0
  const turn = Math.abs(bearing(self.yaw, dx, dz))
  if (turn > view) return 0
  // A partner beside or slightly behind still counts, just less than one in front.
  const front = Math.max(0.1, Math.cos(turn * 0.9))
  return (1 - d / GAZE_RANGE_M) * front * (moving ? 1.6 : 1)
}

/** Neck turn toward a target at `turn` rad, scaled by how free the pose is. */
export function gazeTurn(turn: number, poseWeight: number, motion: number): number {
  if (motion === 0 || poseWeight === 0) return 0
  return Math.max(-GAZE_MAX_TURN, Math.min(GAZE_MAX_TURN, turn * 0.8)) * poseWeight * motion
}

const CONVERSATION = new Set(['stand_talk_a', 'stand_talk_b', 'listen', 'sit_talk', 'sit_listen'])

/** In a conversation people keep looking at each other instead of glancing away. */
export function inConversation(clip: string): boolean {
  return CONVERSATION.has(clip)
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
    case 'listen':
    case 'sit_listen':
      return 1
    case 'stand_talk_a':
    case 'stand_talk_b':
    case 'sit_talk':
      return 0.5
    case 'sit_type':
    case 'sit_read':
    case 'sit_phone':
      return 0.55
    default:
      return 0
  }
}


export interface FidgetState {
  /** Seconds left before the next fidget. */
  wait: number
  /** The fidget playing now, or null. */
  clip: string | null
  /** Seconds of it left. */
  left: number
  /** Base clip the wait is counting on. */
  base: string | null
  /** Fidgets played so far (varies the pick and the gap). */
  count: number
}

function fidgetGap(seed: number, count: number, baseClip: string | null): number {
  const scale = baseClip !== null && FIDGET_BASES_SEATED.has(baseClip) ? FIDGET_SEATED_GAP_SCALE : 1
  return scale * (FIDGET_MIN_GAP_S + phaseFraction(seed ^ 0x2f6b1d, `gap${count}`) * (FIDGET_MAX_GAP_S - FIDGET_MIN_GAP_S))
}

export function createFidgetState(seed: number): FidgetState {
  // The first one comes sooner and at a different moment for everyone.
  return { wait: 3 + phaseFraction(seed ^ 0x7c3a, 'first') * FIDGET_MAX_GAP_S, clip: null, left: 0, base: null, count: 0 }
}

/** Fidgets this base pose allows (empty when it must not be interrupted). */
export function fidgetsFor(baseClip: string): readonly string[] {
  if (FIDGET_BASES_STANDING.has(baseClip)) return FIDGETS_STANDING
  if (FIDGET_BASES_SEATED.has(baseClip)) return FIDGETS_SEATED
  return []
}

/**
 * P12-T11: advance one person's fidget clock and return the fidget to play instead
 * of `baseClip` this frame, or null. A person who keeps the same eligible pose for
 * 15-40 s (seated 1.5x longer) does one small thing (stretch, check the watch, scratch their head); a pose
 * change cancels it at once. Frozen when `dt` is 0 (paused) and off when `motion` is 0.
 */
export function stepFidget(
  state: FidgetState,
  seed: number,
  baseClip: string,
  dt: number,
  motion: number,
  durationOf: (clip: string) => number,
): string | null {
  const options = motion > 0 ? fidgetsFor(baseClip) : []
  if (state.base !== baseClip || options.length === 0) {
    if (state.base !== baseClip) state.wait = Math.max(state.wait, fidgetGap(seed, state.count, baseClip) * 0.5)
    state.base = baseClip
    state.clip = null
    return null
  }
  if (dt <= 0) return state.clip
  if (state.clip !== null) {
    state.left -= dt
    if (state.left > FIDGET_FADE_S) return state.clip
    state.clip = null
    state.wait = fidgetGap(seed, state.count, baseClip)
    return null
  }
  state.wait -= dt
  if (state.wait > 0) return null
  const pick = options[Math.floor(phaseFraction(seed ^ 0x45d9f3, `pick${state.count}`) * options.length)]!
  state.count += 1
  state.clip = pick
  state.left = durationOf(pick)
  return pick
}

/**
 * P12-T14 turn steps. A person turning on the spot steps round instead of
 * pivoting on glued feet: the walk cycle is blended in, in place, by how fast
 * the body turns. Renderer only (the director just sets a heading).
 */
export const TURN_STEP_BASES: ReadonlySet<string> = new Set([
  'idle',
  'elevator_wait',
  'stand_talk_a',
  'stand_talk_b',
  'listen',
  'think',
])
/** Below this turn rate (rad/s) the feet stay put (a glance, a small correction). */
export const TURN_STEP_FROM = 0.9
/** At this turn rate (rad/s) the steps are at full weight. */
export const TURN_STEP_FULL = 3.2
/** Most the walk cycle may weigh against the standing pose (1 = half and half; 0.6 = short shuffling steps). */
export const TURN_STEP_MAX = 0.6
/** Steps start quickly and settle a little slower (1/s). */
export const TURN_STEP_RISE = 12
export const TURN_STEP_FALL = 5
/** Stepping cadence while turning, relative to the walk clip. */
export const TURN_STEP_TIME_SCALE = 1.3

/**
 * Weight of the turn steps this frame, eased from `current`. `baseClip` is the
 * pose being played ('holding' when something is in the hands); 0 when paused,
 * under reduced motion or in any other pose.
 */
export function stepTurnWeight(
  current: number,
  turnRate: number,
  baseClip: string,
  dt: number,
  motion: number,
): number {
  if (motion === 0) return 0
  if (dt <= 0) return current
  const eligible = TURN_STEP_BASES.has(baseClip)
  const rate = Math.abs(turnRate)
  const t = eligible ? Math.min(1, Math.max(0, (rate - TURN_STEP_FROM) / (TURN_STEP_FULL - TURN_STEP_FROM))) : 0
  const target = t * t * (3 - 2 * t) * TURN_STEP_MAX * motion
  const k = 1 - Math.exp(-(target > current ? TURN_STEP_RISE : TURN_STEP_FALL) * dt)
  const next = current + (target - current) * k
  return next < 1e-3 && target === 0 ? 0 : next
}

/**
 * P12-T15: sitting down and getting up bend the trunk forward, over the feet,
 * instead of the body sinking straight down. Peak forward lean of the `Spine`
 * bone (rad, ~22°), on top of the clips' own crossfade.
 */
export const SIT_LEAN_RAD = 0.38

/** True for clips played sitting (or lying at a desk / on a sofa). */
export function isSeatedClip(clip: string | null): boolean {
  return clip !== null && SEATED.has(clip)
}

/**
 * Forward lean (rad) at `progress` (0..1) through a sit-down or get-up: rises
 * and falls with the hips' travel, peaking halfway.
 */
export function sitLeanAt(progress: number, motion: number): number {
  if (!(progress > 0) || progress >= 1 || motion === 0) return 0
  return Math.sin(Math.PI * progress) ** 1.5 * SIT_LEAN_RAD * motion
}

/**
 * How much of the floor correction applies at `progress` through a sit-down or
 * get-up: all of it in between, none at either end, where the clips' own foot
 * heights hold.
 */
export function sitFootWeight(progress: number, motion: number): number {
  if (!(progress > 0) || progress >= 1 || motion === 0) return 0
  return Math.min(1, Math.sin(Math.PI * progress) * 2.5)
}
