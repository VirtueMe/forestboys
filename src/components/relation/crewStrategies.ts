/**
 * Crew of a Transport — `(:Person)-[:CREW_OF]->(:Transport)`, one entry per
 * edge (`edgeId`): a person can serve twice or change role. No notes.
 * Server side: functions/api/admin/transport/[slug]/crew.ts.
 */

import { readQuery } from '@/composables/useNeo4j.ts'
import type { RelationEntry, RelationStrategy } from './RelationStrategy.ts'
import { pickerTargets } from './editorTargets.ts'
import { saveEdgeEntries } from './edgeEntries.ts'

interface CrewRow {
  edgeId:     string
  targetSlug: string
  targetName: string
  role:       string | null
  startDate:  string | null
  endDate:    string | null
}

export const TransportCrewStrategy: RelationStrategy = {
  fetchTargets: pickerTargets('picker.persons'),
  async fetchEntries(transportSlug) {
    const rows = await readQuery<CrewRow>('relation.transportCrew', { slug: transportSlug })
    return rows.map((r): RelationEntry => ({ ...r, sections: [], hasDescription: false }))
  },
  saveEntries(transportSlug, entries, send) {
    return saveEdgeEntries(
      `/api/admin/transport/${encodeURIComponent(transportSlug)}/crew`, 'crew',
      entries,
      entries.map(e => ({
        id:         e.edgeId ?? null,
        personSlug: e.targetSlug,
        role:       e.role ?? null,
        startDate:  e.startDate,
        endDate:    e.endDate,
      })),
      {}, send,
    )
  },
  saveNote: () => Promise.reject(new Error('Mannskap har ingen notater')),
  targetRoute(entry) { return `/person/${entry.targetSlug}` },
}
