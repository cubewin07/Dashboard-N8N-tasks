import { describe, expect, it } from 'vitest'
import {
  bearing,
  clipStartPhase,
  crossfadeSeconds,
  GAZE_MAX_TURN,
  GAZE_RANGE_M,
  gazePoseWeight,
  gazeScore,
  gazeTurn,
  HOLD_ENTER_MPS,
  HOLD_EXIT_MPS,
  holdLocomotion,
  loopRate,
  walkTimeScale,
} from '../motion'

describe('holdLocomotion', () => {
  it('keeps the walk cycle while a standing body still slides, with hysteresis', () => {
    expect(holdLocomotion('idle', false, HOLD_ENTER_MPS + 0.1, false)).toBe(true)
    expect(holdLocomotion('idle', false, HOLD_ENTER_MPS - 0.1, false)).toBe(false)
    // Already holding: stays on between the two thresholds.
    expect(holdLocomotion('idle', false, (HOLD_ENTER_MPS + HOLD_EXIT_MPS) / 2, true)).toBe(true)
    expect(holdLocomotion('idle', false, HOLD_EXIT_MPS - 0.05, true)).toBe(false)
  })

  it('never holds when seated or for non-standing clips', () => {
    expect(holdLocomotion('idle', true, 2, false)).toBe(false)
    expect(holdLocomotion('sit_type', false, 2, false)).toBe(false)
    expect(holdLocomotion('wave', false, 2, true)).toBe(false)
  })
})

describe('walkTimeScale', () => {
  it('matches the stride to the ground speed', () => {
    expect(walkTimeScale(1.3)).toBeCloseTo(1)
    expect(walkTimeScale(2.6)).toBeCloseTo(2)
  })

  it('is bounded', () => {
    expect(walkTimeScale(0)).toBe(0.35)
    expect(walkTimeScale(Number.NaN)).toBe(0.35)
    expect(walkTimeScale(0.1)).toBe(0.35)
    expect(walkTimeScale(50)).toBe(3)
  })
})

describe('crossfadeSeconds', () => {
  it('takes longer for big body changes', () => {
    const stand = crossfadeSeconds('idle', 'stand_talk_a')
    const sitDown = crossfadeSeconds('walk', 'sit_type')
    const lieDown = crossfadeSeconds('idle', 'sleep_bed')
    expect(sitDown).toBeGreaterThan(stand)
    expect(lieDown).toBeGreaterThan(sitDown)
  })

  it('is quick between the two walk clips and into one-shots', () => {
    expect(crossfadeSeconds('walk', 'carry_walk')).toBeLessThan(crossfadeSeconds('walk', 'idle'))
    expect(crossfadeSeconds('idle', 'wave')).toBeLessThanOrEqual(0.2)
  })

  it('has a sane value without a previous clip', () => {
    expect(crossfadeSeconds(null, 'idle')).toBeGreaterThan(0)
  })
})

describe('clipStartPhase', () => {
  it('continues the stride between walk and carry_walk', () => {
    expect(clipStartPhase('carry_walk', 'walk', 0.4, 1, 123)).toBeCloseTo(0.4)
    expect(clipStartPhase('walk', 'carry_walk', 2.25, 1, 123)).toBeCloseTo(0.25)
  })

  it('de-synchronises loops per person, deterministically', () => {
    const a = clipStartPhase('idle', 'walk', 0, 3, 1)
    const b = clipStartPhase('idle', 'walk', 0, 3, 2)
    expect(a).not.toBeCloseTo(b, 3)
    expect(clipStartPhase('idle', 'walk', 0, 3, 1)).toBe(a)
    for (const seed of [0, 1, 99, 123456789, 4294967295]) {
      const t = clipStartPhase('sit_type', null, 0, 1.6, seed)
      expect(t).toBeGreaterThanOrEqual(0)
      expect(t).toBeLessThan(1.6)
    }
  })

  it('spreads phases across the clip', () => {
    const phases = Array.from({ length: 200 }, (_, i) => clipStartPhase('idle', null, 0, 1, i))
    const low = phases.filter((p) => p < 0.5).length
    expect(low).toBeGreaterThan(60)
    expect(low).toBeLessThan(140)
  })

  it('starts one-shots at the beginning', () => {
    expect(clipStartPhase('wave', 'idle', 1, 1.8, null)).toBe(0)
    expect(clipStartPhase('idle', null, 0, 0, 5)).toBe(0)
  })
})

describe('loopRate', () => {
  it('varies standing and seated loops per person within ±8 %', () => {
    const rates = [1, 2, 3, 4, 5, 6, 7, 8].map((seed) => loopRate(seed, 'idle'))
    for (const r of rates) {
      expect(r).toBeGreaterThanOrEqual(0.92)
      expect(r).toBeLessThan(1.08)
    }
    expect(new Set(rates.map((r) => r.toFixed(3))).size).toBeGreaterThan(4)
    expect(loopRate(3, 'sit_type')).toBe(loopRate(3, 'sit_type'))
  })

  it('leaves walks and one-shots alone', () => {
    expect(loopRate(3, 'walk')).toBe(1)
    expect(loopRate(3, 'carry_walk')).toBe(1)
    expect(loopRate(3, 'wave')).toBe(1)
  })
})

describe('gaze', () => {
  const self = { x: 0, y: 0, z: 0, yaw: 0 } // facing +Z

  it('measures the turn toward a point, wrapped', () => {
    expect(bearing(0, 0, 1)).toBeCloseTo(0)
    expect(bearing(0, 1, 0)).toBeCloseTo(Math.PI / 2)
    expect(bearing(0, -1, 0)).toBeCloseTo(-Math.PI / 2)
    expect(bearing(3, 0, 1)).toBeCloseTo(-3)
    expect(bearing(-3, 0, 1)).toBeCloseTo(3)
  })

  it('prefers close people in front, and passers-by over people standing still', () => {
    const near = gazeScore(self, { x: 0, y: 0, z: 1 }, false)
    const far = gazeScore(self, { x: 0, y: 0, z: 2.5 }, false)
    const side = gazeScore(self, { x: 1, y: 0, z: 0.3 }, false)
    expect(near).toBeGreaterThan(far)
    expect(near).toBeGreaterThan(side)
    expect(gazeScore(self, { x: 0, y: 0, z: 1 }, true)).toBeGreaterThan(near)
  })

  it('ignores people behind, too far, too close or on another floor', () => {
    expect(gazeScore(self, { x: 0, y: 0, z: -1 }, true)).toBe(0)
    expect(gazeScore(self, { x: 0, y: 0, z: GAZE_RANGE_M + 0.1 }, true)).toBe(0)
    expect(gazeScore(self, { x: 0, y: 0, z: 0.1 }, true)).toBe(0)
    expect(gazeScore(self, { x: 0, y: 3.4, z: 1 }, true)).toBe(0)
  })

  it('caps the neck turn, scales it by the pose and turns it off under reduced motion', () => {
    expect(gazeTurn(2, 1, 1)).toBeCloseTo(GAZE_MAX_TURN)
    expect(gazeTurn(-2, 1, 1)).toBeCloseTo(-GAZE_MAX_TURN)
    expect(gazeTurn(0.5, 0.5, 1)).toBeCloseTo(0.2)
    expect(gazeTurn(0.5, 1, 0)).toBe(0)
  })

  it('lets free poses look around more than working ones, and sleepers not at all', () => {
    expect(gazePoseWeight('idle')).toBe(1)
    expect(gazePoseWeight('sit_type')).toBeLessThan(1)
    expect(gazePoseWeight('sit_type')).toBeGreaterThan(0)
    expect(gazePoseWeight('sleep_desk')).toBe(0)
    expect(gazePoseWeight('walk')).toBe(0)
    expect(gazePoseWeight('wave')).toBe(0)
  })
})
