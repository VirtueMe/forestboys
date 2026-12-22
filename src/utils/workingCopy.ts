/**
 * A working copy: the edits to one entity that are saved and not yet published (#521). One per entity, shared by its
 * editors, kept in R2 under `working/<kind>/<slug>.json`. The format is here, the store in functions/_lib/working-copies.ts.
 *
 * The content is bundle ops (docs/BUNDLE-FORMAT.md), so publishing is accepting them. The graph version each was made
 * from is in the op itself (`set-props` `from`, `set-description` `expectedSha`): there is no second version number.
 */

import type { BundleOp } from '../../functions/_lib/bundle-validate.ts'

export const WORKING_PREFIX = 'working/'

/**
 * The kinds that have working copies, spelled as the admin endpoints spell them (`/api/admin/person/…`). The key is built
 * from it, so one spelling: `Person` would be a second copy of the same entity. A kind is added when its editors save here.
 */
export type WorkingKind = 'person'

/** Encoded, since a slug may hold a slash or a space. */
export const workingKey = (kind: WorkingKind, slug: string) => `${WORKING_PREFIX}${kind}/${encodeURIComponent(slug)}.json`

export interface Editor { id: string; name: string; at: string }

export interface WorkingCopy {
  schemaVersion: 1
  kind:      WorkingKind
  slug:      string
  /** The display name as it would be after publishing: what an editor's list shows. */
  name:      string
  ops:       BundleOp[]
  /** Everyone whose saves are in it, once each, the latest save last: publishing publishes all of them. */
  editors:   Editor[]
}

export type WorkingCopySummary = { kind: WorkingKind; slug: string; name: string; editor: string; at: string }

/** The editors after `who` saved. */
export const withEditor = (editors: readonly Editor[], who: Editor): Editor[] => [...editors.filter(e => e.id !== who.id), who]

/** R2 holds about 2 KB of metadata, so a long name is cut: it is only shown in a list. */
export function toMetadata(c: WorkingCopy): Record<string, string> {
  const last = c.editors.at(-1)
  return { kind: c.kind, slug: c.slug, name: c.name.slice(0, 200), editor: last?.name.slice(0, 100) ?? '', at: last?.at ?? '' }
}

export function fromMetadata(m: Record<string, string> | undefined): WorkingCopySummary | null {
  if (!m?.kind || !m.slug) return null
  return { kind: m.kind as WorkingKind, slug: m.slug, name: m.name || m.slug, editor: m.editor ?? '', at: m.at ?? '' }
}
