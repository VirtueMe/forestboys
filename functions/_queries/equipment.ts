/** Equipment queries: the EquipmentType page (useEquipmentData). The «paired with» list (EquipmentPairedStrategy) is #383. */

import { citedSectionsOf, defineQueries, visible } from './define.ts'

export const equipmentQueries = defineQueries('equipment', {
  // trim(): migrated names carry stray whitespace ("OLGA ").
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (e:EquipmentType {slug: $slug})
      WHERE ${visible('e')}
      RETURN e.slug AS slug, trim(e.canonicalName) AS canonicalName,
             e.type AS type, e.subtype AS subtype,
             e.country AS country, e.period AS period`,
  },

  sections: citedSectionsOf('EquipmentType', 'slug'),

  // The migrated outline text, read-only until it is moved to HAS_CONTENT.
  legacyDescriptions: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (d:Description)-[:ABOUT]->(e:EquipmentType {slug: $slug})
      WHERE ${visible('e')}
      RETURN d.content AS content
      ORDER BY coalesce(d.order, 1), d.id`,
  },

  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (e:EquipmentType {slug: $slug})-[:REFERENCED_IN]->(src:Source)
      WHERE ${visible('e')} AND ${visible('src')}
      RETURN src.id AS id, src.title AS title, src.url AS url,
             src.type AS type, src.domain AS domain,
             coalesce(src.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, src.type, coalesce(src.title, src.url)`,
  },
})
