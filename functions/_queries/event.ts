/**
 * Event queries: the Operation and Incident page (useEventData). Both kinds share one page, but each query is
 * written once per kind (`operationSections`, `incidentSections`, …) so the label is fixed here and a request cannot
 * pick one. The relation lists (people, sub-events, places, transport) are #383.
 */

import { defineQueries, sectionsOf, visible, type QueryDef } from './define.ts'

const KINDS = { operation: 'Operation', incident: 'Incident' } as const

function perKind(build: (label: string) => Record<string, QueryDef>): Record<string, QueryDef> {
  const out: Record<string, QueryDef> = {}
  for (const [kind, label] of Object.entries(KINDS)) {
    for (const [what, def] of Object.entries(build(label))) out[`${kind}${what[0].toUpperCase()}${what.slice(1)}`] = def
  }
  return out
}

/** One entry per query of the page, keyed by its name after the kind (`sections` → `operationSections`). */
function eventPage(label: string): Record<string, QueryDef> {
  const place = (edge: string, node: 'Location' | 'Station'): QueryDef => ({
    access: 'public',
    params: { slug: 'string' },
    cypher: node === 'Location'
      ? `
      MATCH (e:\`${label}\` {slug: $slug})-[:${edge}]->(l:Location)
      WHERE ${visible('e')} AND ${visible('l')}
      RETURN l.slug AS slug, coalesce(l.canonicalName, l.title) AS title, l.lat AS lat, l.lng AS lng`
      : `
      MATCH (e:\`${label}\` {slug: $slug})-[:${edge}]->(s:Station)
      WHERE ${visible('e')} AND ${visible('s')}
      RETURN s.slug AS slug, coalesce(s.canonicalName, s.title) AS title`,
  })
  return {
    sections: sectionsOf(label, 'slug'),
    fromLocation: place('FROM', 'Location'),
    toLocation: place('TO', 'Location'),
    fromStation: place('FROM_STATION', 'Station'),
    toStation: place('TO_STATION', 'Station'),
    gallery: {
      access: 'public',
      params: { slug: 'string' },
      cypher: `
      MATCH (e:\`${label}\` {slug: $slug})-[r:HAS_IMAGE]->(s:Source)
      WHERE ${visible('e')} AND ${visible('s')} AND coalesce(s.kind, 'photograph') = 'photograph'
      RETURN s.id AS id, s.url AS url, coalesce(r.caption, s.title) AS caption
      ORDER BY coalesce(r.order, 9999), s.id`,
    },
    // «Nyttige lenker»: the sources the event is referenced in (books, schedules, archive items). The
    // relationship stores no order, so they come by title.
    links: {
      access: 'public',
      params: { slug: 'string' },
      cypher: `
      MATCH (e:\`${label}\` {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('e')} AND ${visible('src')} AND src.url IS NOT NULL AND trim(src.url) <> ''
      RETURN DISTINCT src.id AS id, src.title AS title, src.url AS url
      ORDER BY coalesce(src.title, src.url), src.url`,
    },
  }
}

export const eventQueries = defineQueries('event', {
  // Which kind the slug is, and its name and date.
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (n {slug: $slug})
      WHERE (n:Incident OR n:Operation) AND ${visible('n')}
      RETURN CASE WHEN 'Operation' IN labels(n) THEN 'operation' ELSE 'incident' END AS kind,
             coalesce(n.codeName, n.canonicalName, n.title) AS name,
             n.date AS date`,
  },
  ...perKind(eventPage),
})
