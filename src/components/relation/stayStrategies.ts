/**
 * Strategies for stays — `(:Person)-[:STATIONED_AT]->(:Location | :Station)`
 * (docs/PERSON-STATIONED-AT.md). One entry per edge: a person can have
 * several stays at the same place, so entries carry `edgeId` and notes
 * are keyed by it (`/api/admin/stay-note/:stayId`). Shared edge-entry
 * plumbing lives in ./edgeEntries.ts.
 *
 * Location and Station share some slugs, so on the Person side a place's
 * `targetSlug` is `<kind>:<slug>`.
 */

import { readQuery } from '@/composables/useNeo4j.ts'
import { usePlaceRoute } from '@/composables/usePlaceRoute.ts'
import type { RelationEntry, RelationStrategy } from './RelationStrategy.ts'
import { pickerTargets } from './editorTargets.ts'
import { edgeRowToEntry, saveEdgeEntries, saveEdgeNote, type EdgeEntryRow } from './edgeEntries.ts'

export type PlaceKind = 'location' | 'station'

interface StayRow extends EdgeEntryRow { role: string | null }

const rowToEntry = (r: StayRow): RelationEntry => ({ ...edgeRowToEntry(r), role: r.role ?? null })

function stayFields(e: RelationEntry) {
  return {
    id:        e.edgeId ?? null,
    role:      e.role ?? null,
    startDate: e.startDate,
    endDate:   e.endDate,
    sourceRefs: e.sourceRefs ?? [],
  }
}

const saveStayNote = (stayId: string, sections: Parameters<typeof saveEdgeNote>[1], send?: Parameters<typeof saveEdgeNote>[2]) =>
  saveEdgeNote(`/api/admin/stay-note/${encodeURIComponent(stayId)}`, sections, send)

export function splitPlace(targetSlug: string): { kind: PlaceKind; slug: string } {
  const i = targetSlug.indexOf(':')
  return { kind: targetSlug.slice(0, i) as PlaceKind, slug: targetSlug.slice(i + 1) }
}

/** Person → places. Picker lists Locations and Stations, Stations marked. */
export const PersonStaysStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.places'),
  async fetchEntries(personSlug) {
    const rows = await readQuery<StayRow>('relation.personStays', { slug: personSlug })
    return rows.map(rowToEntry)
  },
  saveEntries(personSlug, entries, send) {
    return saveEdgeEntries(
      `/api/admin/person/${encodeURIComponent(personSlug)}/stays`, 'stays',
      entries,
      entries.map(e => ({ place: e.targetSlug, ...stayFields(e) })),
      {}, send,
    )
  },
  saveNote: (_personSlug, stayId, sections, send) => saveStayNote(stayId, sections, send),
  targetRoute(entry) {
    const { kind, slug } = splitPlace(entry.targetSlug)
    return kind === 'station' ? `/station/${slug}` : usePlaceRoute()(slug)
  },
}

/** Place → people, for the Location or Station page. */
export function placeStaysStrategy(kind: PlaceKind): RelationStrategy {
  return {
    fetchTargets: pickerTargets('picker.persons'),
    async fetchEntries(placeSlug) {
      const rows = await readQuery<StayRow>(`relation.${kind}Stays`, { slug: placeSlug })
      return rows.map(rowToEntry)
    },
    saveEntries(placeSlug, entries, send) {
      return saveEdgeEntries(
        `/api/admin/${kind}/${encodeURIComponent(placeSlug)}/stays`, 'stays',
        entries,
        entries.map(e => ({ personSlug: e.targetSlug, ...stayFields(e) })),
        {}, send,
      )
    },
    saveNote: (_placeSlug, stayId, sections, send) => saveStayNote(stayId, sections, send),
    targetRoute(entry) { return `/person/${entry.targetSlug}` },
  }
}

export const LocationStaysStrategy = placeStaysStrategy('location')
export const StationStaysStrategy  = placeStaysStrategy('station')

/** Row-header hint in the editor for migrated stays nobody has reviewed yet. */
export function staySummaryExtra(e: RelationEntry): string {
  return e.state === 'candidate' ? 'ikke gjennomgått' : ''
}
