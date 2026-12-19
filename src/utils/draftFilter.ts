/** The status filter of the lists an editor sees (#373): everything, only the drafts, or only what is published. */
import type { EntityState } from '../types/idb.ts'

export type DraftFilter = 'all' | 'draft' | 'published'

export const DRAFT_FILTER_OPTIONS: readonly { value: DraftFilter; label: string }[] = [
  { value: 'all',       label: 'Alle' },
  { value: 'draft',     label: 'Utkast' },
  { value: 'published', label: 'Publiserte' },
]

/** A row with no `state` counts as published, the same rule the server reads. */
export function applyDraftFilter<T extends { state?: EntityState }>(rows: T[], filter: DraftFilter): T[] {
  if (filter === 'all') return rows
  return rows.filter(r => (r.state ?? 'published') === filter)
}
