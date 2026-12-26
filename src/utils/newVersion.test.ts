import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHECK_AT_MOST, CHECK_EVERY, watchForNewVersion } from './newVersion.ts'

function setup(controller: object | null, active: object | null = controller) {
  const listeners: Record<string, () => void> = {}
  const update = vi.fn(() => Promise.resolve())
  const found = vi.fn()
  const tab = { visibilityState: 'visible', addEventListener: (t: string, l: () => void) => { listeners[t] = l } }
  watchForNewVersion({
    controller,
    addEventListener: (t: string, l: () => void) => { listeners[t] = l },
    getRegistration: () => Promise.resolve({ active, update }),
  }, tab, found)
  return { found, update, tab, fire: (t: string) => listeners[t]() }
}

describe('watchForNewVersion', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('says so when another worker takes over the page', () => {
    const { found, fire } = setup({})
    fire('controllerchange')
    expect(found).toHaveBeenCalledOnce()
  })

  it('says nothing when the first worker takes a page that had none, and does at the next', () => {
    const { found, fire } = setup(null)
    fire('controllerchange')
    expect(found).not.toHaveBeenCalled()
    fire('controllerchange')
    expect(found).toHaveBeenCalledOnce()
  })

  it('says so at the next worker on a shift-reloaded page, which has one though none controls it', async () => {
    const { found, fire } = setup(null, {})
    await vi.advanceTimersByTimeAsync(0)
    fire('controllerchange')
    expect(found).toHaveBeenCalledOnce()
  })

  it('asks every hour, and on coming back to the tab but not at once again', async () => {
    const { update, tab, fire } = setup({})
    fire('visibilitychange')
    await vi.advanceTimersByTimeAsync(0)
    expect(update).not.toHaveBeenCalled()

    vi.setSystemTime(Date.now() + CHECK_AT_MOST)
    tab.visibilityState = 'hidden'
    fire('visibilitychange')
    tab.visibilityState = 'visible'
    fire('visibilitychange')
    fire('visibilitychange')
    await vi.advanceTimersByTimeAsync(0)
    expect(update).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(CHECK_EVERY)
    expect(update).toHaveBeenCalledTimes(2)
  })
})
