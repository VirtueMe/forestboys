/** Person queries: the Person page (usePersonData). The relation lists (membership, stays, …) are #383. */

import { defineQueries, visible } from './define.ts'

export const personQueries = defineQueries('person', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person {slug: $slug})
      WHERE ${visible('p')}
      RETURN p.slug AS slug, p.canonicalName AS name,
             p.secretName AS secretName, p.home AS home,
             p.birthYear AS birthYear, p.status AS status,
             p.serviceClass AS serviceClass,
             coalesce(p.type, 'civilian') AS type`,
  },

  // Hero priority: 1) HAS_IMAGE.isHero=true, 2) Source.kind='portrait',
  // 3) first direct image by edge order (Sanity convention).
  hero: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person {slug: $slug})-[h:HAS_IMAGE]->(s:Source)
      WHERE ${visible('p')} AND ${visible('s')}
      WITH s, h,
           CASE WHEN h.isHero = true      THEN 0
                WHEN s.kind    = 'portrait' THEN 1
                                            ELSE 2 END AS tier
      RETURN s.url AS url, h.caption AS caption
      ORDER BY tier, h.order
      LIMIT 1`,
  },

  // Gallery buckets: 0 own, 1 operations, 2 incidents, 3 unit, 4 orgs.
  // A draft event, unit or organization lends no image to a visitor.
  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (person:Person {slug: $slug})
      WHERE ${visible('person')}
      CALL {
        WITH person
        MATCH (person)-[h:HAS_IMAGE]->(s:Source)
        WHERE ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               person.canonicalName AS subjectName, person.slug AS subjectSlug,
               'person' AS subjectType, 0 AS sortKey
        UNION
        WITH person
        MATCH (person)-[:INVOLVED_IN|PARTICIPATED_IN]->(x:Incident|Operation)<-[:RELATED_TO {kind:'contains'}]-(op:Operation)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('x')} AND ${visible('op')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               op.codeName AS subjectName, op.slug AS subjectSlug,
               'operation' AS subjectType, 1 AS sortKey
        UNION
        WITH person
        MATCH (person)-[:INVOLVED_IN|PARTICIPATED_IN]->(i:Incident|Operation)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('i')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               coalesce(i.title, i.codeName) AS subjectName, i.slug AS subjectSlug,
               CASE WHEN i:Operation THEN 'operation' ELSE 'incident' END AS subjectType, 2 AS sortKey
        UNION
        WITH person
        MATCH (person)-[:MEMBER_OF]->(u:Unit)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('u')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               u.canonicalName AS subjectName, u.slug AS subjectSlug,
               'unit' AS subjectType, 3 AS sortKey
        UNION
        WITH person
        MATCH (person)-[:MEMBER_OF]-(x)-[:PART_OF*0..]->(o:Organization)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('x')} AND ${visible('o')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               o.canonicalName AS subjectName, o.slug AS subjectSlug,
               'organization' AS subjectType, 4 AS sortKey
      }
      RETURN url, caption, subjectName, subjectSlug, subjectType, sortKey
      ORDER BY sortKey, subjectName
      LIMIT 200`,
  },

  // Sources this Person is REFERENCED_IN. NB-backed sources sort first, then by type, then by title.
  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person {slug: $slug})-[:REFERENCED_IN]->(s:Source)
      WHERE ${visible('p')} AND ${visible('s')}
      RETURN s.id AS id, s.title AS title, s.url AS url,
             s.type AS type, s.domain AS domain,
             coalesce(s.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, s.type, coalesce(s.title, s.url)`,
  },

  // The outlines that mention the person (#552). A draft outline is not listed to a visitor.
  outlines: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (o:Outline)-[:MENTIONS]->(p:Person {slug: $slug})
      WHERE ${visible('o')} AND ${visible('p')}
      RETURN o.slug AS slug, coalesce(o.canonicalName, o.title) AS title
      ORDER BY title`,
  },

  knownRanks: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person {slug: $slug})-[k:RANK]->(r:Rank)
      WHERE ${visible('p')}
      RETURN r.slug AS rankSlug, r.canonicalName AS rankName, r.tier AS tier,
             k.state AS state, k.sourceRef AS sourceRef`,
  },

  // The rank picker's options: a fixed list, not an entity an editor could hide.
  rankOptions: {
    access: 'public',
    params: {},
    draftRule: { none: 'the fixed list of ranks; a Rank has no draft state' },
    cypher: `
      MATCH (r:Rank)
      RETURN r.slug AS slug, r.canonicalName AS name, r.tier AS tier
      ORDER BY r.tier, r.canonicalName`,
  },

  sections: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Person {slug: $slug})-[:HAS_CONTENT]->(d:Description)
      WHERE ${visible('p')}
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WITH d, from
        ORDER BY coalesce(d.order, 1)
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WITH d, from, collect(CASE WHEN src IS NULL THEN NULL ELSE {
        inline:       coalesce(cites.inline, false),
        sourceId:     src.id,
        sourceTitle:  src.title,
        sourceUrl:    src.url,
        sourceAuthor: src.authorFreeText
      } END) AS rawCites
      RETURN coalesce(d.order, 1) AS order, d.content AS content,
             [x IN rawCites WHERE x IS NOT NULL] AS citations,
             CASE WHEN from IS NULL THEN NULL ELSE {
               id:             from.id,
               title:          from.title,
               url:             from.url,
               authorFreeText: from.authorFreeText,
               license:        from.license,
               attribution:    from.attribution
             } END AS sourcedFrom
      ORDER BY order`,
  },
})
