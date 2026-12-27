/** Location queries: the Location page (useLocationData). The people stationed there (LocationStaysStrategy) are #383. */

import { citedSectionsOf, defineQueries, visible, EVENT_TITLES } from './define.ts'

export const locationQueries = defineQueries('location', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (l:Location {slug: $slug})
      WHERE ${visible('l')}
      RETURN l.slug AS slug,
             coalesce(l.canonicalName, l.title) AS canonicalName,
             l.lat AS lat, l.lng AS lng`,
  },

  sections: citedSectionsOf('Location', 'slug'),

  // Incidents sit AT a place; Operations run FROM → TO. Legacy incident FROM/TO edges (pre migrate-incident-at)
  // show too. A draft event is not listed to a visitor.
  events: {
    access: 'public',
    workingNames: EVENT_TITLES,
    params: { slug: 'string' },
    cypher: `
      MATCH (e)-[r:AT|FROM|TO]->(l:Location {slug: $slug})
      WHERE (e:Incident OR e:Operation) AND e.slug IS NOT NULL AND ${visible('e')} AND ${visible('l')}
      RETURN DISTINCT e.slug AS slug,
             coalesce(e.title, e.codeName, e.canonicalName) AS title,
             coalesce(e.date, e.startDate) AS startDate, e.endDate AS endDate,
             toLower(type(r)) AS role`,
  },

  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (l:Location {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('l')} AND ${visible('src')}
      RETURN src.id AS id, src.title AS title, src.url AS url,
             src.type AS type, src.domain AS domain,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, src.type, coalesce(src.title, src.url)`,
  },

  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (l:Location {slug: $slug})-[h:HAS_IMAGE]->(src:Source)
      WHERE ${visible('l')} AND ${visible('src')}
      RETURN src.url AS url, h.caption AS caption,
             coalesce(l.canonicalName, l.title) AS subjectName,
             l.slug AS subjectSlug
      ORDER BY coalesce(h.order, 0)
      LIMIT 200`,
  },
})
