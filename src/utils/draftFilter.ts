/** The status filter of the lists an editor sees (#373): everything, the drafts, what is published, or what has edits waiting. */
import type { EntityState } from '../types/idb.ts'

export type DraftFilter = 'all' | 'draft' | 'published' | 'changed'

export const DRAFT_FILTER_OPTIONS: readonly { value: DraftFilter; label: string }[] = [
  { value: 'all',       label: 'Alle' },
  { value: 'draft',     label: 'Utkast' },
  { value: 'published', label: 'Publiserte' },
  { value: 'changed',   label: 'Endret' },
]

/** A row with no `state` counts as published, the same rule the server reads. */
export function applyDraftFilter<T extends { state?: EntityState; changed?: boolean }>(rows: T[], filter: DraftFilter): T[] {
  if (filter === 'all') return rows
  if (filter === 'changed') return rows.filter(r => r.changed)
  return rows.filter(r => (r.state ?? 'published') === filter)
}
