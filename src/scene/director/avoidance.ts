/**
 * How walkers keep out of each other's way (P13-T01). Pure: positions and
 * velocities in, a sideways step and a pace factor out; the director adds them
 * on top of the planned path, so routes and arrival points never change.
 *
 * People look about a second ahead. When two paths would pass closer than two
 * bodies need, each steps aside early, by just enough; meeting head-on both go
 * to their own right. Behind somebody slower they slow down instead of walking
 * into their back.
 */
import { TUNING } from './tuning'

export interface Mover {
  x: number
  z: number
  /** Ground velocity (m/s); 0 for someone standing or sitting. */
  vx: number
  vz: number
  /** Unit vector the body faces. */
  hx: number
  hz: number
  /** Settles who gives way when two are exactly level: the higher number does. */
  rank: number
}

export interface Avoidance {
  /** Sideways offset wanted right now (m): positive is to the walker's right. */
  side: number
  /** Multiplies the walking speed: 1 free, lower behind somebody slower. */
  pace: number
}

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Right-hand side of a heading, floor-local: facing the back wall (+z), right is +x. */
export function rightOf(hx: number, hz: number): { x: number; z: number } {
  return { x: hz, z: -hx }
}

export function avoid(self: Mover, others: readonly Mover[], count = others.length): Avoidance {
  const { radius, lookAhead, reach, maxOffset, followGap, followPace, closeGap } = TUNING.separation
  const right = rightOf(self.hx, self.hz)
  let toRight = 0
  let toLeft = 0
  let pace = 1
  for (let i = 0; i < count; i += 1) {
    const o = others[i]!
    const dx = o.x - self.x
    const dz = o.z - self.z
    const d2 = dx * dx + dz * dz
    if (d2 > reach * reach) continue
    const ahead = dx * self.hx + dz * self.hz
    // Whoever is clearly behind does the avoiding.
    if (ahead < -0.15) continue

    const alike = o.hx * self.hx + o.hz * self.hz
    const moving = Math.hypot(o.vx, o.vz) > 0.1
    /** Going my way: we stay together unless one of us gives way. */
    const together = moving && alike > 0.5
    const givesWay = ahead > 0.1 || (ahead > -0.1 && o.rank < self.rank)

    // When, and how far apart, the two are at their closest.
    const rvx = o.vx - self.vx
    const rvz = o.vz - self.vz
    const rv2 = rvx * rvx + rvz * rvz
    const t = rv2 > 1e-4 ? Math.min(lookAhead, Math.max(0, -(dx * rvx + dz * rvz) / rv2)) : 0
    const cx = dx + rvx * t
    const cz = dz + rvz * t
    const miss = Math.hypot(cx, cz)
    if (miss < radius) {
      const lateral = cx * right.x + cz * right.z
      // Sooner matters more; a brush matters less than a direct hit.
      const urgency = 1 - 0.6 * (t / lookAhead)
      const need = (radius - Math.abs(lateral)) * urgency
      if (need > 0) {
        // Somebody passing on my right pushes me left; dead ahead, I keep right.
        // Level with a companion we part to either side; both to the right would keep us stuck.
        const level = Math.abs(lateral) <= 0.08
        if (lateral > 0.08 || (level && together && !givesWay)) toLeft = Math.max(toLeft, need)
        else toRight = Math.max(toRight, need)
      }
    }

    // Same way, right in front, slower: fall in behind.
    const along = o.vx * self.hx + o.vz * self.hz
    const own = self.vx * self.hx + self.vz * self.hz
    const across = Math.abs(dx * right.x + dz * right.z)
    if (along > 0.1 && along < own && ahead > 0 && ahead < followGap && across < radius * 0.6) {
      pace = Math.min(pace, followPace + (1 - followPace) * clamp01(ahead / followGap))
    }
    // Same way, same speed, too close: one of the two falls back.
    if (together && givesWay && d2 < closeGap * closeGap) {
      pace = Math.min(pace, followPace + (1 - followPace) * (Math.sqrt(d2) / closeGap))
    }
  }
  // Squeezed from both sides: straight on is the fairest gap.
  const side = Math.max(-maxOffset, Math.min(maxOffset, toRight - toLeft))
  return { side, pace }
}
