/**
 * Relation queries: the lists a detail page shows for the links of an entity (people of an event, units of an
 * organization, the stays of a person, …) and that the editors on those pages start from (`RelationStrategy.fetchEntries`).
 * They are public: the same query serves a visitor and an editor, and a draft entity, a draft cited Source or a link
 * to a draft is left out for a visitor (`visible()`). The pickers an editor chooses from are `picker.ts`.
 *
 * The edge, the note edge and the label of each list are written here, never sent by a request: one query per list.
 */

import { CREW_NAMES, PLACE_TARGET_NAMES, TARGET_NAMES, UNIT_TARGET_NAMES, defineQueries, visible, type QueryDef, EVENT_TARGET_NAMES, TRANSPORT_TARGET_NAMES, EQUIPMENT_TARGET_NAMES, ORGANIZATION_TARGET_NAMES } from './define.ts'

const slug = { slug: 'string' } as const

function entries(cypher: string): QueryDef {
  return { access: 'public', params: slug, cypher }
}

/**
 * The note of an edge, with its citations and the Source it is taken from, from the OPTIONAL MATCH of the Description
 * (`noteMatch` binds `d`) to one row per `group`, holding `rawSections`. `carry` is every variable the rest of the query
 * still needs; `group` is the ones a row is made of. A cited Source or the sourced-from Source that is a draft is left out.
 */
function withNotes(opts: { noteMatch: string; carry: string; group: string }): string {
  const { noteMatch, carry, group } = opts
  return `
      OPTIONAL MATCH ${noteMatch}
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WHERE ${visible('from')}
      WITH ${carry}, d, from
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WHERE ${visible('src')}
      WITH ${carry}, d, from,
           collect(CASE WHEN src IS NULL THEN NULL ELSE {
             inline:       coalesce(cites.inline, false),
             sourceId:     src.id,
             sourceTitle:  src.title,
             sourceUrl:    src.url,
             sourceAuthor: src.authorFreeText
           } END) AS rawCites
      WITH ${carry},
           CASE WHEN d IS NULL THEN NULL ELSE {
             order:     coalesce(d.order, 1),
             content:   d.content,
             citations: [x IN rawCites WHERE x IS NOT NULL],
             sourcedFrom: CASE WHEN from IS NULL THEN NULL ELSE {
               id:             from.id,
               title:          from.title,
               url:            from.url,
               authorFreeText: from.authorFreeText,
               license:        from.license,
               attribution:    from.attribution
             } END
           } END AS section
      WITH ${group}, collect(section) AS rawSections`
}

const SECTIONS = '[x IN rawSections WHERE x IS NOT NULL] AS sections'

/** A person's units with a note per edge (membership, course attendance). */
function personUnits(opts: { edge: string; noteEdge: string; unitWhere: string; field: string }): QueryDef {
  return { workingNames: UNIT_TARGET_NAMES, ...entries(`
      MATCH (p:Person {slug: $slug})-[m:${opts.edge}]->(u:Unit)
      WHERE ${opts.unitWhere} AND ${visible('p')} AND ${visible('u')}
      ${withNotes({ noteMatch: `(p)-[:${opts.noteEdge}]->(d:Description)-[:ABOUT_UNIT]->(u)`, carry: 'p, m, u', group: 'u, m' })}
      RETURN u.slug AS targetSlug, u.canonicalName AS targetName,
             m.startDate AS startDate, m.endDate AS endDate, m.${opts.field} AS ${opts.field},
             ${SECTIONS}
      ORDER BY m.startDate, targetName`) }
}

/** The people of a unit or a course, in the order an editor set (#355); the ones without an order by date and name. */
function unitPeople(opts: { edge: string; noteEdge: string; field: string }): QueryDef {
  return { workingNames: TARGET_NAMES, ...entries(`
      MATCH (p:Person)-[m:${opts.edge}]->(u:Unit {slug: $slug})
      WHERE ${visible('p')} AND ${visible('u')}
      ${withNotes({ noteMatch: `(p)-[:${opts.noteEdge}]->(d:Description)-[:ABOUT_UNIT]->(u)`, carry: 'p, m, u', group: 'p, m' })}
      RETURN p.slug AS targetSlug, p.canonicalName AS targetName,
             m.${opts.field} AS ${opts.field}, m.startDate AS startDate, m.endDate AS endDate,
             ${SECTIONS}
      ORDER BY coalesce(m.order, 999), m.startDate, targetName`) }
}

/** A person's link to an event, with the person's own note about it. */
function personEvent(opts: { edge: string; label: string; noteEdge: string; aboutEdge: string; name: string; start: string; end: string; order: string }): QueryDef {
  return { workingNames: EVENT_TARGET_NAMES, ...entries(`
      MATCH (p:Person {slug: $slug})-[:${opts.edge}]->(i:${opts.label})
      WHERE ${visible('p')} AND ${visible('i')}
      ${withNotes({ noteMatch: `(p)-[:${opts.noteEdge}]->(d:Description)-[:${opts.aboutEdge}]->(i)`, carry: 'p, i', group: 'i' })}
      RETURN i.slug AS targetSlug, i.${opts.name} AS targetName,
             ${opts.start} AS startDate, ${opts.end} AS endDate,
             ${SECTIONS}
      ORDER BY ${opts.order}`) }
}

/** The people of an event, in the order an editor set (r.order), with each person's own note about the event. */
function eventPersons(opts: { edge: string; label: string; noteEdge: string; aboutEdge: string }): QueryDef {
  return { workingNames: TARGET_NAMES, ...entries(`
      MATCH (p:Person)-[r:${opts.edge}]->(i:${opts.label} {slug: $slug})
      WHERE ${visible('p')} AND ${visible('i')}
      WITH p, i, r.order AS pos
      ${withNotes({ noteMatch: `(p)-[:${opts.noteEdge}]->(d:Description)-[:${opts.aboutEdge}]->(i)`, carry: 'p, i, pos', group: 'p, pos' })}
      RETURN p.slug AS targetSlug, p.canonicalName AS targetName,
             ${SECTIONS}
      ORDER BY coalesce(pos, 999), targetName`) }
}

/** Several edges to one target, each with its own id and note (stays, rank history). `returns` adds the entry's fields. */
function edgeEntries(opts: { match: string; where: string; noteEdge: string; keyProp: string; returns: string }): QueryDef {
  return entries(`
      MATCH ${opts.match}
      WHERE ${opts.where}
      ${withNotes({ noteMatch: `(p)-[:${opts.noteEdge}]->(d:Description {${opts.keyProp}: r.id})`, carry: 'p, r, t', group: 'p, r, t' })}
      RETURN r.id AS edgeId, r.state AS state, coalesce(r.sourceRefs, []) AS sourceRefs, ${opts.returns},
             ${SECTIONS}
      ORDER BY startDate, targetName`)
}

/** A plain link list: no dates, no note. `match` binds the parent and the target `t`; both must be visible. */
function plain(match: string, parent: string, returnClause: string, order: string, limit = ''): QueryDef {
  return entries(`
      MATCH ${match}
      WHERE ${visible(parent)} AND ${visible('t')}
      RETURN ${returnClause}
      ORDER BY ${order}${limit}`)
}

/** The single place of an Operation or Incident (0..1): the edge is fixed by the query. */
function place(label: string, edge: string, target: 'Location' | 'Station'): QueryDef {
  return { workingNames: { ...TARGET_NAMES, kind: target === 'Station' ? 'station' : 'location' }, ...entries(`
      MATCH (e:${label} {slug: $slug})-[:${edge}]->(t:${target})
      WHERE ${visible('e')} AND ${visible('t')}
      RETURN t.slug AS targetSlug, coalesce(t.canonicalName, t.title) AS targetName
      LIMIT 1`) }
}

const STAY_FIELDS = 'r.role AS role, r.startDate AS startDate, r.endDate AS endDate'

export const relationQueries = defineQueries('relation', {
  // ── From a person ──────────────────────────────────────────────
  personMemberships: personUnits({ edge: 'MEMBER_OF', noteEdge: 'HAS_MEMBERSHIP_NOTE', unitWhere: "coalesce(u.type, '') <> 'course'", field: 'role' }),
  personAttendances: personUnits({ edge: 'ATTENDED', noteEdge: 'HAS_ATTENDANCE_NOTE', unitWhere: "u.type = 'course'", field: 'passed' }),
  personIncidents: personEvent({
    edge: 'INVOLVED_IN', label: 'Incident', noteEdge: 'HAS_INCIDENT_NOTE', aboutEdge: 'ABOUT_INCIDENT',
    name: 'title', start: 'i.date', end: 'NULL', order: 'startDate IS NULL, startDate, targetName',
  }),
  personOperations: personEvent({
    edge: 'PARTICIPATED_IN', label: 'Operation', noteEdge: 'HAS_OPERATION_NOTE', aboutEdge: 'ABOUT_OPERATION',
    name: 'codeName', start: 'coalesce(i.date, i.startDate)', end: 'i.endDate',
    order: 'coalesce(startDate, endDate) IS NULL, coalesce(startDate, endDate), targetName',
  }),
  // Location and Station share some slugs, so a place's slug is `<kind>:<slug>` on the person's side.
  personStays: { workingNames: PLACE_TARGET_NAMES, ...edgeEntries({
    match: '(p:Person {slug: $slug})-[r:STATIONED_AT]->(t)',
    where: `${visible('p')} AND ${visible('t')}`,
    noteEdge: 'HAS_STATIONED_NOTE', keyProp: 'stayId',
    returns: `CASE WHEN t:Station THEN 'station:' ELSE 'location:' END + t.slug AS targetSlug,
             coalesce(t.canonicalName, t.title) AS targetName, ${STAY_FIELDS}`,
  }) },
  // The rank history: `(:Person)-[:HELD_RANK {id, from, to, acting}]->(:Rank)`. A Rank has no state of its own.
  personRanks: edgeEntries({
    match: '(p:Person {slug: $slug})-[r:HELD_RANK]->(t:Rank)',
    where: visible('p'),
    noteEdge: 'HAS_RANK_NOTE', keyProp: 'rankEntryId',
    returns: `t.slug AS targetSlug, t.canonicalName AS targetName, t.tier AS tier,
             r.from AS startDate, r.to AS endDate, coalesce(r.acting, false) AS acting`,
  }),

  // ── From a unit, a course or an organization ───────────────────
  unitMembers: unitPeople({ edge: 'MEMBER_OF', noteEdge: 'HAS_MEMBERSHIP_NOTE', field: 'role' }),
  unitAttendees: unitPeople({ edge: 'ATTENDED', noteEdge: 'HAS_ATTENDANCE_NOTE', field: 'passed' }),
  // The organization's units, in the order the editor set (#355): the position wins.
  organizationUnits: { workingNames: UNIT_TARGET_NAMES, ...entries(`
      MATCH (u:Unit)-[r:PART_OF]->(o:Organization {slug: $slug})
      WHERE ${visible('u')} AND ${visible('o')}
      ${withNotes({ noteMatch: '(o)-[:HAS_MEMBER_UNIT_NOTE]->(d:Description)-[:ABOUT_UNIT]->(u)', carry: 'o, u, r', group: 'u, r' })}
      RETURN u.slug          AS targetSlug,
             u.canonicalName AS targetName,
             r.role          AS role,
             r.order         AS \`order\`,
             ${SECTIONS}
      ORDER BY coalesce(r.order, 999), targetName`) },
  organizationOperations: { workingNames: EVENT_TARGET_NAMES, ...plain(
    '(op:Operation)-[:ORCHESTRATED_BY]->(t:Organization {slug: $slug})', 't',
    'op.slug AS targetSlug, op.codeName AS targetName, coalesce(op.date, op.startDate) AS startDate, op.endDate AS endDate',
    'coalesce(startDate, endDate) IS NULL, coalesce(startDate, endDate), targetName',
  ) },
  organizationIncidents: { workingNames: EVENT_TARGET_NAMES, ...plain(
    '(i:Incident)-[:ORCHESTRATED_BY]->(t:Organization {slug: $slug})', 't',
    'i.slug AS targetSlug, i.title AS targetName, i.date AS date',
    'date IS NULL, date, targetName',
  ) },

  // ── From an event ──────────────────────────────────────────────
  operationPersons: eventPersons({ edge: 'PARTICIPATED_IN', label: 'Operation', noteEdge: 'HAS_OPERATION_NOTE', aboutEdge: 'ABOUT_OPERATION' }),
  incidentPersons: eventPersons({ edge: 'INVOLVED_IN', label: 'Incident', noteEdge: 'HAS_INCIDENT_NOTE', aboutEdge: 'ABOUT_INCIDENT' }),
  subIncidents: { workingNames: { ...EVENT_TARGET_NAMES, sort: true }, ...plain(
    "(parent:Incident {slug: $slug})-[:RELATED_TO {kind: 'contains'}]->(t:Incident)", 'parent',
    't.slug AS targetSlug, t.title AS targetName', 'targetName') },
  subOperations: { workingNames: { ...EVENT_TARGET_NAMES, sort: true }, ...plain(
    "(parent:Operation {slug: $slug})-[:RELATED_TO {kind: 'contains'}]->(t:Operation)", 'parent',
    't.slug AS targetSlug, t.codeName AS targetName', 'targetName') },
  operationIncidents: { workingNames: { ...EVENT_TARGET_NAMES, date: 'date' }, ...plain(
    "(op:Operation {slug: $slug})-[:RELATED_TO {kind: 'contains'}]->(t:Incident)", 'op',
    "t.slug AS targetSlug, t.title + CASE WHEN t.date IS NOT NULL THEN ' · ' + t.date ELSE '' END AS targetName, t.date AS date",
    't.date, targetName') },
  // The (single) Operation that contains this Incident.
  incidentOperation: { workingNames: EVENT_TARGET_NAMES, ...plain(
    "(t:Operation)-[:RELATED_TO {kind: 'contains'}]->(i:Incident {slug: $slug})", 'i',
    't.slug AS targetSlug, t.codeName AS targetName', 'targetName', '\n      LIMIT 1') },
  operationOrganizations: { workingNames: { ...ORGANIZATION_TARGET_NAMES, sort: true }, ...plain(
    '(op:Operation {slug: $slug})-[:ORCHESTRATED_BY]->(t:Organization)', 'op',
    't.slug AS targetSlug, t.canonicalName AS targetName', 'targetName') },
  operationUnits: { workingNames: { ...UNIT_TARGET_NAMES, sort: true }, ...plain(
    '(t:Unit)-[:PARTICIPATED_IN]->(op:Operation {slug: $slug})', 'op',
    't.slug AS targetSlug, t.canonicalName AS targetName', 'targetName') },
  operationFromLocation: place('Operation', 'FROM', 'Location'),
  operationToLocation: place('Operation', 'TO', 'Location'),
  operationFromStation: place('Operation', 'FROM_STATION', 'Station'),
  operationToStation: place('Operation', 'TO_STATION', 'Station'),
  incidentAtLocation: place('Incident', 'AT', 'Location'),
  incidentAtStation: place('Incident', 'AT_STATION', 'Station'),
  // The transport an event used, in the order the editor set (#398); the ones without an order follow, by name.
  eventTransport: { workingNames: TRANSPORT_TARGET_NAMES, ...entries(`
      MATCH (e:Operation|Incident {slug: $slug})-[r:USED]->(t:Transport)
      WHERE ${visible('e')} AND ${visible('t')}
      WITH t, min(coalesce(r.order, 999)) AS pos
      RETURN t.slug AS targetSlug, coalesce(t.canonicalName, t.name) AS targetName
      ORDER BY pos, targetName`) },
  // Who served on each of those transports during the event (CrewAssignment nodes have no state of their own).
  eventCrew: { workingNames: CREW_NAMES, ...entries(`
      MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ON_EVENT]->(e {slug: $slug}), (a)-[:ABOARD]->(t:Transport)
      WHERE (e:Operation OR e:Incident) AND (e)-[:USED]->(t) AND (p)-[:PARTICIPATED_IN|INVOLVED_IN]->(e)
        AND ${visible('p')} AND ${visible('e')} AND ${visible('t')}
      RETURN t.slug AS transportSlug, a.id AS id, p.slug AS personSlug, p.canonicalName AS personName, a.role AS role
      ORDER BY coalesce(a.order, 999), personName`) },

  // ── Other pages ────────────────────────────────────────────────
  outlineMentions: { workingNames: TARGET_NAMES, ...plain(
    '(o:Outline {slug: $slug})-[r:MENTIONS]->(t:Person)', 'o',
    't.slug AS targetSlug, t.canonicalName AS targetName', 'coalesce(r.order, 999), targetName') },
  // Symmetric: read in both directions, saved as one outgoing edge per pair.
  equipmentPaired: { workingNames: { ...EQUIPMENT_TARGET_NAMES, sort: true }, ...entries(`
      MATCH (e:EquipmentType {slug: $slug})-[:PAIRED_WITH]-(t:EquipmentType)
      WHERE ${visible('e')} AND ${visible('t')}
      RETURN DISTINCT t.slug AS targetSlug, trim(t.canonicalName) AS targetName
      ORDER BY targetName`) },
  transportCrew: { workingNames: TARGET_NAMES, ...entries(`
      MATCH (p:Person)-[r:CREW_OF]->(t:Transport {slug: $slug})
      WHERE p.slug IS NOT NULL AND ${visible('p')} AND ${visible('t')}
      RETURN coalesce(r.id, elementId(r)) AS edgeId, p.slug AS targetSlug, p.canonicalName AS targetName,
             r.role AS role, r.startDate AS startDate, r.endDate AS endDate
      ORDER BY role, startDate, targetName`) },
  locationStays: { workingNames: TARGET_NAMES, ...edgeEntries({
    match: '(p:Person)-[r:STATIONED_AT]->(t:Location {slug: $slug})',
    where: `${visible('p')} AND ${visible('t')}`,
    noteEdge: 'HAS_STATIONED_NOTE', keyProp: 'stayId',
    returns: `p.slug AS targetSlug, p.canonicalName AS targetName, ${STAY_FIELDS}`,
  }) },
  stationStays: { workingNames: TARGET_NAMES, ...edgeEntries({
    match: '(p:Person)-[r:STATIONED_AT]->(t:Station {slug: $slug})',
    where: `${visible('p')} AND ${visible('t')}`,
    noteEdge: 'HAS_STATIONED_NOTE', keyProp: 'stayId',
    returns: `p.slug AS targetSlug, p.canonicalName AS targetName, ${STAY_FIELDS}`,
  }) },
})
