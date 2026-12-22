/**
 * Papers fall onto the pile instead of appearing on it (P13-T03). Pure: an age
 * in seconds goes in, an offset from the resting place comes out, so the drop
 * looks the same at any frame rate and stops exactly at rest.
 */

export const DROP = {
  /** Let go this far above its place (m): about the height of a hand. */
  height: 0.26,
  /** Gravity less the air a flat sheet has to push aside (m/s²). */
  gravity: 5.2,
  /** How far it glides sideways (m) and turns (rad) on the way down. */
  glide: 0.05,
  twist: 0.5,
  /** Flutter on the way down (rad). */
  tilt: 0.16,
  /** Several at once land one after the other (s), the whole batch within `maxSpread`. */
  stagger: 0.07,
  maxSpread: 0.6,
} as const

export const FALL_SECONDS = Math.sqrt((2 * DROP.height) / DROP.gravity)

export interface SheetOffset {
  dx: number
  dy: number
  dz: number
  yaw: number
  roll: number
}

/** Seconds the `index`-th of `count` sheets waits before it is let go. */
export function dropDelay(index: number, count: number): number {
  if (count <= 1) return 0
  return index * Math.min(DROP.stagger, DROP.maxSpread / (count - 1))
}

/**
 * When each sheet of a pile was let go (s), bottom first; `-Infinity` lies at rest.
 * Papers that arrive go on top after the ones still falling, which keep falling;
 * papers taken away come off the top.
 */
export function letGo(times: number[], sheets: number, now: number): void {
  const before = times.length
  if (sheets <= before) {
    times.length = sheets
    return
  }
  const count = sheets - before
  const last = before > 0 ? times[before - 1]! : -Infinity
  const start = Math.max(now, last + DROP.stagger)
  for (let i = 0; i < count; i += 1) times.push(start + dropDelay(i, count))
}

/** A paper taken off the pile: up and towards the owner, gone once it is in their hands. */
export const TAKE = {
  seconds: 0.36,
  /** Lifted this high (m), and this share of the way to the owner. */
  lift: 0.17,
  reach: 0.5,
} as const

export interface TakenSheet {
  dy: number
  /** Share of the way from the pile to the owner. */
  toOwner: number
  scale: number
}

/** The taken sheet `age` seconds after it left the pile; null once it is gone. */
export function takenSheet(age: number, out: TakenSheet): TakenSheet | null {
  if (age >= TAKE.seconds) return null
  const k = Math.max(0, age / TAKE.seconds)
  const ease = k * k * (3 - 2 * k)
  // Off the pile first, then across.
  out.dy = TAKE.lift * Math.sin((Math.PI / 2) * Math.min(1, k * 1.5))
  out.toOwner = TAKE.reach * ease
  out.scale = 1 - k ** 4
  return out
}

/** When the last of `count` sheets has landed (s after the first was let go). */
export function dropDuration(count: number): number {
  return dropDelay(count - 1, count) + FALL_SECONDS
}

/**
 * Offset of a falling sheet at `age` seconds; null while it is still in the
 * hand (not drawn yet). `lean` in [-1, 1] is the sheet's own: which way it glides.
 */
export function sheetOffset(age: number, lean: number, out: SheetOffset): SheetOffset | null {
  if (age < 0) return null
  if (age >= FALL_SECONDS) {
    out.dx = out.dy = out.dz = out.yaw = out.roll = 0
    return out
  }
  const left = 1 - age / FALL_SECONDS
  out.dy = DROP.height - 0.5 * DROP.gravity * age * age
  out.dx = lean * DROP.glide * left
  out.dz = DROP.glide * left * left
  out.yaw = lean * DROP.twist * left
  // Level again before it touches, so no corner cuts into the pile.
  out.roll = lean * DROP.tilt * left * Math.sin(age * 18)
  return out
}
