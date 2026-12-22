import { shortestArc } from './capsulePose'

/**
 * Render-side locomotion (P12): the director moves people at a constant speed
 * on a 10 Hz tick and stops them dead; this layer gives the body mass. It runs
 * per frame on the already interpolated world position and only shapes how the
 * body follows it:
 *
 * - position: a critically damped spring, so walking starts and stops with a
 *   short ease and path corners are rounded. The lag is capped (`maxLag`), so a
 *   body never drifts far enough from the director's path to clip furniture.
 * - facing: an angular spring; while walking the body faces where it actually
 *   moves (the rounded path), otherwise the director's heading (desk, chat…).
 * - speed: the ground actually covered per second, which drives the walk
 *   cycle rate so feet do not skate at higher sim speeds or while easing.
 * - lean / bank: under-damped springs, forward on acceleration (back a little
 *   when braking), sideways into turns. Zero when seated or for reduced motion.
 *
 * Pure TypeScript, no three.js, no clocks: `dt` comes in, state goes out.
 */
export const LOCOMOTION = {
  /** Position spring smooth time (s). Lower follows the director more tightly. */
  posSmoothTime: 0.11,
  /** Most the body may trail the director's position (m). */
  maxLag: 0.22,
  /** A jump larger than this is a teleport (stairs, fade, snap): no easing (m). */
  snapDistance: 1.2,
  /** Facing spring smooth time (s). */
  yawSmoothTime: 0.1,
  /**
   * P12-T14: facing smooth time (s) for a person turning on the spot. The director
   * turns at up to 13 rad/s; people standing take about 0.6 s for half a turn, and
   * their feet step through it (the renderer's turn steps).
   */
  yawSmoothTimeStanding: 0.17,
  /** Ground speed (m/s) range over which the standing turn gives way to the walking one. */
  standingTurnSpeed: [0.1, 0.6] as const,
  /** Rate (1/s) the measured ground speed is smoothed with. */
  speedRate: 14,
  /** Rate (1/s) the forward acceleration is smoothed with. */
  accelRate: 9,
  /** Below this ground speed (m/s) the director's heading wins over the velocity heading. */
  faceVelocityFrom: 0.35,
  /** At or above this ground speed (m/s) the velocity heading fully wins. */
  faceVelocityFull: 0.9,
  lean: {
    /** Upright lean (rad) per m/s of steady walking. */
    perSpeed: 0.035,
    /** Extra lean (rad) per m/s² of forward acceleration. */
    perAccel: 0.018,
    min: -0.07,
    max: 0.13,
  },
  bank: {
    /** Roll (rad) per (rad/s × m/s) of turning while moving. */
    perTurnSpeed: 0.045,
    max: 0.12,
  },
  /** Spring for lean and bank: slightly under-damped, so a stop settles with a small sway. */
  tilt: { omega: 13, zeta: 0.62 },
  /** Largest step the integrators take at once (s); bigger frames are sub-stepped. */
  maxStep: 1 / 30,
  /**
   * Springs only approach their target; inside these limits they land on it and stop, so a
   * paused or seated body is exactly still (and on-demand rendering can go idle).
   */
  rest: { distance: 1e-4, speed: 1e-3, angle: 1e-4, angularSpeed: 1e-3 },
} as const

export interface LocomotionState {
  ready: boolean
  x: number
  z: number
  vx: number
  vz: number
  yaw: number
  yawVel: number
  /** Measured ground speed (m/s, smoothed). */
  speed: number
  /** Forward acceleration (m/s², smoothed). */
  accel: number
  lean: number
  leanVel: number
  bank: number
  bankVel: number
  floorIndex: number
}

export interface LocomotionTarget {
  x: number
  z: number
  /** World yaw the director asks for (three.js `rotation.y`). */
  yaw: number
  floorIndex: number
  /** 0 hidden … 1 solid: a hidden person is placed, not eased. */
  opacity: number
  seated: boolean
  /** Walking along a path: face the direction of travel. */
  walking: boolean
  /** In an elevator car: follow the car exactly. */
  riding: boolean
}

export function createLocomotionState(): LocomotionState {
  return {
    ready: false,
    x: 0,
    z: 0,
    vx: 0,
    vz: 0,
    yaw: 0,
    yawVel: 0,
    speed: 0,
    accel: 0,
    lean: 0,
    leanVel: 0,
    bank: 0,
    bankVel: 0,
    floorIndex: 0,
  }
}

/**
 * Critically damped spring towards `target` (Game Programming Gems 4, 1.10).
 * Stable for any `dt`. Returns the new value and writes the velocity to `out.v`.
 */
export function smoothDamp(
  current: number,
  target: number,
  velocity: number,
  smoothTime: number,
  dt: number,
  out: { v: number },
): number {
  if (!(dt > 0)) {
    out.v = velocity
    return current
  }
  const omega = 2 / Math.max(1e-4, smoothTime)
  const x = omega * dt
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x)
  const change = current - target
  const temp = (velocity + omega * change) * dt
  out.v = (velocity - omega * temp) * exp
  return target + (change + temp) * exp
}

/** One semi-implicit Euler step of a damped spring; returns [value, velocity] via `out`. */
function springStep(
  value: number,
  velocity: number,
  target: number,
  dt: number,
  out: { x: number; v: number },
): void {
  const { omega, zeta } = LOCOMOTION.tilt
  const accel = omega * omega * (target - value) - 2 * zeta * omega * velocity
  const v = velocity + accel * dt
  out.v = v
  out.x = value + v * dt
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

/** Frame-rate independent blend factor 1 − e^(−rate·dt). */
function follow(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt)
}

const tmpV = { v: 0 }
const tmpS = { x: 0, v: 0 }

/** True once every spring has landed: nothing will change until the target moves. */
export function atRest(s: LocomotionState): boolean {
  return (
    s.vx === 0 &&
    s.vz === 0 &&
    s.yawVel === 0 &&
    s.speed === 0 &&
    s.accel === 0 &&
    s.leanVel === 0 &&
    s.bankVel === 0
  )
}

/** Place the body exactly on the target, at rest. */
export function snapLocomotion(s: LocomotionState, t: LocomotionTarget): void {
  s.ready = true
  s.x = t.x
  s.z = t.z
  s.vx = 0
  s.vz = 0
  s.yaw = t.yaw
  s.yawVel = 0
  s.speed = 0
  s.accel = 0
  s.lean = 0
  s.leanVel = 0
  s.bank = 0
  s.bankVel = 0
  s.floorIndex = t.floorIndex
}

/**
 * Advance one person by `dt` real seconds towards the director's target.
 * `motion` is 1 normally and 0 for reduced motion (no lean or bank).
 */
export function stepLocomotion(
  s: LocomotionState,
  t: LocomotionTarget,
  dt: number,
  motion: number,
): void {
  const dx = t.x - s.x
  const dz = t.z - s.z
  if (
    !s.ready ||
    t.opacity < 0.02 ||
    t.floorIndex !== s.floorIndex ||
    dx * dx + dz * dz > LOCOMOTION.snapDistance * LOCOMOTION.snapDistance
  ) {
    snapLocomotion(s, t)
    return
  }
  if (!(dt > 0)) return

  const px = s.x
  const pz = s.z

  if (t.riding) {
    // The car carries everyone: no trailing behind its walls.
    s.x = t.x
    s.z = t.z
    s.vx = 0
    s.vz = 0
  } else {
    s.x = smoothDamp(s.x, t.x, s.vx, LOCOMOTION.posSmoothTime, dt, tmpV)
    s.vx = tmpV.v
    s.z = smoothDamp(s.z, t.z, s.vz, LOCOMOTION.posSmoothTime, dt, tmpV)
    s.vz = tmpV.v
    const lx = s.x - t.x
    const lz = s.z - t.z
    const lag = Math.hypot(lx, lz)
    if (lag > LOCOMOTION.maxLag) {
      const k = LOCOMOTION.maxLag / lag
      s.x = t.x + lx * k
      s.z = t.z + lz * k
    }
    const { rest } = LOCOMOTION
    if (Math.abs(s.x - t.x) < rest.distance && Math.abs(s.vx) < rest.speed) {
      s.x = t.x
      s.vx = 0
    }
    if (Math.abs(s.z - t.z) < rest.distance && Math.abs(s.vz) < rest.speed) {
      s.z = t.z
      s.vz = 0
    }
  }

  // Ground actually covered this frame, smoothed; its change is the acceleration.
  const mx = s.x - px
  const mz = s.z - pz
  const rawSpeed = Math.hypot(mx, mz) / dt
  const prevSpeed = s.speed
  s.speed += (rawSpeed - s.speed) * follow(LOCOMOTION.speedRate, dt)
  if (s.speed < 1e-3) s.speed = 0
  const rawAccel = (s.speed - prevSpeed) / dt
  s.accel += (rawAccel - s.accel) * follow(LOCOMOTION.accelRate, dt)
  if (Math.abs(s.accel) < LOCOMOTION.rest.speed) s.accel = 0

  // Facing: the director's heading, or the direction of travel while walking.
  let targetYaw = t.yaw
  if (t.walking && !t.seated && rawSpeed > 1e-3) {
    const w = smoothstep(LOCOMOTION.faceVelocityFrom, LOCOMOTION.faceVelocityFull, s.speed)
    if (w > 0) {
      const travelYaw = Math.atan2(mx, mz)
      targetYaw = t.yaw + shortestArc(t.yaw, travelYaw) * w
    }
  }
  const unwrapped = s.yaw + shortestArc(s.yaw, targetYaw)
  const standing =
    t.seated || t.riding || motion === 0
      ? 0
      : 1 - smoothstep(LOCOMOTION.standingTurnSpeed[0], LOCOMOTION.standingTurnSpeed[1], s.speed)
  const yawTime = LOCOMOTION.yawSmoothTime + (LOCOMOTION.yawSmoothTimeStanding - LOCOMOTION.yawSmoothTime) * standing
  s.yaw = smoothDamp(s.yaw, unwrapped, s.yawVel, yawTime, dt, tmpV)
  s.yawVel = tmpV.v
  if (Math.abs(s.yaw - unwrapped) < LOCOMOTION.rest.angle && Math.abs(s.yawVel) < LOCOMOTION.rest.angularSpeed) {
    s.yaw = unwrapped
    s.yawVel = 0
  }
  // Keep the angle bounded so it never loses precision over a long session.
  if (s.yaw > Math.PI * 4 || s.yaw < -Math.PI * 4) s.yaw = Math.atan2(Math.sin(s.yaw), Math.cos(s.yaw))

  // Lean forward with speed and acceleration, bank into turns; upright when seated.
  const { lean, bank } = LOCOMOTION
  const upright = t.seated || t.riding || motion === 0
  const leanTarget = upright
    ? 0
    : clamp(s.speed * lean.perSpeed + s.accel * lean.perAccel, lean.min, lean.max) * motion
  const bankTarget = upright
    ? 0
    : clamp(-s.yawVel * s.speed * bank.perTurnSpeed, -bank.max, bank.max) * motion

  let remaining = dt
  while (remaining > 1e-6) {
    const h = Math.min(remaining, LOCOMOTION.maxStep)
    springStep(s.lean, s.leanVel, leanTarget, h, tmpS)
    s.lean = tmpS.x
    s.leanVel = tmpS.v
    springStep(s.bank, s.bankVel, bankTarget, h, tmpS)
    s.bank = tmpS.x
    s.bankVel = tmpS.v
    remaining -= h
  }
  const { rest } = LOCOMOTION
  if (Math.abs(s.lean - leanTarget) < rest.angle && Math.abs(s.leanVel) < rest.angularSpeed) {
    s.lean = leanTarget
    s.leanVel = 0
  }
  if (Math.abs(s.bank - bankTarget) < rest.angle && Math.abs(s.bankVel) < rest.angularSpeed) {
    s.bank = bankTarget
    s.bankVel = 0
  }
}

/**
 * Head turn (rad, positive = left) that leads the body into a turn: people
 * look where they are going before the shoulders follow.
 */
export function headLead(yawVel: number, speed: number, motion: number): number {
  if (motion === 0) return 0
  const moving = smoothstep(0.1, 0.8, speed)
  return clamp(yawVel * 0.11, -0.38, 0.38) * (0.35 + 0.65 * moving) * motion
}

/** Per-person locomotion states, keyed by id, with stale entries dropped. */
export class LocomotionTracker {
  private readonly states = new Map<string, { state: LocomotionState; seen: number }>()
  private frame = 0
  /** People stepped this frame whose springs have not landed yet. */
  settling = 0

  /** Call once per frame before `step`. */
  beginFrame(): void {
    this.frame += 1
    this.settling = 0
    if (this.frame % 300 === 0) {
      for (const [id, entry] of this.states) {
        if (this.frame - entry.seen > 300) this.states.delete(id)
      }
    }
  }

  step(id: string, target: LocomotionTarget, dt: number, motion: number): LocomotionState {
    let entry = this.states.get(id)
    if (!entry) {
      entry = { state: createLocomotionState(), seen: this.frame }
      this.states.set(id, entry)
    }
    entry.seen = this.frame
    stepLocomotion(entry.state, target, dt, motion)
    if (!atRest(entry.state)) this.settling += 1
    return entry.state
  }

  /** Everybody lands where the director says on the next step (tab came back, snap). */
  reset(): void {
    this.states.clear()
  }

  get size(): number {
    return this.states.size
  }
}
