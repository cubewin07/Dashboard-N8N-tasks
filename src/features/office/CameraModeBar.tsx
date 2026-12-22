import { Building2, Compass, Layers, SunMoon, UserCheck } from 'lucide-react'
import { useI18n } from '@/i18n'
import { cn } from '@/lib/utils'
import { useOfficePrefs } from '@/office/prefs'
import { usePeopleUi } from '@/office/uiStore'
import { defaultFloorTarget, useViewStore } from '@/scene/camera/viewStore'
import { Legend } from './Legend'

export interface CameraModeBarProps {
  floorKeys: readonly string[]
}

/**
 * The bar shares its row with the floor picker and the simulator panel, so its labels
 * go by the room it has (`@container` in OfficeCanvas), not by the window: short of
 * room, only the active mode keeps its word.
 */
const labelClass = (active: boolean) => (active ? undefined : 'sr-only @lg:not-sr-only')

export function CameraModeBar({ floorKeys }: CameraModeBarProps) {
  const { t } = useI18n()
  const mode = useViewStore((s) => s.mode)
  const focusedFloorKey = useViewStore((s) => s.focusedFloorKey)
  const hoveredFloorKey = useViewStore((s) => s.hoveredFloorKey)
  const setOverview = useViewStore((s) => s.setOverview)
  const setFree = useViewStore((s) => s.setFree)
  const focusFloor = useViewStore((s) => s.focusFloor)
  const selectedId = usePeopleUi((s) => s.selectedId)
  const followedId = usePeopleUi((s) => s.followedId)
  const follow = usePeopleUi((s) => s.follow)
  const followTarget = followedId ?? selectedId
  const dayNight = useOfficePrefs((s) => s.dayNight)
  const setDayNight = useOfficePrefs((s) => s.setDayNight)

  const handleFloorMode = () => {
    const target = defaultFloorTarget({ hoveredFloorKey, focusedFloorKey }, floorKeys)
    if (target) {
      focusFloor(target)
    }
  }

  return (
    <div
      role="toolbar"
      aria-label={t.office.cameraModeAriaLabel}
      data-camera-mode-bar
      className="pointer-events-auto inline-flex max-w-full flex-wrap items-center justify-center gap-1 rounded-[12px] border border-border bg-surface/90 p-1.5 shadow-sm backdrop-blur-md"
    >
      <button
        type="button"
        data-camera-mode="overview"
        aria-pressed={mode === 'overview'}
        title={t.office.modeOverview}
        onClick={setOverview}
        className={cn(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,scale] duration-200 ease-out-quart active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          mode === 'overview'
            ? 'bg-primary text-primary-foreground'
            : 'text-foreground hover:bg-surface-muted',
        )}
      >
        <Building2 className="size-3.5" aria-hidden="true" />
        <span className={labelClass(mode === 'overview')}>{t.office.modeOverview}</span>
      </button>

      <button
        type="button"
        data-camera-mode="free"
        aria-pressed={mode === 'free'}
        title={t.office.modeFree}
        onClick={setFree}
        className={cn(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,scale] duration-200 ease-out-quart active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          mode === 'free'
            ? 'bg-primary text-primary-foreground'
            : 'text-foreground hover:bg-surface-muted',
        )}
      >
        <Compass className="size-3.5" aria-hidden="true" />
        <span className={labelClass(mode === 'free')}>{t.office.modeFree}</span>
      </button>

      <button
        type="button"
        data-camera-mode="floor"
        aria-pressed={mode === 'floor' && followedId === null}
        title={t.office.modeFloor}
        onClick={handleFloorMode}
        className={cn(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,scale] duration-200 ease-out-quart active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          mode === 'floor' && followedId === null
            ? 'bg-primary text-primary-foreground'
            : 'text-foreground hover:bg-surface-muted',
        )}
      >
        <Layers className="size-3.5" aria-hidden="true" />
        <span className={labelClass(mode === 'floor' && followedId === null)}>{t.office.modeFloor}</span>
      </button>

      <button
        type="button"
        data-camera-mode="follow"
        aria-pressed={followedId !== null}
        disabled={followTarget === null}
        title={followTarget === null ? t.office.followPickHint : t.office.modeFollow}
        onClick={() => follow(followedId ? null : selectedId)}
        className={cn(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,scale] duration-200 ease-out-quart active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          followedId !== null
            ? 'bg-primary text-primary-foreground'
            : followTarget === null
              ? 'cursor-not-allowed text-muted-foreground/60'
              : 'text-foreground hover:bg-surface-muted',
        )}
      >
        <UserCheck className="size-3.5" aria-hidden="true" />
        <span className={labelClass(followedId !== null)}>{t.office.modeFollow}</span>
      </button>

      <span aria-hidden="true" className="mx-0.5 h-5 w-px bg-border" />

      <button
        type="button"
        data-day-night
        aria-pressed={dayNight}
        aria-label={t.office.dayNight.ariaLabel}
        title={t.office.dayNight.ariaLabel}
        onClick={() => setDayNight(!dayNight)}
        className={cn(
          'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium transition-[color,background-color,scale] duration-200 ease-out-quart active:scale-95 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          dayNight ? 'bg-primary-soft text-primary' : 'text-foreground hover:bg-surface-muted',
        )}
      >
        <SunMoon className="size-3.5" aria-hidden="true" />
        <span className="sr-only @2xl:not-sr-only">{t.office.dayNight.label}</span>
      </button>

      <Legend />
    </div>
  )
}
