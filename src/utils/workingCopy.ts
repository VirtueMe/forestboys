/**
 * A working copy: the edits to one entity that are saved and not yet published (#521). One per entity, shared by its
 * editors, kept in R2 under `working/<kind>/<id>.json`. The format is here, the store in functions/_lib/working-copies.ts.
 *
 * The content is bundle ops (docs/BUNDLE-FORMAT.md), so publishing is accepting them. The graph version each was made
 * from is in the op itself (`set-props` `from`, `set-description` `expectedSha`): there is no second version number.
 *
 * Pages are named by their permanent `id`, never by slug (#545), so a rename does not move the copy or strand what it
 * refers to: the copy's own key, the ends of an edge (`Person:<id>`) and the links in a description (`/person/<id>`).
 * The translation both ways is in workingRefs.ts. Only the entity's own new slug (`set-props slug`) is a slug.
 */

import type { BundleOp } from '../../functions/_lib/bundle-validate.ts'

export const WORKING_PREFIX = 'working/'

/**
 * The kinds that have working copies, spelled as the admin endpoints spell them (`/api/admin/person/…`). The key is built
 * from it, so one spelling: `Person` would be a second copy of the same entity. A kind is added when its editors save here.
 */
export type WorkingKind = 'person' | 'unit' | 'location' | 'station' | 'event' | 'transport' | 'equipment' | 'organization' | 'outline'
const WORKING_KINDS: readonly string[] = ['person', 'unit', 'location', 'station', 'event', 'transport', 'equipment', 'organization', 'outline'] satisfies WorkingKind[]
export const isWorkingKind = (kind: string): kind is WorkingKind => WORKING_KINDS.includes(kind)

export const workingKey = (kind: WorkingKind, id: string) => `${WORKING_PREFIX}${kind}/${encodeURIComponent(id)}.json`

export interface Editor { id: string; name: string; at: string }

export interface WorkingCopy {
  schemaVersion: 1
  kind:      WorkingKind
  /** The page's permanent id. */
  id:        string
  /** The display name as it would be after publishing: what an editor's list shows. */
  name:      string
  ops:       BundleOp[]
  /** Everyone whose saves are in it, once each, the latest save last: publishing publishes all of them. */
  editors:   Editor[]
  /** Who set each change, by `changeKey`. The server's own: not part of the ops, so publishing never sees it. */
  stamps?:   Record<string, Editor>
  /** Set while a publish runs, so that nothing is saved on a copy that is about to go. */
  publishing?: string
}

export type WorkingCopySummary = { kind: WorkingKind; id: string; name: string; editor: string; at: string }

/** The editors after `who` saved. */
export const withEditor = (editors: readonly Editor[], who: Editor): Editor[] => [...editors.filter(e => e.id !== who.id), who]

/** A copy with nothing left in it is kept, as R2 cannot delete on a condition. It counts as none. */
export const hasChanges = (c: Pick<WorkingCopy, 'ops'> | null | undefined): boolean => !!c?.ops.length

/** R2 holds about 2 KB of metadata, so a long name is cut: it is only shown in a list. */
export function toMetadata(c: WorkingCopy): Record<string, string> {
  const last = c.editors.at(-1)
  return { kind: c.kind, id: c.id, name: c.name.slice(0, 200), editor: last?.name.slice(0, 100) ?? '', at: last?.at ?? '', changes: String(c.ops.length) }
}

export function fromMetadata(m: Record<string, string> | undefined): WorkingCopySummary | null {
  if (!m?.kind || !m.id || m.changes === '0') return null
  return { kind: m.kind as WorkingKind, id: m.id, name: m.name || m.id, editor: m.editor ?? '', at: m.at ?? '' }
}
