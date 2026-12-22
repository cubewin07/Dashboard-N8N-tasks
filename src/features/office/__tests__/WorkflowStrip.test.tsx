import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeSampleTask, makeState } from '@/domain/__fixtures__/builders'
import type { TaskId } from '@/domain/primitives'
import type { OfficeState } from '@/domain/work'
import { I18nProvider } from '@/i18n'
import { useConfigStore } from '@/office/configStore'
import { useOfficePrefs } from '@/office/prefs'
import { useOffice } from '@/office/store'
import { usePeopleUi } from '@/office/uiStore'
import { WorkflowStrip } from '../WorkflowStrip'

function withTasks(count: number): OfficeState {
  const state = makeState()
  const tasks = Array.from({ length: count }, (_, i) =>
    makeSampleTask({ id: `task_${i}` as TaskId, title: `Việc ${i}`, status: 'in_progress' }),
  )
  return { ...state, tasks: Object.fromEntries(tasks.map((x) => [x.id, x])) }
}

const renderStrip = (overScene = false) =>
  render(
    <MemoryRouter>
      <I18nProvider>
        <WorkflowStrip overScene={overScene} />
      </I18nProvider>
    </MemoryRouter>,
  )
const stage = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`[data-work-stage="${key}"]`)!

describe('WorkflowStrip (P13-T04)', () => {
  beforeEach(() => {
    const state = withTasks(10)
    useConfigStore.setState({ config: state.config, status: 'ready', error: null })
    useOffice.setState({ state })
    usePeopleUi.setState({ selectedId: null, followedId: null, hoveredId: null })
  })
  afterEach(() => {
    cleanup()
    useOffice.setState({ state: null })
  })

  it('counts each stage and follows the feed', () => {
    const { container } = renderStrip()
    expect(stage(container, 'working').textContent).toBe('Đang làm10')
    expect(stage(container, 'boss').textContent).toBe('Chờ Sếp duyệt0')
    act(() => useOffice.setState({ state: withTasks(3) }))
    expect(stage(container, 'working').textContent).toBe('Đang làm3')
  })

  describe('work moving along (P13-T10)', () => {
    const moved = (n: number): OfficeState => {
      const state = withTasks(10)
      for (let i = 0; i < n; i += 1) {
        const id = `task_${i}` as TaskId
        state.tasks[id] = { ...state.tasks[id]!, status: 'blocked' }
      }
      return state
    }
    const dots = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('[data-work-move]')].map((d) => d.dataset.workMove)

    beforeEach(() => {
      useOfficePrefs.setState({ reducedMotionChoice: false })
      Element.prototype.animate = vi.fn(
        () => ({ finished: new Promise(() => undefined), cancel: vi.fn() }) as unknown as Animation,
      )
    })
    afterEach(() => {
      useOfficePrefs.setState({ reducedMotionChoice: null })
      delete (Element.prototype as Partial<Element>).animate
    })

    it('sends one dot per task from the stage it left to the one it reached', () => {
      const { container } = renderStrip()
      expect(dots(container)).toEqual([])
      act(() => useOffice.setState({ state: moved(2) }))
      expect(dots(container)).toEqual(['working-stuck', 'working-stuck'])
    })

    it('draws nothing for a jump in time or under reduced motion', () => {
      const { container } = renderStrip()
      act(() => useOffice.setState({ state: moved(9) }))
      expect(dots(container)).toEqual([])
      useOfficePrefs.setState({ reducedMotionChoice: true })
      act(() => useOffice.setState({ state: moved(8) }))
      expect(dots(container)).toEqual([])
    })
  })

  it('opens a stage, caps the list and says how many more', () => {
    const { container } = renderStrip()
    fireEvent.click(stage(container, 'working'))
    expect(stage(container, 'working').getAttribute('aria-expanded')).toBe('true')
    expect(container.querySelectorAll('[data-work-item]')).toHaveLength(8)
    expect(screen.getByText('và 2 việc khác')).toBeTruthy()
    fireEvent.click(stage(container, 'stuck'))
    expect(screen.getByText('Không có việc nào bị vướng.')).toBeTruthy()
  })

  it('picking a task shows who has it, and follows them only over the scene', () => {
    const flat = renderStrip()
    fireEvent.click(stage(flat.container, 'working'))
    fireEvent.click(flat.container.querySelector('[data-work-item]')!)
    expect(usePeopleUi.getState()).toMatchObject({ selectedId: 'emp_mai', followedId: null })
    cleanup()

    const scene = renderStrip(true)
    fireEvent.click(stage(scene.container, 'working'))
    fireEvent.click(scene.container.querySelector('[data-work-item]')!)
    expect(usePeopleUi.getState().followedId).toBe('emp_mai')
    expect(scene.container.querySelector('[data-work-list]')).toBeNull()
  })

  it('leaves the focus on the stage, so the drawer can hand it back there', () => {
    const { container } = renderStrip(true)
    fireEvent.click(stage(container, 'working'))
    const row = container.querySelector<HTMLElement>('[data-work-item]')!
    row.focus()
    let atSelect: Element | null = null
    const stop = usePeopleUi.subscribe(() => (atSelect ??= document.activeElement))
    fireEvent.click(row)
    stop()
    expect(atSelect).toBe(stage(container, 'working'))
  })

  it('arrow keys in the list do not reach the camera shortcuts', () => {
    const onKey = vi.fn()
    window.addEventListener('keydown', onKey)
    const { container } = renderStrip(true)
    fireEvent.click(stage(container, 'working'))
    fireEvent.keyDown(container.querySelector('[data-work-item]')!, { key: 'ArrowDown' })
    expect(onKey).not.toHaveBeenCalled()
    fireEvent.keyDown(stage(container, 'working'), { key: 'ArrowDown' })
    expect(onKey).toHaveBeenCalledTimes(1)
    window.removeEventListener('keydown', onKey)
  })

  it('Escape closes the list and puts the focus back on its stage', () => {
    const { container } = renderStrip(true)
    fireEvent.click(stage(container, 'working'))
    fireEvent.keyDown(container.querySelector('[data-work-item]')!, { key: 'Escape' })
    expect(container.querySelector('[data-work-list]')).toBeNull()
    expect(document.activeElement).toBe(stage(container, 'working'))
  })
})
