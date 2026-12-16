import { describe, expect, it } from 'vitest'
import {
  atRest,
  createLocomotionState,
  headLead,
  LOCOMOTION,
  LocomotionTracker,
  smoothDamp,
  stepLocomotion,
  type LocomotionTarget,
} from '../locomotion'

const FRAME = 1 / 60

function target(over: Partial<LocomotionTarget> = {}): LocomotionTarget {
  return {
    x: 0,
    z: 0,
    yaw: 0,
    floorIndex: 0,
    opacity: 1,
    seated: false,
    walking: false,
    riding: false,
    ...over,
  }
}

/** Walk the target along +x at `speed` m/s for `seconds`, stepping the body each frame. */
function walk(seconds: number, speed = 1.3, startX = 0) {
  const s = createLocomotionState()
  const t = target({ x: startX, walking: true, yaw: Math.PI / 2 })
  stepLocomotion(s, t, FRAME, 1)
  const trace: Array<{ x: number; speed: number; lean: number; lag: number }> = []
  const frames = Math.round(seconds / FRAME)
  for (let i = 0; i < frames; i += 1) {
    t.x += speed * FRAME
    stepLocomotion(s, t, FRAME, 1)
    trace.push({ x: s.x, speed: s.speed, lean: s.lean, lag: t.x - s.x })
  }
  return { s, t, trace }
}

describe('smoothDamp', () => {
  it('converges on the target without overshoot', () => {
    const v = { v: 0 }
    let x = 0
    let vel = 0
    let max = 0
    for (let i = 0; i < 120; i += 1) {
      x = smoothDamp(x, 1, vel, 0.1, FRAME, v)
      vel = v.v
      max = Math.max(max, x)
    }
    expect(x).toBeCloseTo(1, 3)
    expect(max).toBeLessThanOrEqual(1 + 1e-6)
  })

  it('is stable with a huge step', () => {
    const v = { v: 0 }
    const x = smoothDamp(0, 1, 0, 0.1, 5, v)
    expect(Number.isFinite(x)).toBe(true)
    expect(x).toBeGreaterThan(0.9)
    expect(x).toBeLessThanOrEqual(1)
  })

  it('does nothing for dt = 0', () => {
    const v = { v: 0 }
    expect(smoothDamp(0.3, 1, 2, 0.1, 0, v)).toBe(0.3)
    expect(v.v).toBe(2)
  })
})

describe('stepLocomotion', () => {
  it('places a new person exactly on the target', () => {
    const s = createLocomotionState()
    stepLocomotion(s, target({ x: 3, z: -2, yaw: 1 }), FRAME, 1)
    expect(s.x).toBe(3)
    expect(s.z).toBe(-2)
    expect(s.yaw).toBe(1)
    expect(s.speed).toBe(0)
  })

  it('eases into a walk instead of jumping to full speed', () => {
    const { trace } = walk(1)
    expect(trace[0]!.speed).toBeLessThan(0.6)
    expect(trace[trace.length - 1]!.speed).toBeCloseTo(1.3, 1)
    // Monotonic-ish ramp: speed after 0.1 s is below speed after 0.4 s.
    expect(trace[6]!.speed).toBeLessThan(trace[24]!.speed)
  })

  it('never trails the director by more than maxLag', () => {
    const fast = walk(2, 4)
    for (const f of fast.trace) expect(f.lag).toBeLessThanOrEqual(LOCOMOTION.maxLag + 1e-9)
    const normal = walk(2)
    expect(Math.max(...normal.trace.map((f) => f.lag))).toBeLessThan(LOCOMOTION.maxLag)
  })

  it('eases to a stop and settles on the target', () => {
    const { s, t } = walk(1)
    const speeds: number[] = []
    for (let i = 0; i < 90; i += 1) {
      stepLocomotion(s, t, FRAME, 1)
      speeds.push(s.speed)
    }
    // Still moving on the first stop frame (no dead stop), at rest after 1.5 s.
    expect(speeds[0]!).toBeGreaterThan(0.2)
    expect(speeds[speeds.length - 1]!).toBeLessThan(0.01)
    expect(s.x).toBeCloseTo(t.x, 3)
  })

  it('lands exactly on a still target and then stops changing (pause is a real freeze)', () => {
    const { s, t } = walk(1)
    let frames = 0
    while (!atRest(s) && frames < 600) {
      stepLocomotion(s, t, FRAME, 1)
      frames += 1
    }
    expect(atRest(s)).toBe(true)
    // Settles in well under two seconds, on the target itself, upright.
    expect(frames).toBeLessThan(120)
    expect(s.x).toBe(t.x)
    expect(s.z).toBe(t.z)
    expect(Math.abs(s.lean)).toBe(0)
    expect(Math.abs(s.bank)).toBe(0)
    const frozen = { ...s }
    for (let i = 0; i < 30; i += 1) stepLocomotion(s, t, FRAME, 1)
    expect(s).toEqual(frozen)
  })

  it('leans forward when accelerating and back a little when braking', () => {
    const { s, t, trace } = walk(0.6)
    const peak = Math.max(...trace.map((f) => f.lean))
    expect(peak).toBeGreaterThan(0.04)
    expect(peak).toBeLessThanOrEqual(LOCOMOTION.lean.max + 0.02)
    let min = 0
    for (let i = 0; i < 60; i += 1) {
      stepLocomotion(s, t, FRAME, 1)
      min = Math.min(min, s.lean)
    }
    expect(min).toBeLessThan(0)
    expect(min).toBeGreaterThanOrEqual(LOCOMOTION.lean.min - 0.03)
  })

  it('stays upright for reduced motion and when seated', () => {
    const s = createLocomotionState()
    const t = target({ walking: true })
    stepLocomotion(s, t, FRAME, 0)
    for (let i = 0; i < 60; i += 1) {
      t.x += 1.3 * FRAME
      stepLocomotion(s, t, FRAME, 0)
      expect(s.lean).toBe(0)
      expect(s.bank).toBe(0)
    }
    const seated = createLocomotionState()
    const ts = target({ seated: true })
    stepLocomotion(seated, ts, FRAME, 1)
    for (let i = 0; i < 30; i += 1) {
      ts.x += 1 * FRAME
      stepLocomotion(seated, ts, FRAME, 1)
    }
    expect(Math.abs(seated.lean)).toBeLessThan(1e-6)
  })

  it('banks into a turn (left turn → negative roll)', () => {
    const s = createLocomotionState()
    const t = target({ walking: true, yaw: 0 })
    stepLocomotion(s, t, FRAME, 1)
    // Walk along +z, then curve towards +x (yaw increasing = turning left).
    let angle = 0
    let minBank = 0
    for (let i = 0; i < 90; i += 1) {
      if (i > 30) angle = Math.min(Math.PI / 2, angle + 3 * FRAME)
      t.x += Math.sin(angle) * 1.3 * FRAME
      t.z += Math.cos(angle) * 1.3 * FRAME
      t.yaw = angle
      stepLocomotion(s, t, FRAME, 1)
      minBank = Math.min(minBank, s.bank)
    }
    expect(minBank).toBeLessThan(-0.02)
    expect(minBank).toBeGreaterThanOrEqual(-LOCOMOTION.bank.max - 0.03)
  })

  it('faces the direction of travel while walking', () => {
    const s = createLocomotionState()
    // The director's heading lags (points along +z), the body walks along +x.
    const t = target({ walking: true, yaw: 0 })
    stepLocomotion(s, t, FRAME, 1)
    for (let i = 0; i < 90; i += 1) {
      t.x += 1.3 * FRAME
      stepLocomotion(s, t, FRAME, 1)
    }
    expect(s.yaw).toBeCloseTo(Math.PI / 2, 1)
  })

  it("keeps the director's heading when not walking (sitting down sideways)", () => {
    const s = createLocomotionState()
    const t = target({ walking: false, yaw: 0 })
    stepLocomotion(s, t, FRAME, 1)
    for (let i = 0; i < 30; i += 1) {
      t.x += 1 * FRAME
      stepLocomotion(s, t, FRAME, 1)
    }
    expect(Math.abs(s.yaw)).toBeLessThan(1e-3)
  })

  it('turns along the shortest arc across ±π', () => {
    const s = createLocomotionState()
    const t = target({ yaw: Math.PI - 0.1 })
    stepLocomotion(s, t, FRAME, 1)
    t.yaw = -Math.PI + 0.1
    let maxStep = 0
    let prev = s.yaw
    for (let i = 0; i < 60; i += 1) {
      stepLocomotion(s, t, FRAME, 1)
      maxStep = Math.max(maxStep, Math.abs(s.yaw - prev))
      prev = s.yaw
    }
    // 0.2 rad apart: never a near-2π swing.
    expect(maxStep).toBeLessThan(0.1)
    expect(Math.cos(s.yaw - t.yaw)).toBeCloseTo(1, 3)
  })

  it('snaps on teleports, floor changes and when hidden', () => {
    const s = createLocomotionState()
    const t = target()
    stepLocomotion(s, t, FRAME, 1)
    t.x = 5
    stepLocomotion(s, t, FRAME, 1)
    expect(s.x).toBe(5)

    t.x = 5.3
    t.floorIndex = 2
    stepLocomotion(s, t, FRAME, 1)
    expect(s.x).toBe(5.3)

    t.x = 5.6
    t.opacity = 0
    stepLocomotion(s, t, FRAME, 1)
    expect(s.x).toBe(5.6)
  })

  it('follows the car exactly while riding', () => {
    const s = createLocomotionState()
    const t = target({ riding: true })
    stepLocomotion(s, t, FRAME, 1)
    t.x = 0.4
    t.z = 0.2
    stepLocomotion(s, t, FRAME, 1)
    expect(s.x).toBe(0.4)
    expect(s.z).toBe(0.2)
    expect(s.lean).toBe(0)
  })
})

describe('headLead', () => {
  it('turns the head into the turn, bounded, and not for reduced motion', () => {
    expect(headLead(3, 1.3, 1)).toBeGreaterThan(0)
    expect(headLead(-3, 1.3, 1)).toBeLessThan(0)
    expect(Math.abs(headLead(100, 1.3, 1))).toBeLessThanOrEqual(0.38)
    expect(headLead(3, 1.3, 0)).toBe(0)
    // A turn on the spot still turns the head, less.
    expect(headLead(3, 0, 1)).toBeLessThan(headLead(3, 1.3, 1))
    expect(headLead(3, 0, 1)).toBeGreaterThan(0)
  })
})

describe('LocomotionTracker', () => {
  it('keeps one state per id and forgets on reset', () => {
    const tracker = new LocomotionTracker()
    tracker.beginFrame()
    tracker.step('a', target({ x: 1 }), FRAME, 1)
    tracker.step('b', target({ x: 2 }), FRAME, 1)
    expect(tracker.size).toBe(2)
    const a = tracker.step('a', target({ x: 1.1 }), FRAME, 1)
    expect(a.x).toBeGreaterThan(1)
    expect(a.x).toBeLessThan(1.1)
    tracker.reset()
    expect(tracker.size).toBe(0)
  })

  it('counts the people still settling this frame', () => {
    const tracker = new LocomotionTracker()
    tracker.beginFrame()
    tracker.step('a', target({ x: 0 }), FRAME, 1)
    expect(tracker.settling).toBe(0)
    let frames = 0
    do {
      tracker.beginFrame()
      tracker.step('a', target({ x: 0.5 }), FRAME, 1)
      frames += 1
      if (frames === 1) expect(tracker.settling).toBe(1)
    } while (tracker.settling > 0 && frames < 600)
    expect(tracker.settling).toBe(0)
    expect(frames).toBeLessThan(180)
  })

  it('drops people not seen for a while', () => {
    const tracker = new LocomotionTracker()
    tracker.beginFrame()
    tracker.step('gone', target(), FRAME, 1)
    for (let i = 0; i < 700; i += 1) {
      tracker.beginFrame()
      tracker.step('stays', target(), FRAME, 1)
    }
    expect(tracker.size).toBe(1)
  })
})
