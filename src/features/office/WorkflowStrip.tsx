import { ChevronRight, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Link } from 'react-router-dom'
import { WORK_STAGES, workflow, type WorkItem, type WorkStage } from '@/domain/workflow'
import { useI18n } from '@/i18n'
import { toneClasses, workStageTone } from '@/lib/status'
import { formatTime, formatTimeDay } from '@/lib/time'
import { cn, fmt } from '@/lib/utils'
import { useOfficeSelector } from '@/office/hooks'
import { usePeopleUi } from '@/office/uiStore'
import { findPerson, type PeopleListGroup } from './peopleListModel'
import { TaskJourney } from './TaskJourney'
import { usePeopleDirectory } from './usePeopleDirectory'
import { useStageMoves } from './useStageMoves'

/** Rows listed per stage; the rest is a number. */
const MAX_ROWS = 8

interface OpenStage {
  rows: WorkItem[]
  more: number
}

function WorkRow({
  item,
  stage,
  directory,
  followHolder,
  onFollow,
}: {
  item: WorkItem
  stage: WorkStage
  directory: readonly PeopleListGroup[] | null
  followHolder: boolean
  onFollow: () => void
}) {
  const { t } = useI18n()
  const nameOf = (id: string | null) => (directory ? findPerson(directory, id)?.name : null) ?? null
  const holder = nameOf(item.holderId)
  const waitingFor = nameOf(item.waitingForId)
  const since = fmt(stage === 'done' ? t.office.workflow.finishedAt : t.office.workflow.since, {
    time: item.sinceEarlierDay ? formatTimeDay(item.since) : formatTime(item.since),
  })
  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-foreground">
          {item.priority === 'urgent' && (
            <span className="mr-1.5 rounded bg-blocked-soft px-1.5 py-0.5 text-[11px] font-semibold text-blocked">
              {t.queue.priority.urgent}
            </span>
          )}
          {item.title}
        </span>
        <span className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <TaskJourney steps={item.steps} at={item.at} />
          <span className="truncate">
            {[
              holder ?? t.office.workflow.unassigned,
              waitingFor && fmt(t.office.workflow.waitingFor, { name: waitingFor }),
              since,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
      </span>
      {holder && <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
    </>
  )
  const box = 'flex min-h-12 w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left'
  if (!holder || !item.holderId) return <div className={box}>{body}</div>
  const holderId = item.holderId
  return (
    <button
      type="button"
      data-work-item={item.taskId}
      title={fmt(followHolder ? t.office.workflow.follow : t.office.workflow.open, { name: holder })}
      onClick={() => {
        const ui = usePeopleUi.getState()
        // First: the drawer gives the focus back to whatever has it when it opens.
        if (followHolder) onFollow()
        ui.select(holderId)
        if (followHolder) ui.follow(holderId)
      }}
      className={cn(
        box,
        'hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
      )}
    >
      {body}
    </button>
  )
}

export interface WorkflowStripProps {
  /** 3D view: the list opens over the scene and picking a task follows whoever has it. */
  overScene?: boolean
  className?: string
}

/**
 * P13-T04 "Dòng việc": how much work is at each stage, from asked for to done,
 * and for each stage which tasks and in whose hands.
 */
export function WorkflowStrip({ overScene = false, className }: WorkflowStripProps) {
  const { t } = useI18n()
  const directory = usePeopleDirectory()
  const [open, setOpen] = useState<WorkStage | null>(null)
  const panelId = useId()
  const rootRef = useRef<HTMLElement>(null)
  useStageMoves(rootRef)

  // One string each, so a feed batch that changes nothing here renders nothing.
  const countsKey = useOfficeSelector((s) => {
    if (!s) return ''
    const flow = workflow(s)
    return WORK_STAGES.map((stage) => flow[stage].length).join(',')
  })
  const openJson = useOfficeSelector((s) => {
    if (!s || !open) return ''
    const rows = workflow(s)[open]
    return JSON.stringify({ rows: rows.slice(0, MAX_ROWS), more: Math.max(0, rows.length - MAX_ROWS) })
  })
  const counts = useMemo(() => countsKey.split(',').map(Number), [countsKey])
  const list = useMemo<OpenStage | null>(
    () => (openJson ? (JSON.parse(openJson) as OpenStage) : null),
    [openJson],
  )

  // Over the scene the list is a popover: a click elsewhere puts it away.
  useEffect(() => {
    if (!open || !overScene) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(null)
    }
    document.addEventListener('pointerdown', onDown)
    return () => document.removeEventListener('pointerdown', onDown)
  }, [open, overScene])

  if (countsKey === '') return null

  const close = (stage: WorkStage) => {
    setOpen(null)
    rootRef.current?.querySelector<HTMLElement>(`[data-work-stage="${stage}"]`)?.focus()
  }
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // In the list the arrows scroll it; for the scene they mean "another floor".
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && (e.target as Element).closest('[data-work-list]')) {
      e.stopPropagation()
      return
    }
    if (e.key !== 'Escape' || !open) return
    // Esc also means "back to the overview" for the scene.
    e.preventDefault()
    e.stopPropagation()
    close(open)
  }

  return (
    <section
      ref={rootRef}
      data-workflow
      aria-label={t.office.workflow.title}
      onKeyDown={onKeyDown}
      className={cn('relative', className)}
    >
      <ol className="grid grid-cols-3 gap-1 rounded-[14px] border border-border bg-surface p-1 sm:grid-cols-6">
        {WORK_STAGES.map((stage, i) => {
          const count = counts[i] ?? 0
          const tone = toneClasses[workStageTone[stage]]
          const isOpen = open === stage
          return (
            <li key={stage} className="min-w-0">
              <button
                type="button"
                data-work-stage={stage}
                aria-expanded={isOpen}
                aria-controls={isOpen ? panelId : undefined}
                onClick={() => setOpen(isOpen ? null : stage)}
                className={cn(
                  'flex min-h-11 w-full items-center gap-2 rounded-[10px] px-2.5 py-1.5 text-left transition-colors hover:bg-surface-muted focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                  isOpen && 'bg-surface-muted',
                )}
              >
                <span
                  aria-hidden
                  data-stage-dot
                  className={cn('size-2 shrink-0 rounded-full', count > 0 ? tone.dot : 'bg-border')}
                />
                <span className="min-w-0 flex-1 text-xs font-medium leading-tight text-muted-foreground">
                  {t.office.workflow.stages[stage]}
                </span>
                {/* The key restarts the bounce whenever the number changes. */}
                <span
                  key={count}
                  data-work-count
                  className={cn(
                    'tabular shrink-0 text-base font-semibold motion-safe:animate-bump',
                    count > 0 ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {count}
                </span>
              </button>
            </li>
          )
        })}
      </ol>

      {open && list && (
        <div
          id={panelId}
          data-work-list={open}
          className={cn(
            'mt-2 rounded-[14px] border border-border bg-surface p-2 motion-safe:animate-fade-in',
            overScene && 'absolute inset-x-0 top-full z-30 mx-auto max-w-xl shadow-[var(--shadow-soft)]',
          )}
        >
          <div className="flex items-center justify-between gap-2 px-2.5 pb-1">
            <h2 className="text-sm font-semibold">{t.office.workflow.stages[open]}</h2>
            <span className="flex items-center gap-1">
              {open === 'boss' && list.rows.length > 0 && (
                <Link
                  to="/queue"
                  className="rounded-lg px-2 py-1.5 text-xs font-semibold text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {t.office.drawer.openQueue}
                </Link>
              )}
              <button
                type="button"
                aria-label={t.common.actions.close}
                onClick={() => close(open)}
                className="grid size-9 place-items-center rounded-lg text-muted-foreground hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <X className="size-4" aria-hidden />
              </button>
            </span>
          </div>
          {list.rows.length === 0 ? (
            <p className="px-2.5 py-3 text-sm text-muted-foreground">{t.office.workflow.empty[open]}</p>
          ) : (
            <ul className="max-h-[min(24rem,50dvh)] overflow-y-auto overscroll-contain">
              {list.rows.map((item) => (
                <li key={item.taskId}>
                  <WorkRow
                    item={item}
                    stage={open}
                    directory={directory}
                    followHolder={overScene}
                    // Out of the way: the scene now shows who it is.
                    onFollow={() => close(open)}
                  />
                </li>
              ))}
            </ul>
          )}
          {list.more > 0 && (
            <p className="px-2.5 pb-1 pt-1.5 text-xs text-muted-foreground">
              {fmt(t.office.workflow.more, { n: list.more })}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
