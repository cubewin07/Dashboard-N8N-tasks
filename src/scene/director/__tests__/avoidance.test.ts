import { describe, expect, it } from 'vitest'
import type { Employee } from '@/domain/config'
import { buildBuildingLayout, type BuildingLayout } from '@/scene/layout'
import { avoid, rightOf, type Mover } from '../avoidance'
import { TUNING } from '../tuning'
import { runDirector } from './harness'

/** Walking along a heading (0 = +z) at `speed`. */
function mover(x: number, z: number, heading: number, speed: number, rank = 0): Mover {
  const hx = Math.sin(heading)
  const hz = Math.cos(heading)
  return { x, z, hx, hz, vx: hx * speed, vz: hz * speed, rank }
}

describe('avoid', () => {
  it('knows its right hand', () => {
    expect(rightOf(0, 1)).toEqual({ x: 1, z: -0 })
  })

  it('walks straight on when nobody is in the way', () => {
    expect(avoid(mover(0, 0, 0, 1.3), [])).toEqual({ side: 0, pace: 1 })
    // Near, but passing at a comfortable distance.
    expect(avoid(mover(0, 0, 0, 1.3), [mover(1, 1.5, Math.PI, 1.3)]).side).toBe(0)
    // Behind: that one does the avoiding.
    expect(avoid(mover(0, 0, 0, 1.3), [mover(0, -0.6, 0, 1.3)]).side).toBe(0)
  })

  it('meeting head-on, both keep to their own right before they touch', () => {
    const a = mover(0, 0, 0, 1.3)
    const b = mover(0, 1.8, Math.PI, 1.3)
    expect(avoid(a, [b]).side).toBeGreaterThan(0.15)
    expect(avoid(b, [a]).side).toBeGreaterThan(0.15)
  })

  it('steps to the free side of somebody standing half in the way', () => {
    expect(avoid(mover(0, 0, 0, 1.3), [mover(0.25, 0.9, 0, 0)]).side).toBeLessThan(0)
    expect(avoid(mover(0, 0, 0, 1.3), [mover(-0.25, 0.9, 0, 0)]).side).toBeGreaterThan(0)
  })

  it('slows behind a slower walker and never stops dead', () => {
    const { pace } = avoid(mover(0, 0, 0, 1.3), [mover(0, 0.4, 0, 0.7)])
    expect(pace).toBeLessThan(0.8)
    expect(pace).toBeGreaterThanOrEqual(TUNING.separation.followPace)
  })

  it('two people walking exactly together part and fall in line', () => {
    const a = mover(0, 0, 0, 1.3, 0)
    const b = mover(0.02, 0, 0, 1.3, 1)
    const forA = avoid(a, [b])
    const forB = avoid(b, [a])
    expect(Math.sign(forA.side)).toBe(-Math.sign(forB.side))
    expect([forA.pace, forB.pace].filter((v) => v < 1)).toHaveLength(1)
  })

  it('never leaves the line by more than the limit', () => {
    const crowd = [mover(-0.05, 0.3, 0, 0), mover(-0.1, 0.5, Math.PI, 1.3), mover(-0.2, 0.4, 0, 0)]
    expect(Math.abs(avoid(mover(0, 0, 0, 1.3), crowd).side)).toBeLessThanOrEqual(TUNING.separation.maxOffset)
  })
})

describe('a working day on the floors', () => {
  it('people hardly ever walk through each other', () => {
    let employees: readonly Employee[] | null = null
    let layout: BuildingLayout | null = null
    let walked = 0
    let through = 0
    runDirector({
      speed: 30,
      durationMs: 5 * 3600_000,
      onTick: (director, state) => {
        // New hires get desks, as in the canvas.
        if (state.config.employees !== employees) {
          employees = state.config.employees
          layout = buildBuildingLayout(state.config, layout)
          director.setLayout(layout)
        }
        const people = director.people().filter((p) => p.visible && p.opacity > 0.5 && p.inCar < 0)
        for (const a of people) {
          if (a.pose !== 'walk' && a.pose !== 'carry_walk') continue
          walked += 1
          for (const b of people) {
            if (b === a || b.floorIndex !== a.floorIndex) continue
            if (Math.hypot(a.x - b.x, a.z - b.z) < 0.36) through += 1
          }
        }
      },
    })
    expect(walked).toBeGreaterThan(10_000)
    // Before: 0.9 % of walking time. Now about 0.3 %.
    expect(through / walked).toBeLessThan(0.005)
  }, 60_000)
})
