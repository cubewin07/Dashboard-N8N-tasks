import { useEffect, type RefObject } from 'react'
import type { TaskId } from '@/domain/primitives'
import { stageMoves, workflow, type StageMove, type WorkStage } from '@/domain/workflow'
import { toneClasses, workStageTone } from '@/lib/status'
import { selectReduceUiMotion, useOfficePrefs } from '@/office/prefs'
import { useOffice } from '@/office/store'

/** More at once than this is a jump in time or a new snapshot, not work moving along. */
const MAX_AT_ONCE = 4
const TRAVEL_MS = 900
const GAP_MS = 120

const dotOf = (root: HTMLElement, stage: WorkStage) =>
  root.querySelector<HTMLElement>(`[data-work-stage="${stage}"] [data-stage-dot]`)

/** One dot runs from the stage a task left to the one it reached. */
function run(root: HTMLElement, move: StageMove, delay: number): Animation | null {
  const from = dotOf(root, move.from)
  const to = dotOf(root, move.to)
  if (!from || !to || typeof root.animate !== 'function') return null
  const box = root.getBoundingClientRect()
  const a = from.getBoundingClientRect()
  const b = to.getBoundingClientRect()
  const dot = document.createElement('span')
  dot.setAttribute('aria-hidden', 'true')
  dot.dataset.workMove = `${move.from}-${move.to}`
  dot.className = `pointer-events-none absolute left-0 top-0 z-10 size-2 rounded-full opacity-0 ${toneClasses[workStageTone[move.to]].dot}`
  root.append(dot)
  const x = a.left - box.left
  const y = a.top - box.top
  const dx = b.left - a.left
  const dy = b.top - a.top
  // A shallow hop, so it reads as something handed on and stays off the words.
  const lift = Math.min(a.top - box.top - 2, 12)
  const at = (kx: number, ky: number, up: number, scale: number) =>
    `translate(${x + dx * kx}px, ${y + dy * ky - up}px) scale(${scale})`
  const travel = dot.animate(
    [
      { transform: at(0, 0, 0, 1), opacity: 1 },
      { transform: at(0.15, 0.15, lift, 1.4), opacity: 1, offset: 0.2 },
      { transform: at(0.85, 0.85, lift, 1.4), opacity: 1, offset: 0.8 },
      { transform: at(1, 1, 0, 1), opacity: 1 },
    ],
    { duration: TRAVEL_MS, delay, easing: 'cubic-bezier(0.45, 0, 0.2, 1)' },
  )
  const done = () => dot.remove()
  travel.onfinish = done
  travel.oncancel = done
  return travel
}

/**
 * P13-T10: shows work moving along the strip. Decoration only (the counts carry the
 * facts), so it is drawn outside React and not at all under reduced motion.
 */
export function useStageMoves(rootRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const seen = new Map<TaskId, WorkStage>()
    const running = new Set<Animation>()
    let last: ReturnType<typeof workflow> | null = null
    const look = () => {
      const state = useOffice.getState().state
      if (!state) return
      const flow = workflow(state)
      if (flow === last) return
      last = flow
      const moves = stageMoves(seen, flow)
      const root = rootRef.current
      if (!root || moves.length === 0 || moves.length > MAX_AT_ONCE || document.hidden) return
      if (selectReduceUiMotion(useOfficePrefs.getState())) return
      if (running.size >= MAX_AT_ONCE) return
      moves.forEach((move, i) => {
        const travel = run(root, move, i * GAP_MS)
        if (!travel) return
        running.add(travel)
        void travel.finished.catch(() => undefined).then(() => running.delete(travel))
      })
    }
    look()
    const stop = useOffice.subscribe(look)
    return () => {
      stop()
      for (const travel of running) travel.cancel()
    }
  }, [rootRef])
}
