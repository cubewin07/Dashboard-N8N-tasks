import { describe, expect, it } from 'vitest'
import { makeEvent, makeSampleTask } from '@/domain/__fixtures__/builders'
import type { EmployeeId, HelpId, Iso, ReviewId, TaskId } from '@/domain/primitives'
import { angleBetween, canBeInterrupted, conversationPose, swivelTowards } from '../social'
import { TUNING } from '../tuning'
import { gaitOf } from '../director'
import idleJson from '@/content/idle-behaviours.json'
import { parseIdleBehaviours } from '@/domain/visual'
import { makeWorld, runDirector } from './harness'

const ASKER = 'emp_mai' as EmployeeId // cs floor
const HELPER = 'emp_duy' as EmployeeId // marketing floor
const APPROVER = 'emp_thu' as EmployeeId // management floor
const TASK = 'task_social_1' as TaskId

function startTask(w: ReturnType<typeof makeWorld>, assigneeId: EmployeeId) {
  w.emit((seq, at, id) =>
    makeEvent('task.created', { task: makeSampleTask({ id: TASK, assigneeId, createdAt: at }) }, { seq, at, id }),
  )
  w.emit((seq, at, id) =>
    makeEvent('person.activity', { employeeId: assigneeId, activity: 'working' }, { seq, at, id }),
  )
}

describe('social rules', () => {
  it('angles wrap to the shorter side', () => {
    expect(angleBetween(0.1, -0.1)).toBeCloseTo(-0.2)
    expect(angleBetween(3, -3)).toBeCloseTo(2 * Math.PI - 6)
  })

  it('a chair swivels towards a visitor, but only so far', () => {
    expect(swivelTowards(0, 0.5, 1)).toBeCloseTo(0.5)
    expect(swivelTowards(0, Math.PI, 1)).toBeCloseTo(1)
    expect(swivelTowards(0, -2, 1)).toBeCloseTo(-1)
  })

  it('seated listeners stay seated; sleepers and players are left alone', () => {
    expect(conversationPose(true)).toBe('talk')
    expect(conversationPose(false)).toBe('listen')
    expect(canBeInterrupted('sit_work')).toBe(true)
    expect(canBeInterrupted('nap_desk')).toBe(false)
    expect(canBeInterrupted('play_pingpong')).toBe(false)
  })
})

describe('face to face', () => {
  it('accepted help: the asker walks to the helper, they talk in turns, the asker walks back', () => {
    const w = makeWorld('help-visit')
    w.run(0.5)
    startTask(w, ASKER)
    w.emit((seq, at, id) =>
      makeEvent(
        'help.requested',
        {
          help: {
            id: 'help_social_1' as HelpId,
            taskId: TASK,
            fromId: ASKER,
            specialty: 'design',
            toId: HELPER,
            round: 1,
            status: 'open',
            createdAt: at,
            timeoutAt: new Date(Date.parse(at) + 600_000).toISOString() as Iso,
          },
        },
        { seq, at, id },
      ),
    )
    w.emit((seq, at, id) =>
      makeEvent('help.accepted', { helpId: 'help_social_1' as HelpId, byId: HELPER }, { seq, at, id }),
    )
    w.run(0.2)
    expect(w.debug(ASKER)!.intent).toBe(`HelpAt:help_social_1:${HELPER}`)

    const helperFloor = w.layout.seatOf[HELPER]!.floorKey
    const poses = { asker: new Set<string>(), helper: new Set<string>() }
    const met = w.run(240, () => {
      const a = w.debug(ASKER)!
      if (a.floorKey !== helperFloor || a.action !== 'hold') return false
      poses.asker.add(a.pose)
      poses.helper.add(w.debug(HELPER)!.pose)
      return poses.asker.has('talk') && poses.asker.has('listen')
    })
    expect(met).toBeGreaterThan(0)
    // The helper talks back from the chair and never stands up to do it.
    expect([...poses.helper].some((p) => p === 'talk' || p === 'listen')).toBe(true)
    expect(w.director.person(HELPER)!.seated).toBe(true)

    w.emit((seq, at, id) =>
      makeEvent('help.answered', { helpId: 'help_social_1' as HelpId, byId: HELPER }, { seq, at, id }),
    )
    const home = w.layout.seatOf[ASKER]!.floorKey
    const back = w.run(240, () => {
      const a = w.debug(ASKER)!
      return a.floorKey === home && a.pose === 'sit_work'
    })
    expect(back).toBeGreaterThan(0)
    expect(w.director.stats().teleports).toBe(0)
  })

  it('a review decision gets a visible reaction at the worker’s desk', () => {
    const w = makeWorld('reaction')
    w.run(0.5)
    startTask(w, ASKER)
    w.emit((seq, at, id) =>
      makeEvent(
        'review.requested',
        {
          review: {
            id: 'rev_social_1' as ReviewId,
            taskId: TASK,
            level: 'reviewer',
            assigneeId: APPROVER,
            status: 'pending',
            priority: 'normal',
            createdAt: at,
            decidedAt: null,
            decidedBy: null,
            note: null,
          },
        },
        { seq, at, id, actor: { kind: 'employee', id: ASKER } },
      ),
    )
    // The paper reaches the approver and the courier sits back down.
    const home = w.layout.seatOf[ASKER]!.floorKey
    w.run(240, () => w.director.backlogOf(ASKER) === 0 && w.debug(ASKER)!.floorKey === home && w.debug(ASKER)!.action === 'hold')
    w.emit((seq, at, id) =>
      makeEvent(
        'review.decided',
        { reviewId: 'rev_social_1' as ReviewId, decision: 'approved' },
        { seq, at, id, actor: { kind: 'employee', id: APPROVER } },
      ),
    )
    let sawDone = false
    w.run(TUNING.social.reactionExpirySeconds, () => {
      if (w.debug(ASKER)!.pose === 'done') sawDone = true
      return sawDone
    })
    expect(sawDone).toBe(true)
  })
})

describe('walking', () => {
  it('everyone has their own pace, within ±gaitSpread, stable per person', () => {
    const ids = ['emp_mai', 'emp_duy', 'emp_thu', 'emp_bao', 'emp_an', 'emp_linh']
    const g = ids.map(gaitOf)
    for (const v of g) {
      expect(v).toBeGreaterThanOrEqual(1 - TUNING.gaitSpread - 1e-9)
      expect(v).toBeLessThanOrEqual(1 + TUNING.gaitSpread + 1e-9)
    }
    expect(new Set(g.map((v) => v.toFixed(3))).size).toBeGreaterThan(3)
    expect(gaitOf('emp_mai')).toBe(g[0])
  })

  it('eases in from a standstill instead of starting at full speed', () => {
    const w = makeWorld('ease')
    w.run(0.5)
    startTask(w, ASKER)
    w.emit((seq, at, id) =>
      makeEvent('task.handed_off', { taskId: TASK, fromId: ASKER, toId: HELPER }, { seq, at, id }),
    )
    const speeds: number[] = []
    w.run(30, () => {
      const p = w.director.person(ASKER)!
      if (w.debug(ASKER)!.action === 'walk' && p.speed01 > 0) speeds.push(p.speed01)
      return speeds.length >= 8
    })
    expect(speeds[0]!).toBeLessThan(0.5)
    expect(Math.max(...speeds)).toBeGreaterThan(speeds[0]!)
  })
})

describe('idle chats', () => {
  it('one talks while the partner listens, and they swap', () => {
    const idle = parseIdleBehaviours(idleJson)
    let talking = 0
    let listening = 0
    runDirector({
      speed: 30,
      seed: 'emotes',
      director: { idle },
      durationMs: 2 * 3600_000,
      onTick: (director) => {
        for (const p of director.people()) {
          if (p.idleKey !== 'chat_pair') continue
          if (p.pose === 'talk') talking += 1
          if (p.pose === 'listen') listening += 1
        }
      },
    })
    expect(talking).toBeGreaterThan(0)
    expect(listening).toBeGreaterThan(talking * 0.3)
  }, 120_000)
})

describe('sitting down and getting up (2026-12-03)', () => {
  it('rises on the spot first, and sits down by stepping in, turning, then lowering', () => {
    const w = makeWorld('seat-motion')
    w.run(0.5)
    startTask(w, ASKER)
    w.emit((seq, at, id) =>
      makeEvent('task.handed_off', { taskId: TASK, fromId: ASKER, toId: HELPER }, { seq, at, id }),
    )
    // Getting up: standing pose, not seated, and not moving for the rise.
    const rise: { x: number; z: number }[] = []
    w.run(10, () => {
      const d = w.debug(ASKER)!
      if (d.action === 'stand' && d.pose === 'stand') rise.push({ x: d.x, z: d.z })
      return d.action === 'walk'
    })
    expect(rise.length * TUNING.tickSeconds).toBeGreaterThanOrEqual(TUNING.sitDownSeconds * 0.8)
    expect(Math.hypot(rise.at(-1)!.x - rise[0]!.x, rise.at(-1)!.z - rise[0]!.z)).toBeLessThan(0.01)

    // Back home: within the sit action the standing turn comes before the seated pose,
    // and the body still travels into the seat while that pose blends in.
    const home = w.layout.seatOf[ASKER]!.floorKey
    const poses: string[] = []
    const lowering: { x: number; z: number }[] = []
    w.run(240, () => {
      const d = w.debug(ASKER)!
      if (d.floorKey !== home || d.action !== 'sit') return poses.length > 0
      if (poses.at(-1) !== d.pose) poses.push(d.pose)
      if (d.pose === 'sit_work') lowering.push({ x: d.x, z: d.z })
      return false
    })
    expect(poses.indexOf('stand')).toBeGreaterThanOrEqual(0)
    expect(poses.indexOf('sit_work')).toBeGreaterThan(poses.indexOf('stand'))
    expect(lowering.length).toBeGreaterThan(2)
    const travel = Math.hypot(lowering.at(-1)!.x - lowering[0]!.x, lowering.at(-1)!.z - lowering[0]!.z)
    expect(travel).toBeGreaterThan(0.1)
    expect(w.director.stats().teleports).toBe(0)
  })
})
