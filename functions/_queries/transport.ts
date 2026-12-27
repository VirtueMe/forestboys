/** Transport queries: the Transport page (useTransportData). The crew list (TransportCrewStrategy) is #383. */

import { citedSectionsOf, CREW_NAMES, defineQueries, visible, EVENT_TITLES } from './define.ts'

export const transportQueries = defineQueries('transport', {
  // canonicalName from new model; fall back to legacy `name` on pre-migration nodes so the page renders
  // something while the Sanity → Neo4j slug/canonicalName backfill is still pending.
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (t:Transport {slug: $slug})
      WHERE ${visible('t')}
      RETURN coalesce(t.canonicalName, t.name) AS name,
             t.type        AS type,
             t.kind        AS kind,
             coalesce(t.unit, t.rawUnit) AS unit,
             t.regser      AS regser,
             t.reserve     AS reserve,
             t.description AS description,
             t.links       AS links`,
  },

  sections: citedSectionsOf('Transport', 'slug'),

  // The events the transport was used in. A draft event is not listed to a visitor.
  events: {
    access: 'public',
    workingNames: EVENT_TITLES,
    params: { slug: 'string' },
    cypher: `
      MATCH (e:Operation|Incident)-[:USED]->(t:Transport {slug: $slug})
      WHERE e.slug IS NOT NULL AND ${visible('e')} AND ${visible('t')}
      RETURN DISTINCT e.slug AS slug,
             coalesce(e.title, e.codeName, e.canonicalName) AS title,
             coalesce(e.date, e.startDate) AS startDate, e.endDate AS endDate`,
  },

  // The crews of those events (#463): the event uses the transport and the person is among its people. The
  // CrewAssignment is not an entity and has no draft state; the person and the event have.
  eventCrew: {
    access: 'public',
    workingNames: CREW_NAMES,
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ABOARD]->(t:Transport {slug: $slug}), (a)-[:ON_EVENT]->(e)
      WHERE (e:Operation OR e:Incident) AND (e)-[:USED]->(t) AND (p)-[:PARTICIPATED_IN|INVOLVED_IN]->(e)
        AND ${visible('p')} AND ${visible('e')} AND ${visible('t')}
      RETURN e.slug AS eventSlug, p.slug AS personSlug, p.canonicalName AS personName, a.role AS role
      ORDER BY coalesce(a.order, 999), personName`,
  },

  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (t:Transport {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('t')} AND ${visible('src')}
      RETURN src.id AS id, src.title AS title, src.url AS url,
             src.type AS type, src.domain AS domain,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, src.type, coalesce(src.title, src.url)`,
  },

  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (t:Transport {slug: $slug})-[h:HAS_IMAGE]->(src:Source)
      WHERE ${visible('t')} AND ${visible('src')}
      RETURN src.url AS url, h.caption AS caption,
             coalesce(t.canonicalName, t.name) AS subjectName,
             t.slug AS subjectSlug
      ORDER BY subjectName
      LIMIT 200`,
  },
})
