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
  createFidgetState,
  FIDGET_FADE_S,
  FIDGET_MAX_GAP_S,
  FIDGETS_SEATED,
  FIDGETS_STANDING,
  fidgetsFor,
  stepFidget,
  stepTurnWeight,
  isSeatedClip,
  SIT_LEAN_RAD,
  sitFootWeight,
  sitLeanAt,
  TURN_STEP_FROM,
  TURN_STEP_FULL,
  TURN_STEP_MAX,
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

describe('fidgets (P12-T11)', () => {
  const dur = () => 3

  function run(seed: number, base: string, seconds: number, dt = 0.1, motion = 1) {
    const st = createFidgetState(seed)
    const played: string[] = []
    let last: string | null = null
    for (let t = 0; t < seconds; t += dt) {
      const f = stepFidget(st, seed, base, dt, motion, dur)
      if (f !== null && f !== last) played.push(f)
      last = f
    }
    return played
  }

  it('only long idles and seated work get fidgets, never talk, props or walks', () => {
    expect(fidgetsFor('idle')).toEqual(FIDGETS_STANDING)
    expect(fidgetsFor('elevator_wait')).toEqual(FIDGETS_STANDING)
    expect(fidgetsFor('sit_type')).toEqual(FIDGETS_SEATED)
    expect(fidgetsFor('holding')).toEqual([])
    for (const clip of ['walk', 'stand_talk_a', 'drink', 'sit_phone', 'sit_read', 'sleep_desk', 'karaoke']) {
      expect(fidgetsFor(clip)).toEqual([])
    }
  })

  it('plays a few per minute, picks from the right set, and varies by person', () => {
    const a = run(1, 'idle', 120)
    const b = run(2, 'idle', 120)
    expect(a.length).toBeGreaterThanOrEqual(2)
    expect(a.length).toBeLessThanOrEqual(8)
    for (const f of a) expect(FIDGETS_STANDING).toContain(f)
    const seated = run(3, 'sit_type', 240)
    for (const f of seated) expect(FIDGETS_SEATED).toContain(f)
    expect(seated.length).toBeLessThan(run(3, 'idle', 240).length + 1)
    expect(a.join()).not.toBe(b.join())
    expect(run(1, 'idle', 120).join()).toBe(a.join())
  })

  it('a fidget lasts its clip minus the fade back, and the base returns', () => {
    const st = createFidgetState(5)
    let first = -1
    let ended = -1
    for (let i = 0; i < 600; i += 1) {
      const f = stepFidget(st, 5, 'idle', 0.05, 1, dur)
      if (f !== null && first < 0) first = i
      if (first >= 0 && f === null && ended < 0) ended = i
    }
    expect(first).toBeGreaterThan(0)
    expect(first * 0.05).toBeLessThanOrEqual(3 + FIDGET_MAX_GAP_S + 0.1)
    const length = (ended - first) * 0.05
    expect(length).toBeGreaterThan(3 - FIDGET_FADE_S - 0.06)
    expect(length).toBeLessThan(3 - FIDGET_FADE_S + 0.11)
  })

  it('a pose change cancels it; paused and reduced motion freeze or stop it', () => {
    const st = createFidgetState(7)
    expect(stepFidget(st, 7, 'idle', 0.1, 1, dur)).toBeNull() // entering a pose only records it
    expect(st.wait).toBeGreaterThan(4)
    st.wait = 0.01
    expect(stepFidget(st, 7, 'idle', 0.1, 1, dur)).not.toBeNull()
    const playing = st.clip
    expect(stepFidget(st, 7, 'idle', 0, 1, dur)).toBe(playing)
    const left = st.left
    stepFidget(st, 7, 'idle', 0, 1, dur)
    expect(st.left).toBe(left)
    expect(stepFidget(st, 7, 'walk', 0.1, 1, dur)).toBeNull()
    expect(st.clip).toBeNull()
    expect(run(9, 'idle', 120, 0.1, 0)).toEqual([])
  })
})

describe('P12-T14 turn steps', () => {
  const settle = (rate: number, base: string, motion = 1, seconds = 2): number => {
    let w = 0
    for (let t = 0; t < seconds; t += 1 / 30) w = stepTurnWeight(w, rate, base, 1 / 30, motion)
    return w
  }

  it('stays still for a glance, steps fully for a fast turn, either way round', () => {
    expect(settle(TURN_STEP_FROM * 0.9, 'idle')).toBe(0)
    expect(settle(TURN_STEP_FULL, 'idle')).toBeCloseTo(TURN_STEP_MAX, 3)
    expect(settle(-TURN_STEP_FULL * 2, 'elevator_wait')).toBeCloseTo(TURN_STEP_MAX, 3)
    const mid = settle((TURN_STEP_FROM + TURN_STEP_FULL) / 2, 'stand_talk_a')
    expect(mid).toBeGreaterThan(0.3 * TURN_STEP_MAX)
    expect(mid).toBeLessThan(0.7 * TURN_STEP_MAX)
  })

  it('never steps while walking, seated, holding something or fidgeting', () => {
    for (const base of ['walking', 'sit_idle', 'holding', 'fidget', 'drink']) {
      expect(settle(10, base)).toBe(0)
    }
  })

  it('eases in fast and out slower, lands on 0, holds while paused, and is off for reduced motion', () => {
    const up = stepTurnWeight(0, 10, 'idle', 0.1, 1)
    expect(up).toBeGreaterThan(0.6 * TURN_STEP_MAX)
    const down = stepTurnWeight(TURN_STEP_MAX, 0, 'idle', 0.1, 1)
    expect(TURN_STEP_MAX - down).toBeLessThan(up)
    let w = 1
    for (let t = 0; t < 3; t += 1 / 30) w = stepTurnWeight(w, 0, 'idle', 1 / 30, 1)
    expect(w).toBe(0)
    expect(stepTurnWeight(0.5, 10, 'idle', 0, 1)).toBe(0.5)
    expect(stepTurnWeight(0.5, 10, 'idle', 0.1, 0)).toBe(0)
  })
})

describe('P12-T15 sitting down and getting up', () => {
  it('leans forward halfway and is upright at both ends', () => {
    expect(sitLeanAt(0, 1)).toBe(0)
    expect(sitLeanAt(1, 1)).toBe(0)
    expect(sitLeanAt(0.5, 1)).toBeCloseTo(SIT_LEAN_RAD, 6)
    expect(sitLeanAt(0.1, 1)).toBeLessThan(sitLeanAt(0.3, 1))
    expect(sitLeanAt(0.5, 0)).toBe(0)
  })

  it('keeps the feet on the floor in between only', () => {
    expect(sitFootWeight(0, 1)).toBe(0)
    expect(sitFootWeight(1, 1)).toBe(0)
    for (const p of [0.2, 0.5, 0.8]) expect(sitFootWeight(p, 1)).toBe(1)
    expect(sitFootWeight(0.5, 0)).toBe(0)
  })

  it('knows seated clips from standing ones', () => {
    expect(isSeatedClip('sit_type')).toBe(true)
    expect(isSeatedClip('walk')).toBe(false)
    expect(isSeatedClip(null)).toBe(false)
  })
})
