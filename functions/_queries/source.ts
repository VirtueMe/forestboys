/** Source queries. A Source has no page of its own; the review preview renders it (useSourceData). */

import { defineQueries, sectionsOf, visible } from './define.ts'

export const sourceQueries = defineQueries('source', {
  byId: {
    access: 'public',
    params: { id: 'string' },
    cypher: `
      MATCH (s:Source {id: $id})
      WHERE ${visible('s')}
      RETURN s.id AS id, s.title AS title, s.type AS type, s.url AS url,
             s.authorFreeText AS authorFreeText, s.publishedDate AS publishedDate`,
  },

  // Many Sources by id, for the citation chips (useSourceRefs). A draft Source does not resolve for a visitor.
  byIds: {
    access: 'public',
    params: { ids: { list: 'string', max: 500 } },
    cypher: `
      MATCH (s:Source) WHERE s.id IN $ids AND ${visible('s')}
      RETURN s.id AS id, s.type AS type, s.title AS title, s.url AS url, s.domain AS domain`,
  },

  sections: sectionsOf('Source', 'id'),

  // A draft entity that cites a published Source is not named to a visitor (#372's suggestion).
  // ponytail: the page shows this list's length as the count, so the limit sits well above the most cited source
  // (160 in December 2026). A source past 500 needs a count of its own.
  referrers: {
    access: 'public',
    workingNames: { kind: 'event', slug: 'key', name: 'name', only: { column: 'kind', values: ['Operation', 'Incident'] } },
    params: { id: 'string' },
    cypher: `
      MATCH (s:Source {id: $id})
      WHERE ${visible('s')}
      MATCH (x)-[:REFERENCED_IN]->(s)
      WHERE ${visible('x')}
      RETURN labels(x)[0] AS kind, coalesce(x.slug, x.id) AS key,
             coalesce(x.canonicalName, x.title, x.codeName, x.slug) AS name
      ORDER BY kind, name
      LIMIT 500`,
  },

  // The source picker's search box (SourcePicker). Editor only; an editor finds a draft Source too.
  search: {
    access: 'editor',
    params: { q: 'string' },
    cypher: `
      MATCH (s:Source)
      WHERE s.title IS NOT NULL AND toLower(s.title) CONTAINS toLower($q)
      RETURN s.id AS id, s.title AS title, s.url AS url, s.authorFreeText AS authorFreeText
      ORDER BY s.title
      LIMIT 12`,
  },
})
