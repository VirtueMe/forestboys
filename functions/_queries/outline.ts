/** Outline queries: the Outline page (useOutlineData). */

import { PERSON_NAMES, defineQueries, sectionsOf, visible } from './define.ts'

export const outlineQueries = defineQueries('outline', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Outline {slug: $slug})
      WHERE ${visible('o')}
      RETURN o.slug AS slug,
             coalesce(o.canonicalName, o.title) AS canonicalName,
             o.sanityRev AS sanityRev,
             o.sanityId AS sanityId`,
  },

  sections: sectionsOf('Outline', 'slug'),

  // The people the outline mentions, in their order (r.order), then by name. A draft person is not listed to a visitor.
  mentions: {
    access: 'public',
    workingNames: PERSON_NAMES,
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Outline {slug: $slug})-[r:MENTIONS]->(p:Person)
      WHERE ${visible('o')} AND ${visible('p')}
      RETURN p.slug AS slug, p.canonicalName AS name
      ORDER BY coalesce(r.order, 999), name`,
  },

  // Links and gallery, as the station page reads them: what Sanity's `links` and `gallery` became (#301, #321).
  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Outline {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('o')} AND ${visible('src')}
      RETURN src.id AS id, src.title AS title, src.url AS url,
             src.type AS type, src.domain AS domain,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, src.type, coalesce(src.title, src.url)`,
  },

  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Outline {slug: $slug})-[h:HAS_IMAGE]->(src:Source)
      WHERE ${visible('o')} AND ${visible('src')}
      RETURN src.url AS url, h.caption AS caption
      ORDER BY coalesce(h.order, 9999), src.url
      LIMIT 200`,
  },
})
