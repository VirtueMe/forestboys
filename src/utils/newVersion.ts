/**
 * Tell an open tab that a newer build has been deployed (#595). The service worker updates itself (`autoUpdate`,
 * vite.config.ts) and takes over the page, which goes on running the code it loaded: the change of controller is the
 * sign. It never reloads by itself, so nothing typed is lost.
 */

/** How often an open tab asks, and at most how often coming back to it does. */
export const CHECK_EVERY = 60 * 60 * 1000
export const CHECK_AT_MOST = 5 * 60 * 1000

interface Workers {
  controller: unknown
  addEventListener(type: 'controllerchange', listener: () => void): void
  getRegistration(): Promise<{ active?: unknown; update(): Promise<unknown> } | undefined>
}

interface Tab {
  visibilityState: string
  addEventListener(type: 'visibilitychange', listener: () => void): void
}

export function watchForNewVersion(workers: Workers, tab: Tab, found: () => void, now: () => number = Date.now): void {
  // The first worker to take a page that had none is the one it was loaded with, not a newer one.
  let had = !!workers.controller
  workers.addEventListener('controllerchange', () => {
    if (had) found()
    had = true
  })

  // A shift-reloaded page has no controller though a worker is already there: the next one is newer.
  void workers.getRegistration().then(r => { if (r?.active) had = true }).catch(() => {})

  // A browser looks for a new worker on a page load, which a single-page app left open does not make.
  let asked = now()
  const ask = () => {
    asked = now()
    // Offline, or no registration yet: the next look will do.
    void workers.getRegistration().then(r => r?.update()).catch(() => {})
  }
  setInterval(ask, CHECK_EVERY)
  tab.addEventListener('visibilitychange', () => {
    if (tab.visibilityState === 'visible' && now() - asked >= CHECK_AT_MOST) ask()
  })
}
