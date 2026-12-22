/**
 * An office chair as a small physical thing (P13-T02, T09): it turns with
 * whoever sits in it, rolls back when they get up, is shoved aside by legs that
 * walk into it, coasts to a stop on its castors and is pulled in again when they
 * sit down. Pure: no three.js, no clocks.
 *
 * Positions are in the chair's own frame, from its place at the desk: `back`
 * away from the desk, `side` to the sitter's right-hand axis (`ChairSeat`).
 */
import { shortestArc } from './capsulePose'
import { smoothDamp } from './locomotion'

export const CHAIR = {
  /** The seat follows the sitter this tightly (s); the same as the body's own turn. */
  turnSmoothTime: 0.1,
  /** Pulling the chair in while lowering into it (s). */
  pullSmoothTime: 0.14,
  /** Getting up pushes it back (m/s) and leaves it turning (rad/s, at most). */
  pushSpeed: 0.75,
  spinSpeed: 2.4,
  /** Castors and column slow it down (1/s): distance = speed / friction. */
  rollFriction: 5,
  spinFriction: 4.5,
  /** Legs and seat touch when their centres are this close (m). */
  contact: 0.42,
  /** A shove closes the overlap over this long (s), never faster than `shoveSpeed` (m/s). */
  shoveSeconds: 0.09,
  shoveSpeed: 1.7,
  /** Being shoved sideways also turns it (rad per m). */
  shoveTurn: 1.6,
  /** It never rolls further out than this (m), so the aisle stays clear. */
  maxBack: 0.48,
  maxSide: 0.46,
  /** Sideways room per metre rolled back: a tucked-in chair is held by its desk. */
  sidePerBack: 1.5,
  /** Slower than this it has stopped. */
  restSpeed: 0.01,
} as const

export interface ChairState {
  /** Turn from the tucked-in position (rad). */
  turn: number
  turnVel: number
  /** Rolled away from the desk, and to the side (m). */
  back: number
  backVel: number
  side: number
  sideVel: number
  occupied: boolean
  /** Times somebody got up: varies which way it spins. */
  pushes: number
}

/** Where somebody stands, in the chair's frame (m). */
export interface ChairBody {
  back: number
  side: number
}

export function createChair(): ChairState {
  return { turn: 0, turnVel: 0, back: 0, backVel: 0, side: 0, sideVel: 0, occupied: false, pushes: 0 }
}

/** Puts a chair under somebody who is simply there (a reset): tucked in, at rest, facing their way. */
export function seatChair(s: ChairState, sitterTurn: number): void {
  s.turn = sitterTurn
  s.back = s.side = 0
  s.turnVel = s.backVel = s.sideVel = 0
  s.occupied = true
}

/** A desk nobody has any more: the chair is tucked in. */
export function tuckIn(s: ChairState): void {
  seatChair(s, 0)
  s.occupied = false
}

const out = { v: 0 }
const goal: ChairBody = { back: 0, side: 0 }

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v))
const sideRoom = (back: number) => Math.min(CHAIR.maxSide, back * CHAIR.sidePerBack)

/** Where the chair has to be so that `body` no longer overlaps it; false when it does not. */
function clearOf(s: ChairState, body: ChairBody, seed: number): boolean {
  const db = s.back - body.back
  const ds = s.side - body.side
  const d = Math.hypot(db, ds)
  if (d >= CHAIR.contact) return false
  // Straight on top of it (just got up): straight back.
  const nb = d > 0.02 ? db / d : 1
  const ns = d > 0.02 ? ds / d : 0
  goal.back = clamp(body.back + nb * CHAIR.contact, 0, CHAIR.maxBack)
  // The aisle side is as far as it goes: whatever is still missing, it gives way sideways.
  const gap = goal.back - body.back
  const need = Math.sqrt(Math.max(0, CHAIR.contact ** 2 - gap * gap))
  const away = Math.abs(ds) > 0.02 ? Math.sign(ds) : seed < 0.5 ? -1 : 1
  const side = Math.max(Math.abs(ns) * CHAIR.contact, need) * away
  const room = sideRoom(goal.back)
  goal.side = clamp(body.side + side, -room, room)
  return true
}

function shove(from: number, to: number, dt: number): number {
  const step = (to - from) * (1 - Math.exp(-dt / CHAIR.shoveSeconds))
  const most = CHAIR.shoveSpeed * dt
  return clamp(step, -most, most)
}

/**
 * Advance one chair by `dt` seconds. `sitterTurn` is how far the sitter faces
 * away from the desk (rad), null when nobody sits; `body` is whoever stands
 * nearest to it. `seed` in [0, 1) is the chair's own. `motion` 0 (reduced
 * motion) leaves empty chairs where they are. Returns true when it moved.
 */
export function stepChair(
  s: ChairState,
  sitterTurn: number | null,
  body: ChairBody | null,
  dt: number,
  seed: number,
  motion: number,
): boolean {
  if (!(dt > 0)) return false
  const { turn, back, side } = s

  if (sitterTurn !== null) {
    s.occupied = true
    const target = s.turn + shortestArc(s.turn, sitterTurn)
    s.turn = smoothDamp(s.turn, target, s.turnVel, CHAIR.turnSmoothTime, dt, out)
    s.turnVel = out.v
    s.back = smoothDamp(s.back, 0, s.backVel, CHAIR.pullSmoothTime, dt, out)
    s.backVel = out.v
    s.side = smoothDamp(s.side, 0, s.sideVel, CHAIR.pullSmoothTime, dt, out)
    s.sideVel = out.v
    if (Math.abs(s.turn - target) < 1e-3 && Math.abs(s.turnVel) < CHAIR.restSpeed) {
      s.turn = target
      s.turnVel = 0
    }
    if (Math.abs(s.back) < 1e-3 && Math.abs(s.backVel) < CHAIR.restSpeed) s.back = s.backVel = 0
    if (Math.abs(s.side) < 1e-3 && Math.abs(s.sideVel) < CHAIR.restSpeed) s.side = s.sideVel = 0
    return s.turn !== turn || s.back !== back || s.side !== side
  }

  if (s.occupied) {
    // Just got up: the legs push the chair back and it swings a little.
    s.occupied = false
    s.pushes += 1
    const swing = ((seed + s.pushes * 0.618) % 1) * 2 - 1
    s.backVel = CHAIR.pushSpeed * motion
    s.turnVel = CHAIR.spinSpeed * swing * motion
  }

  const touched = motion > 0 && body !== null && clearOf(s, body, seed)
  if (!touched && s.backVel === 0 && s.sideVel === 0 && s.turnVel === 0) return false

  // Exact decay, so 30 and 120 frames a second roll equally far.
  const spin = Math.exp(-CHAIR.spinFriction * dt)
  s.turn += (s.turnVel * (1 - spin)) / CHAIR.spinFriction
  s.turnVel *= spin
  if (touched) {
    const db = shove(s.back, goal.back, dt)
    const ds = shove(s.side, goal.side, dt)
    s.back += db
    s.side += ds
    s.turn += ds * CHAIR.shoveTurn
    // What it keeps when the legs have gone past.
    s.backVel = db / dt
    s.sideVel = ds / dt
  } else {
    const roll = Math.exp(-CHAIR.rollFriction * dt)
    s.back += (s.backVel * (1 - roll)) / CHAIR.rollFriction
    s.side += (s.sideVel * (1 - roll)) / CHAIR.rollFriction
    s.backVel *= roll
    s.sideVel *= roll
  }
  const inBack = clamp(s.back, 0, CHAIR.maxBack)
  if (inBack !== s.back) s.backVel = 0
  s.back = inBack
  const room = sideRoom(s.back)
  const inSide = clamp(s.side, -room, room)
  if (inSide !== s.side) s.sideVel = 0
  s.side = inSide
  if (Math.abs(s.backVel) < CHAIR.restSpeed) s.backVel = 0
  if (Math.abs(s.sideVel) < CHAIR.restSpeed) s.sideVel = 0
  if (Math.abs(s.turnVel) < CHAIR.restSpeed) s.turnVel = 0
  return s.back !== back || s.side !== side || s.turn !== turn
}
