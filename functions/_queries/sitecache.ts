/**
 * The start-up lists the app keeps in IndexedDB (useLocationCache): every place, station, person, transport and
 * event with the events it took part in. A draft is left out for a visitor, as a node and as an event of another
 * node, so the cache an editor writes holds drafts and a visitor's does not (the client keeps them apart by audience).
 * `_id` is Sanity's id, or the page's own `id` for one made in the app: the app tells rows apart by it (#562).
 */

import { DISTRICT_NAMES, PERSON_NAMES, defineQueries, visible, type QueryDef, type WorkingNames, EVENT_TITLES, TRANSPORT_NAMES } from './define.ts'

/** The events of node `n` through `edge`, each with its organization and district; a draft one is left out. */
function withEvents(match: string, node: string, edge: string, ret: string, names: WorkingNames[] = []): QueryDef {
  return {
    access: 'public',
    params: {},
    cypher: `
      MATCH ${match}
      WHERE ${visible(node)}
      OPTIONAL MATCH (${node})${edge}(i:Incident|Operation)
      WHERE ${visible('i')}
      OPTIONAL MATCH (i)-[:ORCHESTRATED_BY]->(org:Organization)
      WHERE ${visible('org')}
      OPTIONAL MATCH (i)-[:IN_DISTRICT]->(dist:Unit)
      WHERE ${visible('dist')}
      WITH ${node},
           collect(CASE WHEN i IS NOT NULL THEN
             {_id: coalesce(i.sanityId, i.id), slug: i.slug, title: coalesce(i.title, i.codeName), date: i.date,
              organization: org.canonicalName, district: dist.canonicalName, districtSlug: dist.slug,
              state: coalesce(i.state, 'published')}
           END) AS events
      ${ret}`,
    workingNames: [{ ...DISTRICT_NAMES, within: 'events' }, { ...EVENT_TITLES, within: 'events' }, ...names],
  }
}

export const sitecacheQueries = defineQueries('sitecache', {
  locations: withEvents('(l:Location)', 'l', '<-[:FROM|TO]-', `
      RETURN coalesce(l.sanityId, l.id) AS _id, l.slug AS slug, l.canonicalName AS title,
             coalesce(l.state, 'published') AS state, l.lat AS lat, l.lng AS lng,
             [e IN events WHERE e IS NOT NULL] AS events`, [{ kind: 'location', slug: 'slug', name: 'title' }]),

  stations: withEvents('(s:Station)', 's', '<-[:FROM_STATION|TO_STATION]-', `
      RETURN coalesce(s.sanityId, s.id) AS _id, s.slug AS slug, s.canonicalName AS title,
             coalesce(s.state, 'published') AS state, s.type AS type, s.lat AS lat, s.lng AS lng,
             [(s)-[:HAS_NAME]->(n:Name) | n.value] AS names,
             [e IN events WHERE e IS NOT NULL] AS events`, [{ kind: 'station', slug: 'slug', name: 'title' }]),

  people: withEvents('(p:Person)', 'p', '-[:INVOLVED_IN|PARTICIPATED_IN]->', `
      RETURN coalesce(p.sanityId, p.id) AS _id, p.slug AS slug, p.canonicalName AS name,
             coalesce(p.state, 'published') AS state, p.secretName AS secretName, p.home AS home, p.birthYear AS birthYear,
             [e IN events WHERE e IS NOT NULL] AS events`, [PERSON_NAMES]),

  transport: withEvents('(t:Transport)', 't', '<-[:USED]-', `
      RETURN coalesce(t.sanityId, t.id) AS _id, t.slug AS slug, t.canonicalName AS name,
             coalesce(t.state, 'published') AS state, t.type AS type, coalesce(t.unit, t.rawUnit) AS unit, t.regser AS regser, t.reserve AS reserve,
             [e IN events WHERE e IS NOT NULL] AS events`, [TRANSPORT_NAMES]),

  // Lean events: the global event list (timeline, filters).
  events: {
    access: 'public',
    params: {},
    cypher: `
      MATCH (i:Incident|Operation)
      WHERE ${visible('i')}
      OPTIONAL MATCH (i)-[:ORCHESTRATED_BY]->(org:Organization)
      WHERE ${visible('org')}
      OPTIONAL MATCH (i)-[:IN_DISTRICT]->(dist:Unit)
      WHERE ${visible('dist')}
      RETURN coalesce(i.sanityId, i.id) AS _id, i.slug AS slug, coalesce(i.title, i.codeName) AS title, i.date AS date,
             org.canonicalName AS organization, dist.canonicalName AS district, dist.slug AS districtSlug,
             coalesce(i.state, 'published') AS state
      ORDER BY i.date`,
    workingNames: [DISTRICT_NAMES, EVENT_TITLES],
  },

  orgColors: {
    access: 'public',
    params: {},
    cypher: `
      MATCH (o:Organization)
      WHERE o.color IS NOT NULL AND ${visible('o')}
      RETURN o.canonicalName AS name, o.color AS color`,
  },

  // District colours: for each district, take its most frequent organization's colour.
  districtColors: {
    access: 'public',
    params: {},
    cypher: `
      MATCH (i:Incident|Operation)-[:IN_DISTRICT]->(d:Unit)
      MATCH (i)-[:ORCHESTRATED_BY]->(o:Organization)
      WHERE d.canonicalName IS NOT NULL AND o.color IS NOT NULL
        AND ${visible('i')} AND ${visible('d')} AND ${visible('o')}
      WITH d.canonicalName AS district, d.slug AS districtSlug, o.color AS color, count(*) AS n
      ORDER BY district, n DESC
      RETURN district, districtSlug, head(collect(color)) AS color`,
    // Keyed by name on the page, so it is the same name as the event rows have.
    workingNames: DISTRICT_NAMES,
  },
})
