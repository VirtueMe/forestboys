/**
 * Page queries: the cards of a content page (HomeView, AboutView). A Page and its Cards have no draft state; the
 * Sources they cite or show do, and a draft one is left out for a visitor.
 */

import { defineQueries, visible } from './define.ts'

export const pageQueries = defineQueries('page', {
  cards: {
    access: 'public',
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Page {slug: $slug})-[:HAS_CARD]->(c:Card)
      OPTIONAL MATCH (c)-[:HAS_HERO_IMAGE]->(hero:Source)
      WHERE ${visible('hero')}
      OPTIONAL MATCH (c)-[:HAS_CONTENT]->(d:Description)
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WHERE ${visible('from')}
      WITH c, hero, d, from
        ORDER BY coalesce(d.order, 1)
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WHERE ${visible('src')}
      WITH c, hero, d, from,
           collect(CASE WHEN src IS NULL THEN NULL ELSE {
             inline:       coalesce(cites.inline, false),
             sourceId:     src.id,
             sourceTitle:  src.title,
             sourceUrl:    src.url,
             sourceAuthor: src.authorFreeText
           } END) AS rawCites
      WITH c, hero, d, from, [x IN rawCites WHERE x IS NOT NULL] AS citations
      WITH c, hero, collect(CASE WHEN d IS NULL THEN NULL ELSE {
        order:       coalesce(d.order, 1),
        content:     d.content,
        citations:   citations,
        sourcedFrom: CASE WHEN from IS NULL THEN NULL ELSE {
          id:             from.id,
          title:          from.title,
          url:            from.url,
          authorFreeText: from.authorFreeText,
          license:        from.license,
          attribution:    from.attribution
        } END
      } END) AS rawSections
      WITH c, hero, [x IN rawSections WHERE x IS NOT NULL] AS sections
      RETURN c.id AS id, c.order AS order, c.kind AS kind, c.layout AS layout,
             c.title AS title, c.headingLevel AS headingLevel,
             hero.url AS imageUrl, sections
      ORDER BY c.order`,
  },
})
