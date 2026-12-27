/** Unit queries: the Unit page (useUnitData). The relation lists (attendees, …) are #383. */

import { PERSON_NAMES, UNIT_NAMES, defineQueries, visible, EVENT_TITLES } from './define.ts'

/**
 * The unit's members with those of its sub-units (#355). The unit's own members come first, in the order the
 * editor set; the rest, and any without an order, by name. A person who is on several edges takes the lowest
 * order of the edges that go straight to this unit. A draft person, sub-unit or the unit itself is not listed
 * to a visitor.
 */
export const UNIT_MEMBERS_PAGE_QUERY = `
  MATCH (p:Person)-[m:MEMBER_OF]->(mu:Unit)-[:PART_OF*0..]->(u:Unit {slug: $slug})
  WHERE ${visible('p')} AND ${visible('mu')} AND ${visible('u')}
  OPTIONAL MATCH (p)-[:RANK]->(r:Rank)
  WHERE r.canonicalName <> 'Menig'
  WITH p, r, collect(m) AS edges,
       collect(CASE WHEN mu = u THEN coalesce(m.order, 999) ELSE 999 END) AS orders
  WITH p, r, orders,
       head([e IN edges WHERE e.description IS NOT NULL] + edges) AS m
  RETURN p.slug AS slug, p.canonicalName AS name,
         r.abbreviation AS rank, p.status AS status,
         m.role AS role, m.description AS description,
         m.sourceRefs AS sourceRefs,
         m.startDate AS startDate, m.endDate AS endDate
  ORDER BY reduce(o = 999, x IN orders | CASE WHEN x < o THEN x ELSE o END), name`

export const unitQueries = defineQueries('unit', {
  bySlug: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (u:Unit {slug: $slug})
      WHERE ${visible('u')}
      RETURN u.canonicalName AS name,
             u.formalName    AS formalName,
             u.type          AS type,
             u.color         AS color,
             u.foundedDate   AS foundedDate,
             u.dissolvedDate AS dissolvedDate,
             u.country       AS country`,
  },

  // HAS_CONTENT sections — editor model, mirror of Org/Person.
  sections: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (u:Unit {slug: $slug})-[:HAS_CONTENT]->(d:Description)
      WHERE ${visible('u')}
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

  // Legacy ABOUT descriptions — read-only stack from sanity-outline-migration.
  // Future task: migrate to HAS_CONTENT.
  legacyDescriptions: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (d:Description)-[:ABOUT]->(u:Unit {slug: $slug})
      WHERE ${visible('u')}
      OPTIONAL MATCH (d)-[:FROM]->(s:Source)
      WITH d, collect(s.id) AS sourceRefs
      RETURN d.content AS content,
             d.recordedDate AS recordedDate,
             d.author AS author,
             [x IN sourceRefs WHERE x IS NOT NULL] AS sourceRefs
      ORDER BY d.recordedDate DESC, d.id`,
  },

  // Parents — PART_OF edges with role/description/order.
  parents: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (u:Unit {slug: $slug})-[r:PART_OF]->(parent)
      WHERE (parent:Organization OR parent:Unit) AND ${visible('u')} AND ${visible('parent')}
      RETURN parent.canonicalName AS name,
             parent.slug          AS slug,
             labels(parent)[0]    AS label,
             parent.color         AS color,
             r.role               AS role,
             r.description        AS description,
             r.sourceRefs         AS sourceRefs,
             coalesce(r.order, 999) AS \`order\`
      ORDER BY CASE WHEN r.description IS NOT NULL THEN 1 ELSE 0 END,
               \`order\`, name`,
    workingNames: { ...UNIT_NAMES, only: { column: 'label', values: ['Unit'] } },
  },

  // Sub-units — exclude training courses (own table below).
  subUnits: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (child:Unit)-[:PART_OF]->(u:Unit {slug: $slug})
      WHERE (child.type IS NULL OR child.type <> 'course')
        AND ${visible('u')} AND ${visible('child')}
      RETURN child.canonicalName AS name, child.slug AS slug
      ORDER BY name`,
    workingNames: { ...UNIT_NAMES, sort: true },
  },

  // Members — with rank (skip Menig baseline) + status + edge meta.
  members: {
    access: 'public',
    params: { slug: 'string' },
    cypher: UNIT_MEMBERS_PAGE_QUERY,
    workingNames: PERSON_NAMES,
  },

  // The members' incidents and operations within the unit's lifetime: an operation counts when its period
  // overlaps it. An incident has a date, an operation startDate / endDate (#284).
  events: {
    access: 'public',
    workingNames: EVENT_TITLES,
    params: { slug: 'string' },
    cypher: `
      MATCH (u:Unit {slug: $slug})<-[:MEMBER_OF]-(p:Person)-[:INVOLVED_IN|PARTICIPATED_IN]->(i:Incident|Operation)
      WHERE ${visible('u')} AND ${visible('p')} AND ${visible('i')}
      WITH DISTINCT u, i, coalesce(i.date, i.startDate) AS startDate, i.endDate AS endDate
      WHERE startDate IS NULL
         OR (
           (u.foundedDate   IS NULL OR coalesce(endDate, startDate) >= u.foundedDate) AND
           (u.dissolvedDate IS NULL OR startDate <= u.dissolvedDate)
         )
      RETURN i.slug AS slug, coalesce(i.title, i.codeName) AS title, startDate, endDate`,
  },

  // Training courses — Unit{type:"course"} children.
  courses: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (c:Unit {type: 'course'})-[:PART_OF]->(u:Unit {slug: $slug})
      WHERE ${visible('u')} AND ${visible('c')}
      RETURN c.slug AS slug, c.courseLetter AS letter,
             c.startDate AS startDate, c.studentCount AS studentCount,
             c.missingCount AS missingCount, c.targetGroup AS targetGroup
      ORDER BY c.order`,
  },

  // External refs — Sources REFERENCED_IN.
  references: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (u:Unit {slug: $slug})-[:REFERENCED_IN]->(s:Source)
      WHERE ${visible('u')} AND ${visible('s')}
      RETURN s.id AS id, s.title AS title, s.url AS url,
             s.type AS type, s.domain AS domain,
             coalesce(s.nbBacked, false) AS nbBacked
      ORDER BY nbBacked DESC, s.type, coalesce(s.title, s.url)`,
  },

  // Gallery — buckets: 0 own, 1 operations, 2 parent org, 3 incidents, 4 people.
  gallery: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (unit:Unit {slug: $slug})
      WHERE ${visible('unit')}
      CALL {
        WITH unit
        MATCH (unit)-[h:HAS_IMAGE]->(s:Source)
        WHERE ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               unit.canonicalName AS subjectName, unit.slug AS subjectSlug,
               'unit' AS subjectType, 0 AS sortKey
        UNION
        WITH unit
        MATCH (unit)<-[:MEMBER_OF]-(p:Person)-[:INVOLVED_IN|PARTICIPATED_IN]->(i:Incident|Operation)<-[:RELATED_TO {kind:'contains'}]-(op:Operation)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND (i.date IS NULL OR (
            (unit.foundedDate   IS NULL OR i.date >= unit.foundedDate) AND
            (unit.dissolvedDate IS NULL OR i.date <= unit.dissolvedDate)
          ))
          AND ${visible('p')} AND ${visible('i')} AND ${visible('op')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               op.codeName AS subjectName, op.slug AS subjectSlug,
               'operation' AS subjectType, 1 AS sortKey
        UNION
        WITH unit
        MATCH (unit)-[:PART_OF*1..]->(o:Organization)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('o')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               o.canonicalName AS subjectName, o.slug AS subjectSlug,
               'organization' AS subjectType, 2 AS sortKey
        UNION
        WITH unit
        MATCH (unit)<-[:MEMBER_OF]-(p:Person)-[:INVOLVED_IN|PARTICIPATED_IN]->(i:Incident|Operation)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND (i.date IS NULL OR (
            (unit.foundedDate   IS NULL OR i.date >= unit.foundedDate) AND
            (unit.dissolvedDate IS NULL OR i.date <= unit.dissolvedDate)
          ))
          AND ${visible('p')} AND ${visible('i')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               coalesce(i.title, i.codeName) AS subjectName, i.slug AS subjectSlug,
               CASE WHEN i:Operation THEN 'operation' ELSE 'incident' END AS subjectType, 3 AS sortKey
        UNION
        WITH unit
        MATCH (unit)<-[:MEMBER_OF]-(p:Person)-[h:HAS_IMAGE]->(s:Source)
        WHERE coalesce(h.scope, 'propagate') <> 'entity'
          AND ${visible('p')} AND ${visible('s')}
        RETURN s.url AS url, h.caption AS caption,
               p.canonicalName AS subjectName, p.slug AS subjectSlug,
               'person' AS subjectType, 4 AS sortKey
      }
      RETURN url, caption, subjectName, subjectSlug, subjectType, sortKey
      ORDER BY sortKey, subjectName
      LIMIT 200`,
  },
})
