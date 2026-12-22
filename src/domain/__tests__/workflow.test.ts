import { describe, expect, it } from 'vitest'
import goldenRaw from '../__fixtures__/golden/day-seed-1.json'
import { makeSampleTask, makeSeedConfig, makeState } from '../__fixtures__/builders'
import type { OfficeEvent } from '../events'
import type { EmployeeId, QuestionId, ReviewId, TaskId } from '../primitives'
import { apply, initialState } from '../reducer'
import { bossQueue } from '../selectors'
import type { OfficeState, Question, ReviewItem, Task } from '../work'
import { journeyForPerson, journeyOf, stageMoves, WORK_STAGES, workflow, type WorkStage } from '../workflow'

const NOW = '2026-11-11T09:00:00Z'

function task(id: string, over: Partial<Task>): Task {
  return makeSampleTask({ id: `task_${id}` as TaskId, createdAt: '2026-11-11T08:00:00Z', ...over })
}
function review(taskId: string, over: Partial<ReviewItem> = {}): ReviewItem {
  return {
    id: `rev_${taskId}` as ReviewId,
    taskId: `task_${taskId}` as TaskId,
    level: 'reviewer',
    assigneeId: 'emp_ngoc' as EmployeeId,
    status: 'pending',
    priority: 'normal',
    createdAt: '2026-11-11T08:40:00Z',
    decidedAt: null,
    decidedBy: null,
    note: null,
    ...over,
  }
}
function stateOf(tasks: Task[], over: Partial<OfficeState> = {}): OfficeState {
  return { ...makeState(), now: NOW, tasks: Object.fromEntries(tasks.map((x) => [x.id, x])), ...over }
}
const ids = (items: { taskId: string }[]) => items.map((i) => i.taskId)

describe('workflow (P13-T04)', () => {
  it('puts every task in the stage it is in, in the hands of whoever has it', () => {
    const question: Question = {
      id: 'q_1' as QuestionId,
      taskId: 'task_c' as TaskId,
      fromId: 'emp_mai' as EmployeeId,
      toId: 'emp_thu' as EmployeeId,
      text: '?',
      status: 'open',
      inPerson: true,
      createdAt: '2026-11-11T08:30:00Z',
      answeredAt: null,
    }
    const flow = workflow(
      stateOf(
        [
          task('a', { status: 'queued', assigneeId: null }),
          task('b', { status: 'in_progress', startedAt: '2026-11-11T08:10:00Z' }),
          task('c', { status: 'waiting_answer' }),
          task('d', { status: 'in_review' }),
          task('e', { status: 'in_review', requiredLevel: 'boss' }),
          task('f', { status: 'done', finishedAt: '2026-11-11T08:50:00Z' }),
          task('g', { status: 'cancelled', finishedAt: '2026-11-11T08:50:00Z' }),
        ],
        {
          reviews: {
            rev_d: review('d'),
            rev_e: review('e', { level: 'boss', assigneeId: 'emp_boss' as EmployeeId }),
          },
          questions: { [question.id]: question },
        },
      ),
    )
    expect(Object.fromEntries(WORK_STAGES.map((s) => [s, ids(flow[s])]))).toEqual({
      queued: ['task_a'],
      working: ['task_b'],
      stuck: ['task_c'],
      review: ['task_d'],
      boss: ['task_e'],
      done: ['task_f'],
    })
    expect(flow.queued[0]!.holderId).toBeNull()
    expect(flow.working[0]!.since).toBe('2026-11-11T08:10:00Z')
    expect(flow.stuck[0]).toMatchObject({ holderId: 'emp_mai', waitingForId: 'emp_thu', since: question.createdAt })
    expect(flow.review[0]).toMatchObject({ holderId: 'emp_ngoc', since: '2026-11-11T08:40:00Z' })
    expect(flow.boss[0]!.holderId).toBe('emp_boss')
  })

  it('a lower review the boss stands in for waits for the boss, like in the queue', () => {
    const boss = makeState().config.employees.find((e) => e.roleKey === 'owner')!
    const state = stateOf([task('m', { status: 'in_review', requiredLevel: 'dept_manager' })], {
      reviews: { rev_m: review('m', { level: 'dept_manager', assigneeId: boss.id }) },
    })
    expect(ids(workflow(state).boss)).toEqual(['task_m'])
    expect(ids(workflow(state).boss)).toEqual(bossQueue(state).map((x) => x.taskId))
  })

  it('marks work that has waited since an earlier day', () => {
    const flow = workflow(
      stateOf([
        task('today', { status: 'queued' }),
        // 16:00 the day before, Vietnam time.
        task('old', { status: 'queued', createdAt: '2026-11-10T09:00:00Z' }),
      ]),
    )
    expect(Object.fromEntries(flow.queued.map((i) => [i.taskId, i.sinceEarlierDay]))).toEqual({
      task_today: false,
      task_old: true,
    })
  })

  it('counts only what was finished today in Vietnam, newest first', () => {
    const flow = workflow(
      stateOf([
        // 23:30 yesterday and 00:30 today, Vietnam time.
        task('old', { status: 'done', finishedAt: '2026-11-10T16:30:00Z' }),
        task('early', { status: 'done', finishedAt: '2026-11-10T17:30:00Z' }),
        task('late', { status: 'done', finishedAt: '2026-11-11T08:00:00Z' }),
      ]),
    )
    expect(ids(flow.done)).toEqual(['task_late', 'task_early'])
  })

  it('starts the day at zero even when nothing else changed', () => {
    const state = stateOf([task('x', { status: 'done', finishedAt: '2026-11-11T08:00:00Z' })])
    expect(workflow(state).done).toHaveLength(1)
    expect(workflow({ ...state, now: '2026-11-11T17:00:01Z' }).done).toHaveLength(0)
  })

  it('lists the most pressing first', () => {
    const flow = workflow(
      stateOf([
        task('n', { status: 'queued', priority: 'normal' }),
        task('u', { status: 'queued', priority: 'urgent' }),
      ]),
    )
    expect(ids(flow.queued)).toEqual(['task_u', 'task_n'])
  })

  it('a journey has exactly the approvals the task needs', () => {
    expect(journeyOf(task('a', { status: 'queued' }), undefined)).toEqual({
      steps: ['queued', 'working', 'reviewer', 'done'],
      at: 0,
    })
    expect(
      journeyOf(task('a', { status: 'in_review', requiredLevel: 'boss' }), review('a', { level: 'dept_manager' })),
    ).toEqual({ steps: ['queued', 'working', 'reviewer', 'dept_manager', 'boss', 'done'], at: 3 })
    // Passed further up than the rules asked for.
    expect(journeyOf(task('a', { status: 'in_review' }), review('a', { level: 'boss' })).steps).toContain('boss')
  })

  it('nobody without a task has a journey', () => {
    expect(journeyForPerson(stateOf([]), 'emp_mai' as EmployeeId)).toBeNull()
  })

  it('adds up all day long: every open task is in one stage, the boss column is the boss queue', () => {
    const golden = goldenRaw as unknown as { startIso: string; events: OfficeEvent[] }
    let state = initialState(makeSeedConfig(), golden.startIso)
    let seenBoss = 0
    golden.events.forEach((event, i) => {
      state = apply(state, event)
      if (i % 50 !== 0) return
      const flow = workflow(state)
      const open = Object.values(state.tasks).filter((x) => !['done', 'cancelled', 'failed'].includes(x.status))
      const listed = WORK_STAGES.filter((s) => s !== 'done').flatMap((s) => ids(flow[s]))
      expect(listed.sort()).toEqual(open.map((x) => x.id).sort())
      const bossReviews = bossQueue(state).filter((x) => x.kind === 'review')
      expect(ids(flow.boss).sort()).toEqual(bossReviews.map((x) => x.taskId).sort())
      seenBoss = Math.max(seenBoss, flow.boss.length)
      for (const stage of WORK_STAGES) for (const item of flow[stage]) expect(item.at).toBeGreaterThanOrEqual(0)
    })
    expect(seenBoss).toBeGreaterThan(0)
  })

  it('reports which tasks moved on, not the ones that appeared or left', () => {
    const seen = new Map<TaskId, WorkStage>()
    const started = { status: 'in_progress' } as const
    expect(stageMoves(seen, workflow(stateOf([task('a', { status: 'queued' }), task('b', started)])))).toEqual([])
    const next = workflow(stateOf([task('a', started), task('c', { status: 'queued' })]))
    expect(stageMoves(seen, next)).toEqual([{ from: 'queued', to: 'working' }])
    expect([...seen.keys()].sort()).toEqual(['task_a', 'task_c'])
    expect(stageMoves(seen, next)).toEqual([])
  })
})
