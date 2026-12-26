/**
 * Stays — `(:Person)-[:STATIONED_AT]->(:Location | :Station)`, one edge per
 * period (docs/PERSON-STATIONED-AT.md). The field checks shared by the
 * Person-side and place-side save endpoints, which save to a working copy.
 *
 * Edge properties: `id` (stable across saves — the stay's note hangs off
 * it), `role`, `startDate`, `endDate`, `state` ('candidate' for migrated
 * links nobody has reviewed, 'verified' once edited), `sourceRef`
 * (provenance of migrated links, kept through edits), `sourceRefs`
 * (evidence for the stay — a document, a page; ./source-refs.ts).
 *
 * Notes: `(Person)-[:HAS_STATIONED_NOTE]->(Description {stayId})-[:ABOUT_PLACE]->(place)`.
 * A relationship can't point at a relationship, so the note carries the
 * stay's id; ABOUT_PLACE keeps it traversable from the place.
 *
 * Location and Station share some slugs, so a place is always addressed
 * as `<kind>:<slug>`.
 */

import { periodError } from './period.ts'
import { parseSourceRefs } from './source-refs.ts'

export type PlaceKind = 'location' | 'station'

export const PLACE_LABEL: Record<PlaceKind, string> = { location: 'Location', station: 'Station' }

export interface StayInput {
  id?:        string | null
  role?:      string | null
  startDate?: string | null
  endDate?:   string | null
  sourceRefs?: unknown
}

export function parsePlace(v: unknown): { kind: PlaceKind; slug: string } | null {
  if (typeof v !== 'string') return null
  const i = v.indexOf(':')
  const kind = v.slice(0, i)
  const slug = v.slice(i + 1)
  if (i < 0 || !slug || (kind !== 'location' && kind !== 'station')) return null
  return { kind, slug }
}

/**
 * Field checks shared by both sides. Partial dates compare by their known
 * part: 1943 – 1943-05 is fine, 1944 – 1943-05 is not.
 */
export function stayFieldError(s: StayInput): string | null {
  const period = periodError(s.startDate, s.endDate)
  if (period) return period
  const refs = parseSourceRefs(s.sourceRefs)
  if ('error' in refs) return refs.error
  if (s.id !== null && s.id !== undefined && (typeof s.id !== 'string' || !s.id)) return 'Ugyldig id'
  return null
}

/** The stay's sourceRefs, after stayFieldError has passed. */
export function stayRefs(s: StayInput): string[] {
  const refs = parseSourceRefs(s.sourceRefs)
  return 'refs' in refs ? refs.refs : []
}
