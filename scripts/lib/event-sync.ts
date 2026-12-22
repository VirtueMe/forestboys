/**
 * Sanity `event` ↔ graph comparison (docs/SANITY-SYNC.md, "Events").
 *
 * A Sanity event lives in the graph as an Operation or an Incident with the
 * same `sanityId`; the label is the graph's own (classification), so it is
 * never compared. Every other field is reduced to a comparable string, on
 * both sides, the way the import made it (migration/src/linge/events.clj,
 * external_sources.clj, galleries.clj):
 *
 *   title         → codeName (Operation) / title (Incident)
 *   slug, date    → slug, date
 *   organization  → ORCHESTRATED_BY,  district → IN_DISTRICT
 *   locationFrom/To → FROM / TO,      stationFrom/To → FROM_STATION / TO_STATION
 *   people[]      → PARTICIPATED_IN / INVOLVED_IN,  transport[] → USED
 *   gallery[]     → HAS_IMAGE (Sanity CDN Sources),  links[] → REFERENCED_IN
 *   description   → (event)-[:HAS_CONTENT]->(:Description {id: 'desc:event:<sanityId>'})
 *                   (read from the older (Description)-[:ABOUT]->(event) shape too)
 *
 * References compare as the target's sanityId; ones the graph can't resolve
 * are left out. `movie` was never imported.
 *
 * Sanity is master until the cutover (#548): a field where the graph differs is
 * overwritten, an editor's change too. The stamp `<field>_sha` on the node records
 * the value last taken in from Sanity.
 */

import { createHash } from 'node:crypto'
import { stableJson } from './sanity-sha.ts'
import { eventDescription, type Lookups } from './event-rule.ts'
import { galleryValue, importableLinks } from './person-rule.ts'
import { API, connectNeo4j, type Doc } from './person-sync.ts'
import { asBucketLinks } from './image-backfill.ts'
import { isSanityImage, sanityImageKey } from './sanity-image.ts'

/** Sanity events that are not events: Jan's template for new WT stations. */
export const EXCLUDED_EVENT_SLUGS = new Set(['wt-stationmal'])

export interface GraphEvent {
  sanityId:        string
  sanityUpdatedAt: string | null
  label:           'Operation' | 'Incident'
  slug:            string
  name:            string | null
  date:            string | null
  organization:    string[]
  district:        string[]
  locationFrom:    string[]
  locationTo:      string[]
  stationFrom:     string[]
  stationTo:       string[]
  /** The people linked to the event that Sanity holds, in order. One made in the app (no sanityId) is not Sanity's to change. */
  people:          string[]
  transport:       string[]
  images:          string[]
  /** Every REFERENCED_IN link. */
  links:           string[]
  /** `content` of the event's Descriptions, in order. */
  description:     string[]
  /** `<field>_sha` — the field's value as last taken in from Sanity. */
  stamps:          Record<string, string>
}

const ws  = (s: string) => s.replace(/\s+/g, ' ').trim()
const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
const ref = (v: unknown): string => str((v as { _ref?: string } | undefined)?._ref)
const refs = (v: unknown): string[] => ((v as { _ref?: string }[] | undefined) ?? []).map(r => r?._ref ?? '').filter(Boolean)
const set = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort().join('\n')
const inOrder = (xs: string[]) => [...new Set(xs.filter(Boolean))].join('\n')
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')

export interface EventField {
  name: string
  /** Comparable Sanity value. References the graph can't resolve yet are left out —
   *  when the target arrives, the value changes and the link is added as a Sanity change. */
  fromSanity: (d: Doc, l: Lookups) => string
  fromGraph:  (g: GraphEvent) => string
}

const known = (l: Lookups, label: keyof Lookups) => (id: string) => l[label].has(id)
const one = (field: string, label: keyof Lookups) =>
  (d: Doc, l: Lookups) => { const id = ref(d[field]); return id && known(l, label)(id) ? id : '' }

export const EVENT_FIELDS: EventField[] = [
  { name: 'title',        fromSanity: d => ws(str(d.title)),   fromGraph: g => ws(g.name ?? '') },
  { name: 'slug',         fromSanity: d => str((d.slug as { current?: string } | undefined)?.current).trim(), fromGraph: g => g.slug.trim() },
  { name: 'date',         fromSanity: d => str(d.date),        fromGraph: g => g.date ?? '' },
  { name: 'organization', fromSanity: one('organization', 'Organization'), fromGraph: g => set(g.organization) },
  { name: 'district',     fromSanity: one('district', 'Unit'),             fromGraph: g => set(g.district) },
  { name: 'locationFrom', fromSanity: one('locationFrom', 'Location'),     fromGraph: g => set(g.locationFrom) },
  { name: 'locationTo',   fromSanity: one('locationTo', 'Location'),       fromGraph: g => set(g.locationTo) },
  { name: 'stationFrom',  fromSanity: one('stationFrom', 'Station'),       fromGraph: g => set(g.stationFrom) },
  { name: 'stationTo',    fromSanity: one('stationTo', 'Station'),         fromGraph: g => set(g.stationTo) },
  // In order: the event lists them as Sanity does.
  { name: 'people',       fromSanity: (d, l) => inOrder(refs(d.people).filter(known(l, 'Person'))),       fromGraph: g => inOrder(g.people) },
  { name: 'transport',    fromSanity: (d, l) => inOrder(refs(d.transport).filter(known(l, 'Transport'))), fromGraph: g => inOrder(g.transport) },
  { name: 'gallery',
    fromSanity: d => galleryValue(d.gallery),
    fromGraph:  g => g.images.join('\n') },
  { name: 'links',
    fromSanity: d => set(importableLinks(d.links).map(l => l.url)),
    fromGraph:  g => set(g.links) },
  { name: 'description',
    fromSanity: d => (Array.isArray(d.description) && d.description.length ? asBucketLinks(stableJson(eventDescription(d))) : ''),
    fromGraph:  g => {
      const blocks = g.description.flatMap((c): unknown[] => {
        try { return JSON.parse(c) as unknown[] } catch { return [{ _type: 'unreadable', raw: c }] }
      })
      return blocks.length ? asBucketLinks(stableJson(blocks)) : ''
    } },
]

/** Stamps to write when the graph has taken `d` in. */
export function stampsFor(d: Doc, l: Lookups): Record<string, string> {
  return Object.fromEntries(EVENT_FIELDS.map(f => [`${f.name}_sha`, sha(f.fromSanity(d, l))]))
}

export type EventVerdict = 'already' | 'clean'

/**
 * The fields that need a write or a stamp:
 *   clean    the graph differs from Sanity → Sanity's value is written
 *   already  the graph holds it and the stamp does not say so → the stamp moves
 */
export function classifyEvent(g: GraphEvent, s: Doc, l: Lookups): { field: string; verdict: EventVerdict }[] {
  const out: { field: string; verdict: EventVerdict }[] = []
  for (const f of EVENT_FIELDS) {
    const now = f.fromSanity(s, l)
    if (f.fromGraph(g) !== now) out.push({ field: f.name, verdict: 'clean' })
    else if (g.stamps[`${f.name}_sha`] !== sha(now)) out.push({ field: f.name, verdict: 'already' })
  }
  return out
}

// ── Data ──

export async function fetchSanityEvents(): Promise<Doc[]> {
  const out: Doc[] = []
  let lastId = ''
  for (;;) {
    const url = new URL(API)
    url.searchParams.set('query',
      `*[_type == "event" && !(_id in path("drafts.**")) && _id > $lastId] | order(_id asc) [0...1000]`)
    url.searchParams.set('$lastId', JSON.stringify(lastId))
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Sanity ${res.status}`)
    const page = (await res.json() as { result: Doc[] }).result
    out.push(...page.filter(d => !EXCLUDED_EVENT_SLUGS.has(str((d.slug as { current?: string } | undefined)?.current))))
    if (page.length < 1000) return out
    lastId = page[page.length - 1]._id
  }
}

export async function fetchGraphEvents(): Promise<Map<string, GraphEvent>> {
  const driver = await connectNeo4j()
  const session = driver.session()
  try {
    const r = await session.run(`
      MATCH (e) WHERE (e:Operation OR e:Incident) AND e.sanityId IS NOT NULL
      RETURN e.sanityId AS sanityId, e.sanityUpdatedAt AS sanityUpdatedAt,
             CASE WHEN e:Operation THEN 'Operation' ELSE 'Incident' END AS label,
             e.slug AS slug, coalesce(e.codeName, e.title) AS name, e.date AS date,
             [(e)-[:ORCHESTRATED_BY]->(x) | x.sanityId] AS organization,
             [(e)-[:IN_DISTRICT]->(x)     | x.sanityId] AS district,
             [(e)-[:FROM]->(x)            | x.sanityId] AS locationFrom,
             [(e)-[:TO]->(x)              | x.sanityId] AS locationTo,
             [(e)-[:FROM_STATION]->(x)    | x.sanityId] AS stationFrom,
             [(e)-[:TO_STATION]->(x)      | x.sanityId] AS stationTo,
             COLLECT {
               MATCH (p:Person)-[r:PARTICIPATED_IN|INVOLVED_IN]->(e) WHERE p.sanityId IS NOT NULL
               RETURN p.sanityId ORDER BY r.order, p.sanityId
             } AS people,
             COLLECT {
               MATCH (e)-[r:USED]->(t:Transport) WHERE t.sanityId IS NOT NULL
               RETURN t.sanityId ORDER BY r.order, t.sanityId
             } AS transport,
             COLLECT {
               MATCH (e)-[h:HAS_IMAGE]->(s:Source) WHERE ${isSanityImage('s')}
               RETURN ${sanityImageKey('s')} + '|' + coalesce(h.caption, '') ORDER BY h.order
             } AS images,
             [(e)-[r:REFERENCED_IN]->(s:Source) WHERE s.url IS NOT NULL | s.url] AS links,
             COLLECT {
               MATCH (e)-[:HAS_CONTENT]->(d:Description) WHERE d.content IS NOT NULL
               RETURN d.content ORDER BY coalesce(d.order, 1), d.id
             } AS sections,
             [(d:Description)-[:ABOUT]->(e) WHERE d.id = 'desc:event:' + e.sanityId | d.content] AS about,
             [k IN keys(e) WHERE k ENDS WITH '_sha' | [k, e[k]]] AS stampPairs`)
    return new Map(r.records.map(rec => {
      const { stampPairs, sections, about, ...rest } = rec.toObject() as Omit<GraphEvent, 'stamps' | 'description'> & { stampPairs: [string, string][]; sections: string[]; about: string[] }
      const g: GraphEvent = { ...rest, description: sections.length ? sections : about, stamps: Object.fromEntries(stampPairs) }
      return [g.sanityId, g]
    }))
  } finally {
    await session.close()
    await driver.close()
  }
}
