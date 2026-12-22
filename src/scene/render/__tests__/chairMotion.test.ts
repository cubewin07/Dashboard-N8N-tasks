import { describe, expect, it } from 'vitest'
import { makeSeedConfig } from '@/domain/__fixtures__/builders'
import { deskStationOf } from '@/scene/director/stations'
import { buildBuildingLayout } from '@/scene/layout'
import manifestJson from '../../../../public/assets/manifest.json'
import { enrichBuildingLayout } from '../assets/floorArt'
import { FURNITURE_MAP } from '../assets/furnitureMap'
import { AssetManifestSchema } from '../assets/manifest'
import { buildFurniturePlacements } from '../assets/placements'
import { chairSeats, sitterTurnOf, splitChairs } from '../chairModel'
import { CHAIR, createChair, stepChair, type ChairState } from '../chairMotion'
import { toWorldX, toWorldZ } from '../coords'

function run(s: ChairState, turn: number | null, seconds: number, fps = 60, seed = 0.2, motion = 1) {
  for (let i = 0; i < seconds * fps; i += 1) stepChair(s, turn, 1 / fps, seed, motion)
}

describe('an office chair (P13-T02)', () => {
  it('turns with its sitter and then costs nothing', () => {
    const s = createChair()
    run(s, 0.8, 1.5)
    expect(s.turn).toBeCloseTo(0.8, 5)
    expect(stepChair(s, 0.8, 1 / 60, 0.5, 1)).toBe(false)
  })

  it('rolls back when they get up, coasts to a stop and stays there', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 3)
    expect(s.slide).toBeGreaterThan(0.1)
    expect(s.slide).toBeLessThanOrEqual(CHAIR.maxSlide)
    expect(Math.abs(s.turn)).toBeGreaterThan(0.05)
    expect(stepChair(s, null, 1 / 60, 0.2, 1)).toBe(false)
  })

  it('rolls as far at 30 frames a second as at 120', () => {
    const slow = createChair()
    const fast = createChair()
    run(slow, 0, 0.5, 30)
    run(fast, 0, 0.5, 120)
    run(slow, null, 3, 30)
    run(fast, null, 3, 120)
    expect(slow.slide).toBeCloseTo(fast.slide, 2)
    expect(slow.turn).toBeCloseTo(fast.turn, 1)
  })

  it('is pulled in again when they sit down', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 2)
    run(s, 0, 1.5)
    expect(s.slide).toBe(0)
    expect(s.turn).toBeCloseTo(0, 5)
  })

  it('stays put under reduced motion', () => {
    const s = createChair()
    run(s, 0, 0.5)
    run(s, null, 2, 60, 0.2, 0)
    expect(s.slide).toBe(0)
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
})
