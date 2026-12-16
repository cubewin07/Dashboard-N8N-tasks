import { render } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useOfficePrefs } from '@/office/prefs'
import { PAGE_ENTER, PageTransition, pageSegment } from '../PageTransition'

describe('P12-T04 PageTransition', () => {
  afterEach(() => {
    useOfficePrefs.setState({ reducedMotionChoice: null, systemReducedMotion: false })
    vi.restoreAllMocks()
  })

  it('treats nested paths and search params as the same page', () => {
    expect(pageSegment('/')).toBe('')
    expect(pageSegment('/admin/people')).toBe('admin')
    expect(pageSegment('/admin/rules')).toBe('admin')
    expect(pageSegment('/queue')).toBe('queue')
  })

  it('plays the entrance once when the page mounts', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }))
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    render(
      <MemoryRouter initialEntries={['/queue']}>
        <PageTransition>
          <p>hi</p>
        </PageTransition>
      </MemoryRouter>,
    )
    expect(animate).toHaveBeenCalledTimes(1)
    const [, timing] = animate.mock.calls[0] as unknown as [Keyframe[], KeyframeAnimationOptions]
    expect(timing.duration).toBe(PAGE_ENTER.durationMs)
  })

  it('stays still when motion is reduced', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }))
    HTMLElement.prototype.animate = animate as unknown as HTMLElement['animate']
    useOfficePrefs.setState({ reducedMotionChoice: true })
    render(
      <MemoryRouter initialEntries={['/org']}>
        <PageTransition>
          <p>hi</p>
        </PageTransition>
      </MemoryRouter>,
    )
    expect(animate).not.toHaveBeenCalled()
  })
})
