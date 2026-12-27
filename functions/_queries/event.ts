/**
 * Event queries: the Operation and Incident page (useEventData). Both kinds share one page, but each query is
 * written once per kind (`operationSections`, `incidentSections`, …) so the label is fixed here and a request cannot
 * pick one. The relation lists (people, sub-events, places, transport) are #383.
 */

import { DISTRICT_NAMES, PERSON_NAMES, defineQueries, citedSectionsOf, visible, type QueryDef, EVENT_NAMES, EVENT_TITLES } from './define.ts'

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
    workingNames: { kind: node === 'Station' ? 'station' : 'location', slug: 'slug', name: 'title' },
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
    // With their citations and source: the editor saves what it was given, so what is not read here is removed.
    sections: citedSectionsOf(label, 'slug'),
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
    // The people of the event in the order an editor set (r.order), then by name; one row per person. A draft
    // person is not listed to a visitor.
    people: {
      access: 'public',
      workingNames: PERSON_NAMES,
      params: { slug: 'string' },
      cypher: `
      MATCH (p:Person)-[r:INVOLVED_IN|PARTICIPATED_IN]->(e:\`${label}\` {slug: $slug})
      WHERE ${visible('e')} AND ${visible('p')}
      WITH p, min(coalesce(r.order, 999)) AS pos
      RETURN p.slug AS slug, p.canonicalName AS name
      ORDER BY pos, name`,
    },
    // «Nyttige lenker»: the sources the event is referenced in (books, schedules, archive items). Same
    // order as the person page: nb.no-backed first, then type, then title (#13).
    links: {
      access: 'public',
      params: { slug: 'string' },
      cypher: `
      MATCH (e:\`${label}\` {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('e')} AND ${visible('src')} AND src.url IS NOT NULL AND trim(src.url) <> ''
      RETURN DISTINCT src.id AS id, src.title AS title, src.url AS url, src.type AS type,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, type, coalesce(title, url), url`,
    },
  }
}

export const eventQueries = defineQueries('event', {
  // Which kind the slug is, and its name and date.
  bySlug: {
    access: 'public',
    workingNames: EVENT_NAMES,
    params: { slug: 'string' },
    cypher: `
      MATCH (n {slug: $slug})
      WHERE (n:Incident OR n:Operation) AND ${visible('n')}
      RETURN CASE WHEN 'Operation' IN labels(n) THEN 'operation' ELSE 'incident' END AS kind,
             coalesce(n.codeName, n.canonicalName, n.title) AS name,
             n.date AS date`,
  },
  // The name, date, organization and district of one event, whatever its kind (the event panel's preview).
  head: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (e {slug: $slug})
      WHERE (e:Incident OR e:Operation) AND ${visible('e')}
      OPTIONAL MATCH (e)-[:ORCHESTRATED_BY]->(org:Organization)
      WHERE ${visible('org')}
      OPTIONAL MATCH (e)-[:IN_DISTRICT]->(dist:Unit)
      WHERE ${visible('dist')}
      RETURN CASE WHEN 'Operation' IN labels(e) THEN 'operation' ELSE 'incident' END AS kind,
             coalesce(e.codeName, e.canonicalName, e.title) AS title,
             e.date AS date,
             org.canonicalName AS organization,
             dist.canonicalName AS district,
             dist.slug AS districtSlug
      LIMIT 1`,
    workingNames: [DISTRICT_NAMES, EVENT_TITLES],
  },
  // An incident happens AT a place (an operation runs FROM → TO).
  incidentAtLocation: {
    access: 'public',
    workingNames: { kind: 'location', slug: 'slug', name: 'title' },
    params: { slug: 'string' },
    cypher: `
      MATCH (e:Incident {slug: $slug})-[:AT]->(l:Location)
      WHERE ${visible('e')} AND ${visible('l')}
      RETURN l.slug AS slug, coalesce(l.canonicalName, l.title) AS title`,
  },
  incidentAtStation: {
    access: 'public',
    workingNames: { kind: 'station', slug: 'slug', name: 'title' },
    params: { slug: 'string' },
    cypher: `
      MATCH (e:Incident {slug: $slug})-[:AT_STATION]->(s:Station)
      WHERE ${visible('e')} AND ${visible('s')}
      RETURN s.slug AS slug, coalesce(s.canonicalName, s.title) AS title`,
  },
  ...perKind(eventPage),
})
