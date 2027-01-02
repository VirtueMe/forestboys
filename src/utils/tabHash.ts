// The tab of an entity page, as the URL hash names it (#640). The hash has other owners too: an event name on /events,
// `#new`, and `#proposal=<bundleId>`.

export type HashTab = 'edit' | 'history'

/** The tab `#edit` or `#history` asks for, else null. */
export function tabFromHash(hash: string): HashTab | null {
  const name = hash.slice(1)
  return name === 'edit' || name === 'history' ? name : null
}

/** The hash after a click on `tab`, or null when the hash names something else and must stay. */
export function hashForTab(tab: string, hash: string): string | null {
  const proposal = hash.startsWith('#proposal=')
  if (hash && !proposal && !tabFromHash(hash)) return null
  if (tab === 'edit' || tab === 'history') return `#${tab}`
  return tab === 'proposals' && proposal ? hash : ''
}
