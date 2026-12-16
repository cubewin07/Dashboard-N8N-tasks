import { describe, expect, it } from 'vitest'
import {
  clipStartPhase,
  crossfadeSeconds,
  HOLD_ENTER_MPS,
  HOLD_EXIT_MPS,
  holdLocomotion,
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
