/**
 * Queries of the admin views: ranks, the review list of data imports, a Role's sections for its editor and the links of
 * an event in a proposal preview (the districts and the events that contain it; an Operation and an Incident share
 * one address space, so no label is sent).
 * Editor only; an editor sees drafts too, so none of them filters.
 */

import { ORGANIZATION_NAMES, defineQueries, EVENT_NAMES } from './define.ts'
import { STATE_KIND_LABELS, STATE_LABELS } from '../_lib/entity-state.ts'

const KINDS = Object.keys(STATE_KIND_LABELS)
const linkedLabels = STATE_LABELS.map(l => `'${l}'`).join(', ')

/** One branch per kind: a label cannot be a parameter, so `$kind` picks the branch (the label list is fixed, never input). */
const perKind = (body: (labels: string) => string) =>
  Object.entries(STATE_KIND_LABELS)
    .map(([kind, labels]) => `MATCH (e:${labels} {slug: $slug}) WHERE $kind = '${kind}'\n${body(labels)}`)
    .join('\nUNION ALL\n')

export const adminQueries = defineQueries('admin', {
  // The state of the entity an edit header shows (#373); a node without `state` is published (docs/SCHEMA.md).
  entityState: {
    access: 'editor',
    params: { kind: { enum: KINDS }, slug: 'string' },
    cypher: perKind(() => `RETURN coalesce(e.state, 'published') AS state`),
  },
  // How many published entities link straight to this one: what a visitor stops seeing when it is unpublished (#373).
  entityLinkedFrom: {
    access: 'editor',
    params: { kind: { enum: KINDS }, slug: 'string' },
    cypher: `CALL {
${perKind(() => `MATCH (e)--(m)
WHERE m <> e AND any(l IN labels(m) WHERE l IN [${linkedLabels}]) AND coalesce(m.state, 'published') = 'published'
RETURN count(DISTINCT m) AS linked`)}
}
RETURN sum(linked) AS linked`,
  },
  eventDistricts: {
    access: 'editor',
    params: { slug: 'string' },
    cypher: `
      MATCH (:Operation|Incident {slug: $slug})-[:IN_DISTRICT]->(u:Unit)
      RETURN u.slug AS slug, coalesce(u.canonicalName, u.title) AS name`,
  },
  eventParents: {
    access: 'editor',
    workingNames: EVENT_NAMES,
    params: { slug: 'string' },
    cypher: `
      MATCH (p:Operation|Incident)-[:RELATED_TO {kind: 'contains'}]->(:Operation|Incident {slug: $slug})
      RETURN p.slug AS slug, coalesce(p.codeName, p.canonicalName, p.title) AS name`,
  },
  ranks: {
    access: 'editor',
    params: {},
    cypher: `
      MATCH (r:Rank)
      OPTIONAL MATCH (r)-[:IN]->(b:Organization)
      OPTIONAL MATCH (holder:Person)-[:RANK|HELD_RANK]->(r)
      RETURN r.slug AS slug, r.canonicalName AS name, r.abbreviation AS abbreviation,
             r.tier AS tier, r.countries AS countries,
             b.slug AS branchSlug, count(DISTINCT holder) AS holders`,
  },
  // Branch candidates: top-level organizations (Hæren, RAF, Marinen, …).
  rankBranches: {
    access: 'editor',
    params: {},
    cypher: `
      MATCH (o:Organization)
      WHERE NOT (o)-[:PART_OF]->(:Organization) AND o.slug IS NOT NULL
      RETURN o.slug AS slug, o.canonicalName AS name
      ORDER BY name`,
    workingNames: { ...ORGANIZATION_NAMES, sort: true },
  },
  // Country-code suggestions: every two-letter code already in use.
  countryCodes: {
    access: 'editor',
    params: {},
    cypher: `
      MATCH (n) WHERE n.country IS NOT NULL OR n.countries IS NOT NULL
      UNWIND coalesce(n.countries, [n.country]) AS code
      WITH DISTINCT code WHERE code =~ '[A-Z]{2}'
      RETURN code ORDER BY code`,
  },
  reviewItems: {
    access: 'editor',
    params: {},
    cypher: `
      MATCH (ri:ReviewItem)
      RETURN ri.id           AS id,
             ri.type         AS type,
             ri.status       AS status,
             ri.rawName      AS rawName,
             ri.resolvedSlug AS resolvedSlug,
             ri.operation    AS operation,
             ri.eventSlug    AS eventSlug,
             ri.codename     AS codename,
             ri.confidence   AS confidence,
             ri.createdAt    AS createdAt,
             ri.reviewedAt   AS reviewedAt
      ORDER BY ri.status ASC, ri.operation ASC, ri.rawName ASC`,
  },
  roleSections: {
    access: 'editor',
    params: { key: 'string' },
    cypher: `
      MATCH (:Role {key: $key})-[:HAS_CONTENT]->(d:Description)
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WITH d, from
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WITH d, from,
           collect(CASE WHEN src IS NULL THEN NULL ELSE {
             inline: coalesce(cites.inline, false), sourceId: src.id,
             sourceTitle: src.title, sourceUrl: src.url, sourceAuthor: src.authorFreeText
           } END) AS rawCites
      RETURN coalesce(d.order, 1) AS \`order\`, d.content AS content,
             [x IN rawCites WHERE x IS NOT NULL] AS citations,
             CASE WHEN from IS NULL THEN NULL ELSE {
               id: from.id, title: from.title, url: from.url,
               authorFreeText: from.authorFreeText, license: from.license, attribution: from.attribution
             } END AS sourcedFrom
      ORDER BY \`order\``,
  },
})
