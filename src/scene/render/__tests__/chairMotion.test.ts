import { describe, expect, it } from 'vitest'
import { makeSeedConfig } from '@/domain/__fixtures__/builders'
import { deskStationOf } from '@/scene/director/stations'
import { buildBuildingLayout } from '@/scene/layout'
import manifestJson from '../../../../public/assets/manifest.json'
import { enrichBuildingLayout } from '../assets/floorArt'
import { FURNITURE_MAP } from '../assets/furnitureMap'
import { AssetManifestSchema } from '../assets/manifest'
import { buildFurniturePlacements } from '../assets/placements'
import { bodyNear, chairSeats, sitterTurnOf, splitChairs, wasPlacedIn } from '../chairModel'
import { CHAIR, createChair, seatChair, stepChair, tuckIn, type ChairState } from '../chairMotion'
import { toWorldX, toWorldZ } from '../coords'

function run(s: ChairState, turn: number | null, seconds: number, fps = 60, seed = 0.2, motion = 1) {
  for (let i = 0; i < seconds * fps; i += 1) stepChair(s, turn, null, 1 / fps, seed, motion)
}

describe('an office chair (P13-T02)', () => {
  it('turns with its sitter and then costs nothing', () => {
    const s = createChair()
    run(s, 0.8, 1.5)
    expect(s.turn).toBeCloseTo(0.8, 5)
    expect(stepChair(s, 0.8, null, 1 / 60, 0.5, 1)).toBe(false)
  })

  it('rolls back when they get up, coasts to a stop and stays there', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 3)
    expect(s.back).toBeGreaterThan(0.1)
    expect(s.back).toBeLessThanOrEqual(CHAIR.maxBack)
    expect(Math.abs(s.turn)).toBeGreaterThan(0.05)
    expect(stepChair(s, null, null, 1 / 60, 0.2, 1)).toBe(false)
  })

  it('rolls as far at 30 frames a second as at 120', () => {
    const slow = createChair()
    const fast = createChair()
    run(slow, 0, 0.5, 30)
    run(fast, 0, 0.5, 120)
    run(slow, null, 3, 30)
    run(fast, null, 3, 120)
    expect(slow.back).toBeCloseTo(fast.back, 2)
    expect(slow.turn).toBeCloseTo(fast.turn, 1)
  })

  it('is pulled in again when they sit down', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 2)
    run(s, 0, 1.5)
    expect(s.back).toBe(0)
    expect(s.turn).toBeCloseTo(0, 5)
  })

  /** Somebody gets up and walks off at 0.9 m/s; returns the worst overlap once they are walking (m). */
  function leave(s: ChairState, dirBack: number, dirSide: number, fps = 60, seed = 0.2): number {
    run(s, 0, 0.5)
    const body = { back: 0, side: 0 }
    let worst = 0
    for (let i = 0; i < 2.5 * fps; i += 1) {
      const walked = Math.max(0, i / fps - 0.55) * 0.9
      body.back = dirBack * walked
      body.side = dirSide * walked
      stepChair(s, null, body, 1 / fps, seed, 1)
      if (walked > 0) worst = Math.max(worst, CHAIR.contact - Math.hypot(s.back - body.back, s.side - body.side))
    }
    return worst
  }

  it.each([
    ['straight back', 1, 0],
    ['to the right', 0, 1],
    ['to the left', 0, -1],
    ['back and right', Math.SQRT1_2, Math.SQRT1_2],
  ])('gives way to somebody leaving %s', (_, back, side) => {
    const s = createChair()
    expect(leave(s, back, side)).toBeLessThan(0.16)
    expect(s.back).toBeLessThanOrEqual(CHAIR.maxBack)
    expect(Math.abs(s.side)).toBeLessThanOrEqual(CHAIR.maxSide)
    // And it is at rest once they have gone.
    expect(stepChair(s, null, null, 1 / 60, 0.2, 1)).toBe(false)
  })

  it('gives way as well at 30 frames a second as at 120', () => {
    const slow = createChair()
    const fast = createChair()
    leave(slow, 1, 0, 30)
    leave(fast, 1, 0, 120)
    expect(slow.back).toBeCloseTo(fast.back, 1)
    expect(slow.side).toBeCloseTo(fast.side, 1)
  })

  it('a tucked-in chair is held by its desk', () => {
    const s = createChair()
    for (let i = 0; i < 60; i += 1) stepChair(s, null, { back: 0.3, side: 0.2 }, 1 / 60, 0.2, 1)
    expect(s.back).toBe(0)
    expect(s.side).toBeCloseTo(0, 10)
  })

  it('is under somebody put in it by a reset, and tucked in once its desk is given up', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 2)
    expect(s.back).toBeGreaterThan(0)
    seatChair(s, 0.4)
    expect(s).toMatchObject({ turn: 0.4, back: 0, side: 0, occupied: true })
    expect(stepChair(s, 0.4, null, 1 / 60, 0.2, 1)).toBe(false)
    tuckIn(s)
    expect(s).toMatchObject({ turn: 0, back: 0, side: 0, occupied: false })
    expect(stepChair(s, null, null, 1 / 60, 0.2, 1)).toBe(false)
  })

  it('stays put under reduced motion', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 2, 60, 0.2, 0)
    expect(s.back).toBe(0)
    expect(s.turn).toBe(0)
  })
})

describe('chairs in the building', () => {
  const manifest = AssetManifestSchema.parse(manifestJson)
  const layout = enrichBuildingLayout(buildBuildingLayout(makeSeedConfig()), FURNITURE_MAP, manifest)
  const all = buildFurniturePlacements(layout, FURNITURE_MAP, manifest)
  const { chairs, rest } = splitChairs(all, FURNITURE_MAP.life!.swivelChairs)
  const seats = chairSeats(layout, chairs)

  it('takes every desk chair out of the static scenery, once', () => {
    expect(chairs.length).toBeGreaterThan(10)
    expect(chairs.length + rest.length).toBe(all.length)
    expect(rest.some((p) => p.model.startsWith('chair_office'))).toBe(false)
  })

  it('every owned chair stands under its owner and rolls away from the desk', () => {
    const owned = seats.filter((s) => s.ownerId)
    expect(owned.length).toBeGreaterThan(5)
    for (const seat of owned) {
      const floor = layout.floors[seat.placement.floorIndex]!
      const station = deskStationOf(layout, seat.ownerId!)!
      expect(Math.hypot(
        toWorldX(station.seat.x, floor.size.w) - seat.placement.position[0],
        toWorldZ(station.seat.z, floor.size.d) - seat.placement.position[2],
      ), seat.key).toBeLessThan(0.15)
      const desk = all.find((p) => p.primary && `${p.floorKey}/${p.slotId}` === seat.key)!
      const away =
        (seat.placement.position[0] - desk.position[0]) * seat.backX +
        (seat.placement.position[2] - desk.position[2]) * seat.backZ
      expect(away, seat.key).toBeGreaterThan(0)
    }
  })

  it('sees people on their feet in the same frame it is drawn in', () => {
    for (const seat of seats.filter((x) => x.ownerId)) {
      const floor = layout.floors[seat.placement.floorIndex]!
      const x = seat.x + 0.3
      const z = seat.z + 0.2
      const stands = { seated: false, visible: true, floorIndex: seat.placement.floorIndex, x, z }
      const at = bodyNear(seat, [stands], { back: 0, side: 0 })!
      expect(toWorldX(seat.x, floor.size.w) + seat.backX * at.back + seat.sideX * at.side).toBeCloseTo(
        toWorldX(x, floor.size.w),
        5,
      )
      expect(toWorldZ(seat.z, floor.size.d) + seat.backZ * at.back + seat.sideZ * at.side).toBeCloseTo(
        toWorldZ(z, floor.size.d),
        5,
      )
      expect(bodyNear(seat, [{ ...stands, seated: true }], { back: 0, side: 0 })).toBeNull()
      expect(bodyNear(seat, [{ ...stands, x: x + 2 }], { back: 0, side: 0 })).toBeNull()
    }
  })

  it('only follows somebody who really sits in it', () => {
    const seat = seats.find((s) => s.ownerId)!
    const sim = {
      seated: true,
      visible: true,
      floorIndex: seat.placement.floorIndex,
      x: seat.x,
      z: seat.z,
      heading: seat.heading - 0.5,
    }
    expect(sitterTurnOf(seat, sim)).toBeCloseTo(0.5)
    expect(sitterTurnOf(seat, { ...sim, seated: false })).toBeNull()
    expect(sitterTurnOf(seat, { ...sim, x: seat.x + 3 })).toBeNull()
    expect(sitterTurnOf(seat, null)).toBeNull()
  })

  it('tells somebody placed in a chair from somebody still sitting down', () => {
    const seat = seats.find((s) => s.ownerId)!
    const sim = { x: seat.x, z: seat.z }
    expect(wasPlacedIn(seat, sim, 0, false)).toBe(true)
    expect(wasPlacedIn(seat, sim, 0, true)).toBe(false)
    expect(wasPlacedIn(seat, { ...sim, x: seat.x + 0.2 }, 0, false)).toBe(false)
    expect(wasPlacedIn(seat, sim, null, false)).toBe(false)
  })
})
