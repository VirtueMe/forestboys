import { describe, expect, it, vi } from 'vitest'
import { followInternalLink } from './useInternalLinks'

/** A click on an element inside a link with this href, or outside any internal link. */
function click(href: string | null, over: Partial<MouseEvent> = {}) {
  const link = href === null ? null : { getAttribute: () => href }
  const preventDefault = vi.fn()
  const event = {
    button: 0, defaultPrevented: false, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false,
    preventDefault,
    target: { closest: () => link },
    ...over,
  } as unknown as MouseEvent
  return { event, preventDefault }
}

describe('followInternalLink', () => {
  it('routes a plain click on an internal link', () => {
    const push = vi.fn()
    const { event, preventDefault } = click('/events/am-185-6')
    followInternalLink(event, push)
    expect(push).toHaveBeenCalledWith('/events/am-185-6')
    expect(preventDefault).toHaveBeenCalled()
  })

  it('leaves other clicks to the browser', () => {
    const push = vi.fn()
    for (const { event, preventDefault } of [
      click(null),
      click('/x', { button: 1 }),
      click('/x', { metaKey: true }),
      click('/x', { ctrlKey: true }),
      click('/x', { shiftKey: true }),
      click('/x', { altKey: true }),
      click('/x', { defaultPrevented: true }),
    ]) {
      followInternalLink(event, push)
      expect(preventDefault).not.toHaveBeenCalled()
    }
    expect(push).not.toHaveBeenCalled()
  })
})
