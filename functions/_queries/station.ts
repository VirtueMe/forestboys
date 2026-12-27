/** Station queries: the Station page (useStationData). The people stationed there (StationStaysStrategy) are #383. */

import { citedSectionsOf, defineQueries, visible, EVENT_TITLES } from './define.ts'

export const stationQueries = defineQueries('station', {
  // canonicalName from new model; fall back to legacy `title` on pre-migration nodes so the page renders
  // something while the Sanity → Neo4j slug/canonicalName backfill is still pending.
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (s:Station {slug: $slug})
      WHERE ${visible('s')}
      RETURN coalesce(s.canonicalName, s.title) AS name,
             s.type        AS type,
             s.category    AS category,
             coalesce(s.sourceRefs, []) AS sourceRefs,
             s.lat         AS lat,
             s.lng         AS lng,
             s.activeFrom  AS activeFrom,
             s.activeTo    AS activeTo,
             s.description AS description,
             s.links       AS links`,
  },

  sections: citedSectionsOf('Station', 'slug'),

  // The other names of the station. A Name is not an entity and has no draft state.
  names: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (s:Station {slug: $slug})-[:HAS_NAME]->(n:Name)
      WHERE ${visible('s')}
      RETURN n.id AS id, n.order AS \`order\`, n.value AS value, n.type AS type,
             n.from AS \`from\`, n.fromAbout AS fromAbout, n.to AS \`to\`, n.toAbout AS toAbout,
             n.sourceRefs AS sourceRefs
      ORDER BY coalesce(n.order, 0), n.value`,
  },

  // Direction marks departures vs arrivals; both surface in the same Hendelser list, separately labelled.
  // A draft event is not listed to a visitor.
  events: {
    access: 'public',
    workingNames: EVENT_TITLES,
    params: { slug: 'string' },
    cypher: `
      MATCH (e:Operation|Incident)-[r:FROM_STATION|TO_STATION]->(s:Station {slug: $slug})
      WHERE e.slug IS NOT NULL AND ${visible('e')} AND ${visible('s')}
      RETURN DISTINCT e.slug AS slug,
             coalesce(e.title, e.codeName, e.canonicalName) AS title,
             coalesce(e.date, e.startDate) AS startDate, e.endDate AS endDate,
             CASE type(r) WHEN 'FROM_STATION' THEN 'departed' ELSE 'arrived' END AS direction`,
  },

  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (s:Station {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('s')} AND ${visible('src')}
      RETURN src.id AS id, src.title AS title, src.url AS url,
             src.type AS type, src.domain AS domain,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, src.type, coalesce(src.title, src.url)`,
  },

  // Direct station images only. No graph propagation yet.
  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (s:Station {slug: $slug})-[h:HAS_IMAGE]->(src:Source)
      WHERE ${visible('s')} AND ${visible('src')}
      RETURN src.url AS url, h.caption AS caption,
             coalesce(s.canonicalName, s.title) AS subjectName,
             s.slug AS subjectSlug
      ORDER BY coalesce(h.order, 0)
      LIMIT 200`,
  },
})
