/**
 * Relations with several edges to the same target (stays, rank history):
 * one entry per edge, keyed by the edge's `id`, each with its own note
 * `(Person)-[:<noteEdge>]->(Description {<keyProp>: r.id})`.
 * Server side: functions/_lib/edge-note.ts.
 */

import { authFetch } from '@/composables/useAuth.ts'
import type { Send } from '@/composables/useWorkingCopy.ts'
import type { Section } from '@/components/SectionsEditor.vue'
import type { RelationEntry } from './RelationStrategy.ts'
import { rowToSection, type SectionRow } from './strategies.ts'

export interface EdgeEntryRow {
  edgeId:     string | null
  state:      string | null
  targetSlug: string
  targetName: string
  startDate:  string | null
  endDate:    string | null
  sourceRefs: string[]
  sections:   SectionRow[]
}

export function edgeRowToEntry(r: EdgeEntryRow): RelationEntry {
  return {
    edgeId:         r.edgeId,
    state:          r.state,
    targetSlug:     r.targetSlug,
    targetName:     r.targetName,
    startDate:      r.startDate,
    endDate:        r.endDate,
    sourceRefs:     r.sourceRefs ?? [],
    sections:       (r.sections ?? []).map(rowToSection),
    hasDescription: (r.sections ?? []).length > 0,
  }
}

/** PATCH the entries, then copy the returned ids onto them (new rows get theirs here). */
export async function saveEdgeEntries(url: string, key: string, entries: RelationEntry[], items: Record<string, unknown>[], extra: Record<string, unknown> = {}, send: Send = authFetch): Promise<void> {
  const res = await send(url, {
    method:  'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ ...extra, [key]: items }),
  })
  const body = await res.json().catch(() => ({})) as { error?: string; ids?: string[] }
  if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`)
  entries.forEach((e, i) => { e.edgeId = body.ids?.[i] ?? e.edgeId })
}

export async function saveEdgeNote(url: string, sections: Section[], send: Send = authFetch): Promise<void> {
  const payload = {
    sections: [...sections].sort((a, b) => a.order - b.order).map(s => ({
      order:         s.order,
      content:       s.content,
      citations:     s.citations.map(c => ({ inline: c.inline, sourceId: c.source.id })),
      sourcedFromId: s.sourcedFrom?.id ?? null,
    })),
  }
  const res = await send(url, {
    method:  'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify(payload),
  })
  if (!res.ok) {
    const body = await res.json().catch(() => ({})) as { error?: string }
    throw new Error(body.error ?? `HTTP ${res.status} on note`)
  }
}
