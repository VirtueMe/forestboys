import { entityPath } from '../../functions/_lib/bundle-package.ts'

/** A photograph keeps its place on the page that shows it; every other Source has a page of its own (#179). */
export const hasSourcePage = (type: string | null): boolean => type !== 'photograph'

export const sourcePagePath = (id: string): string => entityPath('Source', encodeURIComponent(id))!

/** Where the page that cites a Source is, or null when its kind has no page. `entityPath` sends a Unit to /outlines, the app to /district. */
export function referrerPath(r: { kind: string; key: string }): string | null {
  const key = encodeURIComponent(r.key)
  return r.kind === 'Unit' ? `/district/${key}` : entityPath(r.kind, key)
}
