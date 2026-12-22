import type { JourneyStep } from '@/domain/workflow'
import { useI18n } from '@/i18n'
import { cn, fmt } from '@/lib/utils'

export interface TaskJourneyProps {
  steps: readonly JourneyStep[]
  /** Index of the current step. */
  at: number
  /** Name the current step next to the bar. */
  showLabel?: boolean
  className?: string
}

/** A task's own route as a small bar: walked, here, still to come. */
export function TaskJourney({ steps, at, showLabel = false, className }: TaskJourneyProps) {
  const { t } = useI18n()
  const here = steps[at]
  if (!here) return null
  const finished = here === 'done'
  return (
    <span className={cn('flex min-w-0 items-center gap-2', className)} data-task-journey={here}>
      <span aria-hidden className="flex shrink-0 items-center gap-0.5">
        {steps.map((step, i) => (
          <span
            key={step}
            className={cn(
              'h-1.5 rounded-full transition-[width,background-color] duration-300 motion-reduce:transition-none',
              i === at && !finished ? 'w-5 bg-primary' : 'w-2.5',
              i < at || finished ? 'bg-done' : i > at && 'bg-border',
            )}
          />
        ))}
      </span>
      <span className="sr-only">
        {fmt(t.office.workflow.stepOf, {
          n: at + 1,
          total: steps.length,
          step: t.office.workflow.steps[here],
        })}
      </span>
      {showLabel && (
        <span aria-hidden className="truncate text-xs font-medium">
          {t.office.workflow.steps[here]}
        </span>
      )}
    </span>
  )
}
