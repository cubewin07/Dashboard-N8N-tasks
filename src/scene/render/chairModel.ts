import type { EmployeeId } from '@/domain/primitives'
import { hashString } from '@/scene/director/rng'
import { deskStationOf } from '@/scene/director/stations'
import type { PersonSim } from '@/scene/director/types'
import type { BuildingLayout } from '@/scene/layout'
import type { Placement } from './assets/placements'

/** Which chairs move, whose they are, and how their owner is sitting. Pure. */

export interface ChairSeat {
  key: string
  placement: Placement
  /** Who works at this desk; null for a desk nobody has. */
  ownerId: EmployeeId | null
  /** The sitter's heading when facing the desk (floor-local). */
  heading: number
  /** Seat centre, floor-local (m). */
  x: number
  z: number
  /** World direction the chair rolls when pushed back. */
  backX: number
  backZ: number
  /** The chair's own number in [0, 1). */
  seed: number
}

/** Splits the desk chairs out of the static furniture. */
export function splitChairs(
  placements: readonly Placement[],
  models: readonly string[],
): { chairs: Placement[]; rest: Placement[] } {
  const chairs: Placement[] = []
  const rest: Placement[] = []
  for (const p of placements) (p.slotId && models.includes(p.model) ? chairs : rest).push(p)
  return { chairs, rest }
}

export function chairSeats(layout: BuildingLayout, placements: readonly Placement[]): ChairSeat[] {
  const owners = new Map<string, EmployeeId>()
  for (const [id, seat] of Object.entries(layout.seatOf)) {
    owners.set(`${seat.floorKey}/${seat.slotId}`, id as EmployeeId)
  }
  return placements.map((placement) => {
    const key = `${placement.floorKey}/${placement.slotId}`
    const ownerId = owners.get(key) ?? null
    const station = ownerId ? deskStationOf(layout, ownerId) : null
    const heading = station?.heading ?? 0
    // World yaw is π − heading; back is behind the sitter.
    const yaw = Math.PI - heading
    return {
      key,
      placement,
      ownerId: station ? ownerId : null,
      heading,
      x: station?.seat.x ?? 0,
      z: station?.seat.z ?? 0,
      backX: -Math.sin(yaw),
      backZ: -Math.cos(yaw),
      seed: (hashString(`chair:${key}`) % 1000) / 1000,
    }
  })
}

/** Further than this from the seat (m), somebody sits elsewhere. */
const SEAT_REACH = 0.6

/** How far the owner faces away from the desk while sitting in this chair (rad), or null. */
export function sitterTurnOf(
  seat: ChairSeat,
  sim: Pick<PersonSim, 'seated' | 'visible' | 'floorIndex' | 'x' | 'z' | 'heading'> | null,
): number | null {
  if (!sim || !sim.seated || !sim.visible || sim.floorIndex !== seat.placement.floorIndex) return null
  if (Math.hypot(sim.x - seat.x, sim.z - seat.z) > SEAT_REACH) return null
  return seat.heading - sim.heading
}
