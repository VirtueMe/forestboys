/** Organization queries: the Organization page (useOrganizationData). The relation lists (units, operations, incidents) are #383. */

import { PERSON_NAMES, defineQueries, visible } from './define.ts'

export const organizationQueries = defineQueries('organization', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Organization {slug: $slug})
      WHERE ${visible('o')}
      RETURN o.canonicalName AS name,
             o.formalName    AS formalName,
             o.abbreviation  AS abbreviation,
             o.sortingName   AS sortingName,
             o.color         AS color,
             o.foundedDate   AS foundedDate,
             o.dissolvedDate AS dissolvedDate,
             o.country       AS country`,
  },

  // Descriptions — HAS_CONTENT sections, same shape as Person sections.
  sections: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Organization {slug: $slug})-[:HAS_CONTENT]->(d:Description)
      WHERE ${visible('o')}
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WITH d, from
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WITH d, from,
           collect(CASE WHEN src IS NULL THEN NULL ELSE {
             inline:       coalesce(cites.inline, false),
             sourceId:     src.id,
             sourceTitle:  src.title,
             sourceUrl:    src.url,
             sourceAuthor: src.authorFreeText
           } END) AS rawCites
      RETURN coalesce(d.order, 1) AS \`order\`,
             d.content AS content,
             [x IN rawCites WHERE x IS NOT NULL] AS citations,
             CASE WHEN from IS NULL THEN NULL ELSE {
               id:             from.id,
               title:          from.title,
               url:             from.url,
               authorFreeText: from.authorFreeText,
               license:        from.license,
               attribution:    from.attribution
             } END AS sourcedFrom
      ORDER BY \`order\``,
  },

  // Participants reached via Incidents and Operations ORCHESTRATED_BY this org.
  participants: {
    access: 'public',
    workingNames: PERSON_NAMES,
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Organization {slug: $slug})<-[:ORCHESTRATED_BY]-(i:Incident|Operation)<-[:INVOLVED_IN|PARTICIPATED_IN]-(p:Person)
      WHERE ${visible('o')} AND ${visible('i')} AND ${visible('p')}
      RETURN DISTINCT p.slug AS slug, p.canonicalName AS name, count(i) AS eventCount
      ORDER BY eventCount DESC`,
  },

  // External references — Sources this Organization is REFERENCED_IN.
  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Organization {slug: $slug})-[:REFERENCED_IN]->(s:Source)
      WHERE ${visible('o')} AND ${visible('s')}
      RETURN s.id AS id, s.title AS title, s.url AS url,
             s.type AS type, s.domain AS domain,
             coalesce(s.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, s.type, coalesce(s.title, s.url)`,
  },

  // Gallery — buckets: 0 own, 1 operations, 2 units, 3 incidents, 4 people.
  // HAS_IMAGE.scope = 'entity' pins a Source to its attachment and is
  // filtered out of every propagating hop.
  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      CALL {
        MATCH (o:Organization {slug: $slug})-[h:HAS_IMAGE]->(s:Source)
        WHERE ${visible('o')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               o.canonicalName AS subjectName, o.slug AS subjectSlug,
               'organization' AS subjectType, 0 AS sortKey
        UNION
        MATCH (o:Organization {slug: $slug})<-[:ORCHESTRATED_BY]-(op:Operation)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('o')} AND ${visible('op')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               op.codeName AS subjectName, op.slug AS subjectSlug,
               'operation' AS subjectType, 1 AS sortKey
        UNION
        MATCH (o:Organization {slug: $slug})<-[:PART_OF*1..]-(u:Unit)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('o')} AND ${visible('u')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               u.canonicalName AS subjectName, u.slug AS subjectSlug,
               'unit' AS subjectType, 2 AS sortKey
        UNION
        MATCH (o:Organization {slug: $slug})<-[:ORCHESTRATED_BY]-(i:Incident)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('o')} AND ${visible('i')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               i.title AS subjectName, i.slug AS subjectSlug,
               'incident' AS subjectType, 3 AS sortKey
        UNION
        MATCH (o:Organization {slug: $slug})<-[:PART_OF*1..]-(u:Unit)<-[:MEMBER_OF]-(p:Person)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('o')} AND ${visible('u')} AND ${visible('p')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               p.canonicalName AS subjectName, p.slug AS subjectSlug,
               'person' AS subjectType, 4 AS sortKey
      }
      RETURN url, caption, subjectName, subjectSlug, subjectType, sortKey
      ORDER BY sortKey, subjectName
      LIMIT 200`,
  },
})
