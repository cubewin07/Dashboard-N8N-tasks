import type { ApprovalLevel, EmployeeId, Iso, Priority, TaskId } from './primitives'
import { LEVEL_RANK } from './primitives'
import { effectivePriority } from './queue'
import { bossIds } from './selectors'
import type { OfficeState, ReviewItem, Task } from './work'

/**
 * Where work stands (P13-T04): every open task is in exactly one stage, from
 * the moment it is asked for until it is done. Pure, derived from the state.
 */
export type WorkStage = 'queued' | 'working' | 'stuck' | 'review' | 'boss' | 'done'

/** In the order work travels. */
export const WORK_STAGES: readonly WorkStage[] = ['queued', 'working', 'stuck', 'review', 'boss', 'done']

/** One stop on a task's own route; which ones it has depends on its approval level. */
export type JourneyStep = 'queued' | 'working' | ApprovalLevel | 'done'

export interface WorkItem {
  taskId: TaskId
  title: string
  priority: Priority
  /** Who has it in their hands now: the worker, or the one reviewing it. */
  holderId: EmployeeId | null
  /** Stuck work: who it waits for, when that is known. */
  waitingForId: EmployeeId | null
  /** In this stage since. */
  since: Iso
  /** `since` is before today (Vietnam): the time alone would read as today's. */
  sinceEarlierDay: boolean
  steps: JourneyStep[]
  /** Index in `steps` of where it is now. */
  at: number
}

export type Workflow = Record<WorkStage, WorkItem[]>

/** Vietnam has no daylight saving: a fixed offset gives the calendar day. */
const ICT_OFFSET_MS = 7 * 3_600_000
const DAY_MS = 24 * 3_600_000
const ictDay = (iso: Iso) => Math.floor((Date.parse(iso) + ICT_OFFSET_MS) / DAY_MS)

function stageOf(task: Task, review: ReviewItem | undefined, bosses: ReadonlySet<EmployeeId>): WorkStage | null {
  switch (task.status) {
    case 'queued':
      return 'queued'
    case 'in_progress':
      return 'working'
    case 'waiting_help':
    case 'waiting_answer':
    case 'blocked':
      return 'stuck'
    case 'in_review':
      // The same rule as `bossQueue`: a lower review the boss stands in for waits for the boss too.
      return review && (review.level === 'boss' || bosses.has(review.assigneeId)) ? 'boss' : 'review'
    case 'done':
      return 'done'
    default:
      return null
  }
}

/** The stops of a task: asked for, worked on, each approval up to the level it needs, done. */
export function journeyOf(task: Task, review: ReviewItem | undefined): { steps: JourneyStep[]; at: number } {
  const top = Math.max(LEVEL_RANK[task.requiredLevel], review ? LEVEL_RANK[review.level] : 0)
  const levels = (Object.keys(LEVEL_RANK) as ApprovalLevel[])
    .filter((l) => LEVEL_RANK[l] <= top)
    .sort((a, b) => LEVEL_RANK[a] - LEVEL_RANK[b])
  const steps: JourneyStep[] = ['queued', 'working', ...levels, 'done']
  let now: JourneyStep = 'working'
  if (task.status === 'queued') now = 'queued'
  else if (task.status === 'done') now = 'done'
  else if (task.status === 'in_review') now = review?.level ?? 'reviewer'
  return { steps, at: steps.indexOf(now) }
}

function openReviewByTask(state: OfficeState): Map<TaskId, ReviewItem> {
  const map = new Map<TaskId, ReviewItem>()
  for (const r of Object.values(state.reviews)) {
    if (r.status === 'pending' || r.status === 'in_review') map.set(r.taskId, r)
  }
  return map
}

let last: { day: number; config: object; tasks: object; reviews: object; questions: object; help: object; result: Workflow } | null = null

/** Every task by stage, the most pressing first; `done` holds today's, newest first. */
export function workflow(state: OfficeState): Workflow {
  const today = ictDay(state.now)
  if (
    last &&
    last.day === today &&
    last.config === state.config &&
    last.tasks === state.tasks &&
    last.reviews === state.reviews &&
    last.questions === state.questions &&
    last.help === state.help
  ) {
    return last.result
  }
  const result: Workflow = { queued: [], working: [], stuck: [], review: [], boss: [], done: [] }
  const reviews = openReviewByTask(state)
  const bosses = bossIds(state.config)
  const waits = new Map<TaskId, { toId: EmployeeId | null; since: Iso }>()
  for (const h of Object.values(state.help)) {
    if (h.status === 'open' || h.status === 'accepted') waits.set(h.taskId, { toId: h.toId, since: h.createdAt })
  }
  for (const q of Object.values(state.questions)) {
    if (q.status === 'open') waits.set(q.taskId, { toId: q.toId, since: q.createdAt })
  }

  const scores = new Map<TaskId, number>()
  for (const task of Object.values(state.tasks)) {
    const review = reviews.get(task.id)
    const stage = stageOf(task, review, bosses)
    if (!stage) continue
    if (stage === 'done' && (!task.finishedAt || ictDay(task.finishedAt) !== today)) continue
    const wait = stage === 'stuck' ? waits.get(task.id) : undefined
    const reviewed = stage === 'review' || stage === 'boss' ? review : undefined
    let since = task.startedAt ?? task.createdAt
    if (stage === 'queued') since = task.createdAt
    else if (stage === 'done') since = task.finishedAt ?? since
    else if (reviewed) since = reviewed.createdAt
    else if (wait) since = wait.since
    scores.set(task.id, effectivePriority(task, state.now, state.config.policy))
    result[stage].push({
      taskId: task.id,
      title: task.title,
      priority: task.priority,
      holderId: reviewed?.assigneeId ?? task.assigneeId,
      waitingForId: wait?.toId ?? null,
      since,
      sinceEarlierDay: ictDay(since) < today,
      ...journeyOf(task, review),
    })
  }
  for (const stage of WORK_STAGES) {
    result[stage].sort((a, b) =>
      stage === 'done'
        ? b.since.localeCompare(a.since) || a.taskId.localeCompare(b.taskId)
        : scores.get(b.taskId)! - scores.get(a.taskId)! || a.taskId.localeCompare(b.taskId),
    )
  }
  last = {
    day: today,
    config: state.config,
    tasks: state.tasks,
    reviews: state.reviews,
    questions: state.questions,
    help: state.help,
    result,
  }
  return result
}

export interface StageMove {
  from: WorkStage
  to: WorkStage
}

/**
 * Tasks that changed stage since `before` (updated in place to `flow`). A task never
 * seen before, or gone, has not moved.
 */
export function stageMoves(before: Map<TaskId, WorkStage>, flow: Workflow): StageMove[] {
  const moves: StageMove[] = []
  const seen = new Set<TaskId>()
  for (const stage of WORK_STAGES) {
    for (const { taskId } of flow[stage]) {
      seen.add(taskId)
      const from = before.get(taskId)
      if (from && from !== stage) moves.push({ from, to: stage })
      before.set(taskId, stage)
    }
  }
  for (const id of before.keys()) if (!seen.has(id)) before.delete(id)
  return moves
}

/** The task somebody works on right now, with its journey; null when they have none. */
export function journeyForPerson(
  state: OfficeState,
  employeeId: EmployeeId,
): { steps: JourneyStep[]; at: number } | null {
  const taskId = state.people[employeeId]?.taskId
  const task = taskId ? state.tasks[taskId] : undefined
  if (!task || ['cancelled', 'failed'].includes(task.status)) return null
  const review = Object.values(state.reviews).find(
    (r) => r.taskId === task.id && (r.status === 'pending' || r.status === 'in_review'),
  )
  return journeyOf(task, review)
}
