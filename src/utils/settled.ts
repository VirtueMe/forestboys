/**
 * The queries of a detail page (#514): one decides whether the page exists, the others may fail on their own.
 *
 *   const [rowsS, heroS, galleryS] = await Promise.allSettled([readQuery(…bySlug), readQuery(…hero), readQuery(…gallery)])
 *   const rows = core(rowsS)                  // rejected: thrown on, the page says «kunne ikke laste», not «ikke funnet»
 *   const part = partsOf(failed)              // `failed` is the list the page names in its notice
 *   hero.value = part('bilde', heroS, [])[0]  // rejected: `[]` here, and «bilde» is added to `failed`
 *
 * «Ikke funnet» is an answered query with no row. A query that did not answer says nothing about whether the page exists.
 */

/**
 * The names of the parts the pages share, once: the loaders note them in `failed`, and `PartEmpty` looks for them. A name written
 * out in both places would fail quietly on a typo, with a section that says «ingen» for a part that did not load. The names that
 * belong to one kind of page (a relation list) are written where that page loads them.
 */
export const PART = {
  links:       'lenker',
  gallery:     'galleri',
  description: 'beskrivelse',
  archive:     'beskrivelse (arkiv)',
  events:      'hendelser',
  people:      'personer',
  place:       'sted',
  base:        'base',
} as const
export type PartName = typeof PART[keyof typeof PART]

/** The answer of the query that decides whether the page exists. A rejection is the page's, so it is thrown on. */
export function core<T>(r: PromiseSettledResult<T>): T {
  if (r.status === 'rejected') throw r.reason
  return r.value
}

/**
 * A query the page can live without. Its value, or `fallback` when it failed, with `label` noted once in `failed`;
 * the error itself goes to the console, where an editor can read it.
 */
export function partsOf(failed: string[]) {
  return <T>(label: string, r: PromiseSettledResult<T>, fallback: T): T => {
    if (r.status === 'fulfilled') return r.value
    console.error(`[load] ${label}:`, r.reason)
    if (!failed.includes(label)) failed.push(label)
    return fallback
  }
}

/** `partsOf` for a query not yet settled: awaits it, and answers `fallback` when it fails. */
export function softPartsOf(failed: string[]) {
  const part = partsOf(failed)
  return async <T>(label: string, query: Promise<T>, fallback: T): Promise<T> =>
    part(label, (await Promise.allSettled([query]))[0], fallback)
}

/** The text of an error, for a message: an `Error`'s own, or whatever else was thrown. */
export function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e)
}
