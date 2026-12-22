import {
  Check,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Inbox,
  MessageSquareWarning,
  RotateCcw,
  ShieldAlert,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '@/app/auth'
import { CommandButton, ListSkeleton, LoadErrorState, PageHeader, TimeAgo } from '@/components'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import type { Command } from '@/domain/commands'
import { newId } from '@/domain/ids'
import { wallUlid } from '@/lib/ulid'
import type { QuestionId, ReviewId } from '@/domain/primitives'
import { bossQueue, pileFor, type BossQueueItem } from '@/domain/selectors'
import { IntakeBox } from '@/features/office/IntakeBox'
import { useI18n } from '@/i18n'
import { priorityTone, toneClasses } from '@/lib/status'
import { cn, fmt } from '@/lib/utils'
import { useBootFailure, useConfig, useFeedPhase, useLabel, useOfficeSelector } from '@/office/hooks'
import { startOffice } from '@/office/store'
import { dropLingering, lingerOn, mergeLingering, type LingerMap } from './lingering'

const APPLIED_GRACE_MS = 1500

interface BossQueueCardProps {
  item: BossQueueItem
  /** Resolved: fading out, nothing on it can be used any more. */
  leaving: boolean
  onLeft: (id: string) => void
}

function BossQueueCard({ item, leaving, onLeft }: BossQueueCardProps) {
  const { t } = useI18n()
  const label = useLabel()
  const { session } = useAuth()
  const { config } = useConfig()

  const [whyOpen, setWhyOpen] = useState(true)
  const [note, setNote] = useState('')
  const [answer, setAnswer] = useState('')

  const id = item.id
  useEffect(() => {
    if (!leaving) return
    const timer = setTimeout(() => onLeft(id), APPLIED_GRACE_MS)
    return () => clearTimeout(timer)
  }, [leaving, id, onLeft])

  const pTone = priorityTone[item.priority]
  const pCls = toneClasses[pTone]
  const taskTitle = item.task?.title ?? item.question?.text ?? item.id

  const makeDecideCommand = (
    decision: 'approved' | 'changes_requested' | 'rejected',
  ): Command<'review.decide'> => ({
    v: 1,
    id: newId('cmd', wallUlid),
    type: 'review.decide',
    issuedBy: {
      userId: session?.email ?? 'usr_boss',
      role: 'boss',
    },
    issuedAt: new Date().toISOString(),
    payload: {
      reviewId: item.id as ReviewId,
      decision,
      ...(note.trim().length > 0 ? { note: note.trim() } : {}),
    },
  })

  const makeAnswerCommand = (): Command<'question.answer'> => ({
    v: 1,
    id: newId('cmd', wallUlid),
    type: 'question.answer',
    issuedBy: {
      userId: session?.email ?? 'usr_boss',
      role: 'boss',
    },
    issuedAt: new Date().toISOString(),
    payload: {
      questionId: item.id as QuestionId,
      answer: answer.trim(),
    },
  })

  const activeDepts = useMemo(
    () => (config?.departments ?? []).filter((d) => d.active),
    [config],
  )

  return (
    <article
      data-queue-item={item.id}
      data-task-id={item.taskId}
      data-queue-kind={item.kind}
      data-leaving={leaving || undefined}
      className={cn(
        'space-y-3.5 rounded-[14px] border border-border bg-surface p-4 transition-shadow duration-200 hover:shadow-[var(--shadow-soft)]',
        // P12-T04: a resolved card shows its "Đã áp dụng" state in place, then fades away.
        leaving && 'pointer-events-none animate-leave',
      )}
      style={leaving ? { animationDuration: `${APPLIED_GRACE_MS}ms` } : undefined}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold',
                pCls.bg,
                pCls.text,
              )}
            >
              <span aria-hidden className={cn('size-1.5 rounded-full', pCls.dot)} />
              <span>{t.queue.priority[item.priority]}</span>
            </span>

            <span className="rounded-md bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
              {t.queue.kindBadge[item.kind]}
            </span>

            {item.department && (
              <span className="rounded-md border border-border px-2 py-0.5 text-[11px] font-medium text-foreground">
                {label(item.department.label)}
              </span>
            )}
          </div>

          <h3 className="text-base font-semibold text-foreground">{taskTitle}</h3>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {item.requester && (
              <span>
                {fmt(t.queue.requesterLabel, { name: item.requester.name })}
              </span>
            )}
            {item.assignee && (
              <span>
                {fmt(t.queue.assigneeLabel, { name: item.assignee.name })}
              </span>
            )}
            <TimeAgo iso={item.createdAt} />
          </div>
        </div>
      </div>

      {item.kind === 'review' ? (
        <div className="space-y-3">
          {/* Why does this need the boss? */}
          <div className="rounded-xl border border-border bg-surface-muted/40 p-3">
            <button
              type="button"
              data-why-boss-toggle
              aria-expanded={whyOpen}
              onClick={() => setWhyOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 text-left text-xs font-semibold text-foreground"
            >
              <span className="inline-flex items-center gap-1.5">
                <ShieldAlert className="size-3.5 text-waiting" aria-hidden />
                <span>{t.queue.whyBossToggle}</span>
              </span>
              {whyOpen ? (
                <ChevronUp className="size-4 text-muted-foreground" aria-hidden />
              ) : (
                <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
              )}
            </button>

            {whyOpen && (
              <ul
                data-why-boss-rules
                className="mt-2 list-inside list-disc space-y-1 text-xs text-muted-foreground"
              >
                {item.matchedRules.length > 0 ? (
                  item.matchedRules.map((rule) => (
                    <li
                      key={rule.id}
                      data-rule-id={rule.id}
                      className="text-foreground"
                    >
                      {label(rule.label)}
                    </li>
                  ))
                ) : (
                  <li>{t.queue.whyBossDefault}</li>
                )}
              </ul>
            )}
          </div>

          {/* Feedback note input */}
          <div className="space-y-1">
            <label htmlFor={`note-${item.id}`} className="sr-only">
              {t.queue.notePlaceholder}
            </label>
            <textarea
              id={`note-${item.id}`}
              data-review-note-input
              readOnly={leaving}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t.queue.notePlaceholder}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-xs text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring sm:text-sm"
            />
            {note.trim().length === 0 && (
              <p className="text-[11px] text-muted-foreground">
                {t.queue.noteRequiredHint}
              </p>
            )}
          </div>

          {/* Decision CommandButtons */}
          <div className="flex flex-wrap items-center gap-2">
            <CommandButton
              size="sm"
              icon={Check}
              disabled={leaving}
              data-testid={`approve-${item.id}`}
              officeCommand={() => makeDecideCommand('approved')}
            >
              {t.queue.actions.approve}
            </CommandButton>

            <CommandButton
              size="sm"
              variant="outline"
              icon={RotateCcw}
              disabled={leaving || note.trim().length === 0}
              data-testid={`changes-${item.id}`}
              officeCommand={() => makeDecideCommand('changes_requested')}
            >
              {t.queue.actions.requestChanges}
            </CommandButton>

            <CommandButton
              size="sm"
              variant="outline"
              icon={X}
              disabled={leaving}
              data-testid={`reject-${item.id}`}
              officeCommand={() => makeDecideCommand('rejected')}
            >
              {t.queue.actions.reject}
            </CommandButton>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          {item.question && (
            <div className="flex items-start gap-2 rounded-xl border border-waiting/30 bg-waiting-soft/50 p-3 text-sm text-foreground">
              <HelpCircle className="mt-0.5 size-4 shrink-0 text-waiting" aria-hidden />
              <span>{item.question.text}</span>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {activeDepts.map((dept) => (
              <button
                key={dept.id}
                type="button"
                onClick={() =>
                  setAnswer(
                    fmt(t.queue.quickAssignPrefix, {
                      dept: label(dept.label),
                    }),
                  )
                }
                className="rounded-md border border-border bg-surface-muted px-2 py-1 text-xs font-medium text-foreground hover:bg-primary-soft hover:text-primary"
              >
                {fmt(t.queue.quickAssignPrefix, { dept: label(dept.label) })}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label htmlFor={`answer-${item.id}`} className="sr-only">
              {t.queue.answerPlaceholder}
            </label>
            <input
              id={`answer-${item.id}`}
              data-question-answer-input
              readOnly={leaving}
              type="text"
              name="answer"
              autoComplete="off"
              value={answer}
              onChange={(e) => setAnswer(e.target.value)}
              placeholder={t.queue.answerPlaceholder}
              className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
            />
            <CommandButton
              size="sm"
              icon={MessageSquareWarning}
              disabled={leaving || answer.trim().length === 0}
              data-testid={`answer-${item.id}`}
              officeCommand={makeAnswerCommand}
            >
              {t.queue.actions.answerQuestion}
            </CommandButton>
          </div>
        </div>
      )}
    </article>
  )
}

export function QueuePage() {
  const { t } = useI18n()
  const label = useLabel()
  const { config, status } = useConfig()
  const state = useOfficeSelector((s) => s)
  const [tab, setTab] = useState<'boss' | 'departments'>('boss')
  const { retry } = useBootFailure()
  const phase = useFeedPhase()

  useEffect(() => {
    if (!config && status === 'loading') {
      startOffice()
    }
  }, [config, status])

  const liveBossItems = useMemo(
    () => (state ? bossQueue(state) : []),
    [state],
  )

  // Keep recently resolved items mounted briefly so the CommandButton 'applied' state is visible before leaving
  // Items that left the live queue are captured during render (no effect, so the
  // row never unmounts) and cleared by a timer once the grace period ends.
  // Each lingering item keeps the place it had, so it stays where the boss clicked it,
  // and each card runs its own grace period (`onLeft`).
  const [lingerMap, setLingerMap] = useState<LingerMap<BossQueueItem>>({})
  const [prevLiveItems, setPrevLiveItems] =
    useState<BossQueueItem[]>(liveBossItems)

  const liveBossIds = useMemo(
    () => new Set(liveBossItems.map((i) => i.id)),
    [liveBossItems],
  )
  if (prevLiveItems !== liveBossItems) {
    setPrevLiveItems(liveBossItems)
    const prevIds = new Set(prevLiveItems.map((i) => i.id))
    if (prevLiveItems.some((i) => !liveBossIds.has(i.id))) {
      const shown = mergeLingering(prevLiveItems, Object.values(lingerMap), prevIds)
      setLingerMap(lingerOn(shown, liveBossIds))
    }
  }
  const onLeft = useCallback((id: string) => setLingerMap((map) => dropLingering(map, id)), [])

  const displayedBossItems = useMemo(
    () => mergeLingering(liveBossItems, Object.values(lingerMap), liveBossIds),
    [liveBossItems, lingerMap, liveBossIds],
  )

  const departmentApprovers = useMemo(() => {
    if (!state || !config) return []
    const roleMap = new Map(config.roles.map((r) => [r.key, r]))
    const deptMap = new Map(config.departments.map((d) => [d.id, d]))

    return config.employees
      .filter((emp) => {
        if (emp.state !== 'active') return false
        const r = roleMap.get(emp.roleKey)
        return r?.caps.approveLevel !== null && !r?.caps.humanOwner
      })
      .map((emp) => {
        const role = roleMap.get(emp.roleKey)!
        const dept = emp.departmentId ? (deptMap.get(emp.departmentId) ?? null) : null
        const pile = pileFor(state, emp.id)
        return {
          emp,
          role,
          dept,
          pileCount: pile.length,
          topItems: pile.slice(0, 5).map((rev) => ({
            review: rev,
            task: state.tasks[rev.taskId] ?? null,
          })),
        }
      })
  }, [state, config])

  return (
    <div data-queue-page className="space-y-5 pb-12">
      <PageHeader title={t.queue.title} description={t.queue.description} />

      {/* Mobile intake box at top of #/queue */}
      <div className="lg:hidden">
        <IntakeBox />
      </div>

      {/* Tabs */}
      <Tabs
        value={tab}
        onValueChange={(v) => setTab(v === 'departments' ? 'departments' : 'boss')}
      >
      <TabsList
        aria-label={t.queue.title}
        className="flex h-auto flex-wrap gap-2 rounded-none border-b border-border bg-transparent p-0 pb-3"
      >
        <TabsTrigger
          value="boss"
          data-queue-tab="boss"
          className="gap-2 bg-surface-muted px-3.5 py-2 font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
        >
          <span>{t.queue.tabs.boss}</span>
          {phase === 'ready' ? (
          <span
            data-boss-queue-count
            className={cn(
              'tabular rounded-full px-2 py-0.5 text-xs font-bold',
              tab === 'boss'
                ? 'bg-primary-foreground/20 text-primary-foreground'
                : 'bg-surface text-foreground',
            )}
          >
            {liveBossItems.length}
          </span>
          ) : null}
        </TabsTrigger>

        <TabsTrigger
          value="departments"
          data-queue-tab="departments"
          className="gap-2 bg-surface-muted px-3.5 py-2 font-semibold data-[state=active]:bg-primary data-[state=active]:text-primary-foreground"
        >
          <span>{t.queue.tabs.departments}</span>
        </TabsTrigger>
      </TabsList>

      <TabsContent value="boss" className="mt-0">
        {phase === 'failed' ? (
          <LoadErrorState onRetry={retry} />
        ) : phase === 'connecting' ? (
          <ListSkeleton label={t.queue.loading} />
        ) : displayedBossItems.length === 0 ? (
          <div
            data-queue-empty
            className="flex flex-col items-center justify-center gap-2 rounded-[14px] border border-dashed border-border bg-surface px-4 py-12 text-center"
          >
            <Inbox className="size-6 text-muted-foreground" aria-hidden />
            <p className="text-sm text-muted-foreground">{t.queue.emptyBoss}</p>
          </div>
        ) : (
          <div data-boss-queue-list className="stagger-in space-y-4">
            {displayedBossItems.map((item) => (
              <BossQueueCard key={item.id} item={item} leaving={!liveBossIds.has(item.id)} onLeft={onLeft} />
            ))}
          </div>
        )}
      </TabsContent>

      <TabsContent value="departments" className="mt-0">
        {phase === 'failed' ? (
          <LoadErrorState onRetry={retry} />
        ) : phase === 'connecting' ? (
          <ListSkeleton label={t.queue.loading} />
        ) : (
        <div data-dept-queue-list className="stagger-in grid gap-4 md:grid-cols-2">
          {departmentApprovers.map(({ emp, role, dept, pileCount, topItems }) => (
            <section
              key={emp.id}
              data-approver-pile={emp.id}
              className="rounded-[14px] border border-border bg-surface p-4"
            >
              <header className="flex items-center justify-between gap-2 border-b border-border pb-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="text-sm font-semibold text-foreground">
                      {emp.name}
                    </h3>
                    <span className="rounded bg-surface-muted px-2 py-0.5 text-xs text-muted-foreground">
                      {label(role.label)}
                    </span>
                    {dept && (
                      <span className="text-xs text-muted-foreground">
                        · {label(dept.label)}
                      </span>
                    )}
                  </div>
                </div>
                <span className="tabular shrink-0 rounded-full bg-waiting-soft px-2.5 py-1 text-xs font-semibold text-waiting">
                  {fmt(t.queue.pileCount, { n: pileCount })}
                </span>
              </header>

              <div className="mt-3 space-y-2">
                {topItems.length === 0 ? (
                  <p className="py-3 text-center text-xs text-muted-foreground">
                    {t.queue.emptyDepartmentPile}
                  </p>
                ) : (
                  topItems.map(({ review, task }) => {
                    const pCls = toneClasses[priorityTone[review.priority]]
                    return (
                      <div
                        key={review.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-muted/30 px-3 py-2 text-xs"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <span
                            aria-hidden
                            className={cn('size-2 shrink-0 rounded-full', pCls.dot)}
                          />
                          <span className="truncate font-medium text-foreground">
                            {task?.title ?? review.taskId}
                          </span>
                        </div>
                        <TimeAgo
                          iso={review.createdAt}
                          className="shrink-0 text-muted-foreground"
                        />
                      </div>
                    )
                  })
                )}
              </div>
            </section>
          ))}
        </div>
        )}
      </TabsContent>
      </Tabs>
    </div>
  )
}
