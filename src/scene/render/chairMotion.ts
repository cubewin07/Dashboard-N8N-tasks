/**
 * An office chair as a small physical thing (P13-T02): it turns with whoever
 * sits in it, rolls back when they get up, coasts to a stop on its castors and
 * is pulled in again when they sit down. Pure: no three.js, no clocks.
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
  /** It never rolls further out than this (m), so the aisle stays clear. */
  maxSlide: 0.2,
  /** Slower than this it has stopped. */
  restSpeed: 0.01,
} as const

export interface ChairState {
  /** Turn from the tucked-in position (rad). */
  turn: number
  turnVel: number
  /** Distance rolled back from the desk (m). */
  slide: number
  slideVel: number
  occupied: boolean
  /** Times somebody got up: varies which way it spins. */
  pushes: number
}

export function createChair(): ChairState {
  return { turn: 0, turnVel: 0, slide: 0, slideVel: 0, occupied: false, pushes: 0 }
}

const out = { v: 0 }

/**
 * Advance one chair by `dt` seconds. `sitterTurn` is how far the sitter faces
 * away from the desk (rad), null when nobody sits. `seed` in [0, 1) is the
 * chair's own. `motion` 0 (reduced motion) leaves empty chairs where they are.
 * Returns true when it moved.
 */
export function stepChair(
  s: ChairState,
  sitterTurn: number | null,
  dt: number,
  seed: number,
  motion: number,
): boolean {
  if (!(dt > 0)) return false
  const { turn, slide } = s

  if (sitterTurn !== null) {
    s.occupied = true
    const target = s.turn + shortestArc(s.turn, sitterTurn)
    s.turn = smoothDamp(s.turn, target, s.turnVel, CHAIR.turnSmoothTime, dt, out)
    s.turnVel = out.v
    s.slide = smoothDamp(s.slide, 0, s.slideVel, CHAIR.pullSmoothTime, dt, out)
    s.slideVel = out.v
    if (Math.abs(s.turn - target) < 1e-3 && Math.abs(s.turnVel) < CHAIR.restSpeed) {
      s.turn = target
      s.turnVel = 0
    }
    if (Math.abs(s.slide) < 1e-3 && Math.abs(s.slideVel) < CHAIR.restSpeed) {
      s.slide = 0
      s.slideVel = 0
    }
    return s.turn !== turn || s.slide !== slide
  }

  if (s.occupied) {
    // Just got up: the legs push the chair back and it swings a little.
    s.occupied = false
    s.pushes += 1
    const swing = ((seed + s.pushes * 0.618) % 1) * 2 - 1
    s.slideVel = CHAIR.pushSpeed * motion
    s.turnVel = CHAIR.spinSpeed * swing * motion
  }
  if (s.slideVel === 0 && s.turnVel === 0) return false

  // Exact decay, so 30 and 120 frames a second roll equally far.
  const roll = Math.exp(-CHAIR.rollFriction * dt)
  const spin = Math.exp(-CHAIR.spinFriction * dt)
  s.slide += (s.slideVel * (1 - roll)) / CHAIR.rollFriction
  s.turn += (s.turnVel * (1 - spin)) / CHAIR.spinFriction
  s.slideVel *= roll
  s.turnVel *= spin
  if (s.slide >= CHAIR.maxSlide) {
    s.slide = CHAIR.maxSlide
    s.slideVel = 0
  }
  if (Math.abs(s.slideVel) < CHAIR.restSpeed) s.slideVel = 0
  if (Math.abs(s.turnVel) < CHAIR.restSpeed) s.turnVel = 0
  return s.slide !== slide || s.turn !== turn
}
