import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { selectReduceUiMotion, useOfficePrefs } from '@/office/prefs'

/**
 * The part of the path that names a page. `/admin/people` and `/admin/rules` are one page
 * (tabs inside it), and a search-param change is not a navigation, so neither replays the
 * entrance.
 */
export function pageSegment(pathname: string): string {
  return pathname.split('/')[1] ?? ''
}

/** P12-T04: a short rise-and-fade when the page changes. Same timing as `--dur-slow` / `--ease-out-expo`. */
export const PAGE_ENTER = {
  durationMs: 320,
  easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
  risePx: 8,
} as const

/**
 * Plays the entrance with the Web Animations API instead of re-keying the page: nothing
 * remounts, focus and scroll stay where the router put them, and the animation leaves no
 * transform behind once it ends (so fixed or sticky children are unaffected afterwards).
 */
export function PageTransition({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const segment = pageSegment(useLocation().pathname)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || typeof el.animate !== 'function') return
    if (selectReduceUiMotion(useOfficePrefs.getState())) return
    const animation = el.animate(
      [
        { opacity: 0, transform: `translate3d(0, ${PAGE_ENTER.risePx}px, 0)` },
        { opacity: 1, transform: 'none' },
      ],
      { duration: PAGE_ENTER.durationMs, easing: PAGE_ENTER.easing },
    )
    return () => animation.cancel()
  }, [segment])

  return (
    <div ref={ref} data-page-transition={segment || 'home'}>
      {children}
    </div>
  )
}
