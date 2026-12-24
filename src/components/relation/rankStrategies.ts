/**
 * Rank history — `(:Person)-[:HELD_RANK {id, from, to, acting}]->(:Rank)`
 * (docs/PERSON-RANKS.md R2–R3). One entry per edge, keyed by id, with a
 * note per entry (`/api/admin/rank-note/:entryId`) saying why the rank was
 * awarded or the acting circumstances.
 *
 * The known rank (`RANK`) is not a relation list — see PersonRanksEditor.
 */

import { readQuery } from '@/composables/useNeo4j.ts'
import type { RelationEntry, RelationStrategy } from './RelationStrategy.ts'
import { pickerTargets } from './editorTargets.ts'
import { edgeRowToEntry, saveEdgeEntries, saveEdgeNote, type EdgeEntryRow } from './edgeEntries.ts'
import { comparePartial } from '@/utils/period.ts'

interface RankRow extends EdgeEntryRow { acting: boolean | null; tier: number | null }

export const RankHistoryStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.ranks'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<RankRow>('relation.personRanks', { slug: personSlug })
    return rows.map(r => ({ ...edgeRowToEntry(r), acting: r.acting === true }))
  },
  saveEntries(personSlug, entries, send) {
    return saveEdgeEntries(
      `/api/admin/person/${encodeURIComponent(personSlug)}/ranks`, 'ranks',
      entries,
      entries.map(e => ({
        id: e.edgeId ?? null, rankSlug: e.targetSlug,
        from: e.startDate, to: e.endDate, acting: e.acting === true,
        sourceRefs: e.sourceRefs ?? [],
      })),
      {}, send,
    )
  },
  saveNote: (_personSlug, entryId, sections, send) =>
    saveEdgeNote(`/api/admin/rank-note/${encodeURIComponent(entryId)}`, sections, send),
  targetRoute() { return '/admin/ranks' },
}

/**
 * The open entry of one kind with the latest `from` — "where the history
 * ends" for real ranks, or the acting rank currently held.
 */
export function latestOpen(entries: RelationEntry[], acting: boolean): RelationEntry | null {
  const open = entries.filter(e => !!e.acting === acting && !e.endDate && e.targetSlug)
  if (!open.length) return null
  return open.reduce((a, b) => (b.startDate && (!a.startDate || comparePartial(b.startDate, a.startDate) > 0) ? b : a))
}

export const actingLabel = (e: RelationEntry) => (e.acting ? 'fungerende' : '')
