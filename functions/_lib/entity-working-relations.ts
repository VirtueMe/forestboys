/**
 * An entity's relations and their notes, saved to the working copy (#539, #583). The editors send a whole list, or a whole note:
 * what differs from the published graph becomes ops, and what is as published is no op, so setting something back takes
 * the change out of the copy.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadPageIndex } from './working-refs.ts'
import { edgeKey, noteSha, readNote } from './working-ops.ts'
import { withoutCrew } from './working-crew-ops.ts'
import { findEntity, loadCopy, otherEnd, saveOps, selfRef, type Entity, type Seen, type WorkingFailure } from './entity-working.ts'
import type { WorkingKind } from '../../src/utils/workingCopy.ts'
import type { Actor } from './entity-facade.ts'
import type { RelationList } from '../../src/utils/relationChanges.ts'
import type { BundleOp, NoteName, SetNoteOp } from './bundle-validate.ts'
import { contentToIds, referredKeys, toIds } from '../../src/utils/workingRefs.ts'

interface Group {
  /** The kind whose page holds the list. */
  kind:    WorkingKind
  /** The one kind of event that has the list; both when left out. */
  on?:     'Operation' | 'Incident'
  /** The page's name for the list, where it is not the group's: a place's stays are `stays`, as a person's are. */
  list?:   RelationList
  /** The link leads to the page, not from it: a unit's members. */
  inbound?: boolean
  /** The link has no direction: it is read from both ends. */
  symmetric?: boolean
  /** The editor sets the order of the list, kept as `order` on the link. */
  ordered?: boolean
  /** An ordered list that has no numbers gets them as soon as something is added: the order chosen is then kept. */
  numbered?: boolean
  type:    string
  labels:  string[]
  /** Narrows the targets of the list, as Cypher on `t`. */
  where?:  string
  /** Narrows the links of the list, as Cypher on `r`. */
  edgeWhere?: string
  /** Several links to one target, told apart by their own id. */
  keyed?:  boolean
  /** A link whose far end is changed is a new one: it takes nothing of the old one with it. */
  freshOnMove?: boolean
  fields:  string[]
  /** What a link that is new, or changed, is marked with. */
  created: Record<string, unknown>
  changed: Record<string, unknown>
}

const ADMIN_EDGE = { state: 'verified', sourceRef: 'admin-edit' }
const VERIFIED = { state: 'verified' }
const CONTAINS = { type: 'RELATED_TO', edgeWhere: "r.kind = 'contains'", fields: [], created: { kind: 'contains' }, changed: {} }
/** A link with nothing on it but its ends. */
const BARE = { fields: [], created: {}, changed: {} }

export const RELATION_GROUPS = {
  memberships: { kind: 'person', type: 'MEMBER_OF', labels: ['Unit'], where: "coalesce(t.type, '') <> 'course'", fields: ['role', 'startDate', 'endDate'], created: ADMIN_EDGE, changed: {} },
  attendances: { kind: 'person', type: 'ATTENDED', labels: ['Unit'], where: "t.type = 'course'", fields: ['startDate', 'endDate', 'passed'], created: ADMIN_EDGE, changed: {} },
  operations:  { kind: 'person', type: 'PARTICIPATED_IN', labels: ['Operation'], fields: [], created: ADMIN_EDGE, changed: {} },
  incidents:   { kind: 'person', type: 'INVOLVED_IN', labels: ['Incident'], fields: [], created: ADMIN_EDGE, changed: {} },
  stays:       { kind: 'person', type: 'STATIONED_AT', labels: ['Location', 'Station'], keyed: true, fields: ['role', 'startDate', 'endDate', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  ranks:       { kind: 'person', type: 'HELD_RANK', labels: ['Rank'], keyed: true, fields: ['from', 'to', 'acting', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  rank:        { kind: 'person', type: 'RANK', labels: ['Rank'], fields: [], created: ADMIN_EDGE, changed: {} },
  members:     { kind: 'unit', inbound: true, ordered: true, type: 'MEMBER_OF', labels: ['Person'], fields: ['role', 'startDate', 'endDate'], created: ADMIN_EDGE, changed: {} },
  attendees:   { kind: 'unit', inbound: true, ordered: true, type: 'ATTENDED', labels: ['Person'], fields: ['startDate', 'endDate', 'passed'], created: ADMIN_EDGE, changed: {} },
  locationStays: { kind: 'location', list: 'stays', inbound: true, type: 'STATIONED_AT', labels: ['Person'], keyed: true, fields: ['role', 'startDate', 'endDate', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  stationStays:  { kind: 'station',  list: 'stays', inbound: true, type: 'STATIONED_AT', labels: ['Person'], keyed: true, fields: ['role', 'startDate', 'endDate', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  // A person can serve twice: each stint is a link of its own.
  crew:        { kind: 'transport', inbound: true, type: 'CREW_OF', labels: ['Person'], keyed: true, freshOnMove: true, fields: ['role', 'startDate', 'endDate'], created: ADMIN_EDGE, changed: VERIFIED },
  // A pairing waits in the copy of the page it was made on, as every link, and shows on the other once published.
  equipmentPaired: { kind: 'equipment', list: 'paired', symmetric: true, type: 'PAIRED_WITH', labels: ['EquipmentType'], ...BARE },
  orgUnits:      { kind: 'organization', list: 'units', inbound: true, ordered: true, numbered: true, type: 'PART_OF', labels: ['Unit'], fields: ['role'], created: {}, changed: {} },
  orgOperations: { kind: 'organization', list: 'operations', inbound: true, type: 'ORCHESTRATED_BY', labels: ['Operation'], ...BARE },
  orgIncidents:  { kind: 'organization', list: 'incidents', inbound: true, type: 'ORCHESTRATED_BY', labels: ['Incident'], ...BARE },
  outlinePeople: { kind: 'outline', list: 'people', ordered: true, numbered: true, type: 'MENTIONS', labels: ['Person'], fields: [], created: ADMIN_EDGE, changed: {} },
  eventPeople:        { kind: 'event', on: 'Operation', list: 'people', inbound: true, ordered: true, type: 'PARTICIPATED_IN', labels: ['Person'], fields: [], created: ADMIN_EDGE, changed: {} },
  eventUnits:         { kind: 'event', on: 'Operation', list: 'units', inbound: true, type: 'PARTICIPATED_IN', labels: ['Unit'], ...BARE },
  eventOrganizations: { kind: 'event', on: 'Operation', list: 'organizations', type: 'ORCHESTRATED_BY', labels: ['Organization'], ...BARE },
  eventSubOperations: { kind: 'event', on: 'Operation', list: 'subOperations', labels: ['Operation'], ...CONTAINS },
  eventIncidents:     { kind: 'event', on: 'Operation', list: 'opIncidents', labels: ['Incident'], ...CONTAINS },
  eventFromLocation:  { kind: 'event', on: 'Operation', list: 'fromLocation', type: 'FROM', labels: ['Location'], ...BARE },
  eventToLocation:    { kind: 'event', on: 'Operation', list: 'toLocation', type: 'TO', labels: ['Location'], ...BARE },
  eventFromStation:   { kind: 'event', on: 'Operation', list: 'fromStation', type: 'FROM_STATION', labels: ['Station'], ...BARE },
  eventToStation:     { kind: 'event', on: 'Operation', list: 'toStation', type: 'TO_STATION', labels: ['Station'], ...BARE },
  incidentOrganizations: { kind: 'event', on: 'Incident', list: 'organizations', type: 'ORCHESTRATED_BY', labels: ['Organization'], ...BARE },
  incidentPeople:     { kind: 'event', on: 'Incident', list: 'people', inbound: true, ordered: true, type: 'INVOLVED_IN', labels: ['Person'], fields: [], created: ADMIN_EDGE, changed: {} },
  incidentSubs:       { kind: 'event', on: 'Incident', list: 'subIncidents', labels: ['Incident'], ...CONTAINS },
  incidentOperation:  { kind: 'event', on: 'Incident', list: 'inOperation', inbound: true, labels: ['Operation'], ...CONTAINS },
  incidentAtLocation: { kind: 'event', on: 'Incident', list: 'atLocation', type: 'AT', labels: ['Location'], ...BARE },
  incidentAtStation:  { kind: 'event', on: 'Incident', list: 'atStation', type: 'AT_STATION', labels: ['Station'], ...BARE },
  eventTransport:     { kind: 'event', list: 'transport', ordered: true, type: 'USED', labels: ['Transport'], ...BARE },
} satisfies Record<string, Group>

export type GroupName = keyof typeof RELATION_GROUPS

/** One link as the editor holds it. */
export interface Link {
  label:   string
  slug:    string
  edgeId?: string
  props?:  Record<string, unknown>
}

type EdgeOp = Extract<BundleOp, { op: 'add-edge' | 'remove-edge' }>

interface LiveLink { label: string; slug: string; edgeId: string | null; props: Record<string, unknown>; name: string | null }

// An unset value and an empty list are the same as the graph not holding the property, and so is «not acting». «Not
// passed» is an answer of its own.
const plain = (field: string, v: unknown) =>
  JSON.stringify(v === undefined || (field === 'acting' && v === false) || (Array.isArray(v) && !v.length) ? null : v)

/** The list in the graph; an ordered one in the order the page shows it (functions/_queries/relation.ts). */
export async function liveLinks(env: Neo4jEnv, entity: Entity, name: GroupName): Promise<LiveLink[]> {
  const group: Group = RELATION_GROUPS[name]
  const [a, b] = group.symmetric ? ['-', '-'] : group.inbound ? ['<-', '-'] : ['-', '->']
  return runCypher<LiveLink>(env, `
    MATCH (:${entity.label} {slug: $slug})${a}[r:\`${group.type}\`]${b}(t:${group.labels.join('|')})
    ${group.where || group.edgeWhere ? `WHERE ${[group.where, group.edgeWhere].filter(Boolean).join(' AND ')}` : ''}
    RETURN labels(t)[0] AS label, t.slug AS slug, ${edgeKey(group.type)} AS edgeId, properties(r) AS props, coalesce(t.canonicalName, t.codeName, t.title, t.name) AS name
    ${group.ordered ? 'ORDER BY coalesce(r.order, 999), r.startDate, name' : ''}`, { slug: entity.slug }, 'Read')
}

/** The targets of the list that are there, as `Label:slug`. */
async function there(env: Neo4jEnv, group: Group, links: Link[]): Promise<Set<string>> {
  if (!links.length) return new Set()
  const rows = await runCypher<{ ref: string }>(env, `
    MATCH (t:${group.labels.join('|')}) WHERE t.slug IN $slugs ${group.where ? `AND ${group.where}` : ''}
    RETURN labels(t)[0] + ':' + t.slug AS ref`, { slugs: links.map(l => l.slug) }, 'Read')
  return new Set(rows.map(r => r.ref))
}

/** Whether the op is a link of this list: two lists can share a type, and be told apart by what they lead to. */
export function inGroup(name: GroupName, op: BundleOp, self: string): boolean {
  const group: Group = RELATION_GROUPS[name]
  if ((op.op !== 'add-edge' && op.op !== 'remove-edge') || op.type !== group.type) return false
  if (group.on && !self.startsWith(`${group.on}:`)) return false
  const other = otherEnd(op, self)
  return group.labels.includes(other.slice(0, other.indexOf(':')))
}

const keyOf = (group: Group, ref: string, edgeId: string | null | undefined) => group.keyed ? edgeId ?? ref : ref

/**
 * The `order` of each link sent, by key, when the editor's order is not the published one. A list left in its order keeps
 * what the graph holds, so saving it marks nothing; one added at the end gets the next number, if the list has numbers.
 */
function orders(live: LiveLink[], keys: string[], keyOfLive: (l: LiveLink) => string, numbered = false): Map<string, number | null> {
  const published = live.map(keyOfLive)
  const kept = published.filter(k => keys.includes(k))
  const added = keys.filter(k => !published.includes(k))
  const unnumbered = numbered && added.length > 0 && !live.some(l => typeof l.props.order === 'number')
  if (unnumbered || [...kept, ...added].join('\n') !== keys.join('\n')) return new Map(keys.map((k, i) => [k, i + 1]))
  const held = new Map(live.map(l => [keyOfLive(l), typeof l.props.order === 'number' ? l.props.order : null]))
  const numbers = [...held.values()].filter((n): n is number => n !== null)
  let next = numbers.length ? Math.max(...numbers) : null
  return new Map(keys.map(k => [k, held.has(k) ? held.get(k)! : next === null ? null : ++next]))
}

function edgeOps(group: Group, entity: Entity, live: LiveLink[], links: Link[]): EdgeOp[] {
  const self = `${entity.label}:${entity.slug}`
  const ends = (other: string) => group.inbound ? { from: other, to: self } : { from: self, to: other }
  const liveKey = (l: LiveLink) => keyOf(group, `${l.label}:${l.slug}`, l.edgeId)
  const published = new Map<string, LiveLink[]>()
  for (const l of live) published.set(liveKey(l), [...(published.get(liveKey(l)) ?? []), l])
  const asSent = new Map(links.map(l => [keyOf(group, `${l.label}:${l.slug}`, l.edgeId), l]))
  const fields = group.ordered ? [...group.fields, 'order'] : group.fields
  const order = group.ordered ? orders(live, [...asSent.keys()], liveKey, group.numbered) : null
  const pick = (props: Record<string, unknown>) => Object.fromEntries(fields.map(f => [f, props[f] ?? null]))
  const ids = (edgeId: string | null | undefined) => group.keyed && edgeId ? { edgeId } : {}

  const removed = [...published].flatMap(([key, [l]]): EdgeOp[] => asSent.has(key) ? []
    : [{ op: 'remove-edge', type: group.type, ...ends(`${l.label}:${l.slug}`), ...ids(l.edgeId), was: pick(l.props) }])

  const added = [...asSent].flatMap(([key, link]): EdgeOp[] => {
    const to = `${link.label}:${link.slug}`
    const held = published.get(key)
    const sent = pick({ ...link.props, ...(order ? { order: order.get(key) } : {}) })
    const unchanged = held?.some(l => `${l.label}:${l.slug}` === to && fields.every(f => plain(f, l.props[f]) === plain(f, sent[f])))
    if (unchanged) return []
    return [{
      op: 'add-edge', type: group.type, ...ends(to), ...ids(link.edgeId),
      props: { ...sent, ...(held ? group.changed : group.created) },
      was: held ? pick(held[0].props) : null,
    }]
  })
  // Removals first: the known rank is one link, taken away before the next is made.
  return [...removed, ...added]
}

const opKey = (op: EdgeOp, self: string) => op.edgeId ?? otherEnd(op, self)

/**
 * The waiting notes on links with an id, after their list has been saved: a note whose link is gone goes with it, and on a
 * place's page, where a note names its person, it follows a stay to the person it is now of.
 */
async function notesFollow(env: Neo4jEnv, group: Group, ops: BundleOp[], links: Link[]): Promise<BundleOp[]> {
  const kind = group.type === 'STATIONED_AT' ? 'stay' : group.type === 'HELD_RANK' ? 'rank' : null
  if (!kind) return ops
  const out: BundleOp[] = []
  for (const op of ops) {
    if (op.op !== 'set-note' || op.note !== kind) { out.push(op); continue }
    const link = links.find(l => l.edgeId === op.target)
    if (!link) continue
    if (!op.owner) { out.push(op); continue }
    const [person] = await runCypher<{ id: string }>(env, `MATCH (p:Person {slug: $slug}) RETURN p.id AS id`, { slug: link.slug }, 'Read')
    const owner = `Person:${person.id}`
    if (owner === op.owner) { out.push(op); continue }
    // Made from the new person's own note of this stay, which publishing checks it against.
    const live = await readNote(env, link.slug, kind, op.target)
    const ix = await loadPageIndex(env, referredKeys([], live.map(s => s.content)))
    out.push({ ...op, owner, expectedSha: await noteSha(live.map(s => ({ ...s, content: contentToIds(s.content, ix) }))) })
  }
  return out
}

/** A person or a transport taken off an event takes the waiting crew places with it, as publishing does in the graph. */
function crewFollows(name: GroupName, ops: BundleOp[], self: string): Promise<BundleOp[]> {
  if (name !== 'eventPeople' && name !== 'incidentPeople' && name !== 'eventTransport') return Promise.resolve(ops)
  return withoutCrew(ops, new Set(ops.flatMap(o => o.op === 'remove-edge' && inGroup(name, o, self) ? [otherEnd(o, self)] : [])))
}

/** Save one of the lists. Returns the link ids in the order sent, for the lists that have them. */
export async function saveRelations(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, name: GroupName, sent: Link[],
): Promise<{ etag: string; ids: string[] } | WorkingFailure> {
  const group: Group = RELATION_GROUPS[name]
  if (group.on && group.on !== entity.label) return { error: `Finnes ikke: ${group.on}:${entity.slug}`, status: 404 }
  const live = await liveLinks(env, entity, name)
  const self = selfRef(entity)
  const known = await there(env, group, sent)
  let ids: string[] = []

  const out = await saveOps(bucket, entity, etag, actor, async (copy) => {
    const held = new Map(copy.ops.flatMap(o => inGroup(name, o, self) ? [[opKey(o as EdgeOp, self), o as EdgeOp] as const] : []))
    // An id the page has not been given by us is not taken over: it could be another person's link.
    const mine = new Set([...live.map(l => l.edgeId), ...[...held.values()].map(o => o.edgeId)])
    const movedAway = new Set(!group.freshOnMove ? [] : live.flatMap(l =>
      sent.some(s => s.edgeId === l.edgeId && s.slug !== l.slug) ? [l.edgeId] : []))
    const links = sent.filter(l => known.has(`${l.label}:${l.slug}`) && !(l.label === entity.label && l.slug === entity.slug)).map(l => group.keyed
      ? { ...l, edgeId: l.edgeId && mine.has(l.edgeId) && !movedAway.has(l.edgeId) ? l.edgeId : crypto.randomUUID() }
      : { ...l, edgeId: undefined })
    ids = links.flatMap(l => l.edgeId ? [l.edgeId] : [])

    const draft = edgeOps(group, entity, live, links)
    const translated = toIds(draft, await loadPageIndex(env, referredKeys(draft)))
    if (translated.missing.length) throw new Error(`Mangler side-id: ${translated.missing.join(', ')}`)
    const ops = (translated.value as EdgeOp[]).map(op => {
      // What it was stays what it was at the first save: it is what publish checks the graph against.
      const before = held.get(opKey(op, self))
      return before && before.was !== undefined ? { ...op, was: before.was } : op
    })
    const rest = copy.ops.filter(o => !inGroup(name, o, self))
    return { ops: await crewFollows(name, [...await notesFollow(env, group, rest, links), ...ops], self) }
  })
  return 'error' in out ? out : { etag: out.etag, ids }
}

export interface NoteSectionSave {
  order:          number
  content:        string
  citations?:     { inline: boolean; sourceId: string }[]
  sourcedFromId?: string | null
}

/** The slug of the person a stay is of: the one in the place's copy (a new or moved stay), else the graph's. */
export async function stayOwner(env: Neo4jEnv, bucket: R2Bucket, place: Entity, stayId: string): Promise<string | null> {
  const { copy } = await loadCopy(bucket, place)
  const held = copy.ops.find((o): o is EdgeOp => o.op === 'add-edge' && o.edgeId === stayId)
  const [row] = await runCypher<{ slug: string }>(env, held
    ? `MATCH (p:Person {id: $key}) RETURN p.slug AS slug`
    : `MATCH (p:Person)-[:STATIONED_AT {id: $key}]->() RETURN p.slug AS slug`,
    { key: held ? held.from.slice(held.from.indexOf(':') + 1) : stayId }, 'Read')
  return row?.slug ?? null
}

/** Whether there is something to write a note about: the page, or the link, in the graph or in the copy. */
async function noteTarget(env: Neo4jEnv, bucket: R2Bucket, entity: Entity, note: NoteName, target: string): Promise<boolean> {
  if (note !== 'stay' && note !== 'rank') {
    const [label, slug] = [target.slice(0, target.indexOf(':')), target.slice(target.indexOf(':') + 1)]
    const rows = await runCypher(env, `MATCH (t:\`${label}\` {slug: $slug}) RETURN t.slug AS slug`, { slug }, 'Read')
    return rows.length > 0
  }
  const { type } = RELATION_GROUPS[note === 'stay' ? 'stays' : 'ranks']
  // By the link's id alone: the note may be saved on the page of the place the stay is at.
  const rows = await runCypher(env, `MATCH (:Person)-[r:\`${type}\` {id: $target}]->() RETURN r.id AS id`, { target }, 'Read')
  if (rows.length) return true
  const { copy } = await loadCopy(bucket, entity)
  return copy.ops.some(o => o.op === 'add-edge' && o.type === type && o.edgeId === target)
}

/**
 * Save the whole note on one relation; an empty list takes it away. `target`: `Label:slug`, or the link's id. A note
 * belongs to a person: on a unit's or a place's page, `owner` is whose it is.
 */
export async function saveNote(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor,
  note: NoteName, target: string, sections: NoteSectionSave[], owner?: string,
): Promise<{ etag: string } | WorkingFailure> {
  if (owner && !await findEntity(env, 'person', owner)) return { error: `Finnes ikke: Person:${owner}`, status: 404 }
  if (sections.length && !await noteTarget(env, bucket, entity, note, target)) {
    return { error: `Finnes ikke: ${target}`, status: 404 }
  }
  const live = await readNote(env, owner ?? entity.slug, note, target)
  const sent = sections.map(s => ({ order: s.order, content: s.content, citations: s.citations ?? [], sourcedFromId: s.sourcedFromId ?? null }))
  const draft: SetNoteOp = { op: 'set-note', note, target, ...(owner ? { owner: `Person:${owner}` } : {}), sections: sent, expectedSha: '' }
  const ix = await loadPageIndex(env, referredKeys([draft], live.map(s => s.content)))
  const published = live.map(s => ({ ...s, content: contentToIds(s.content, ix) }))
  const translated = toIds([draft], ix)
  if (translated.missing.length) throw new Error(`Mangler side-id: ${translated.missing.join(', ')}`)
  const op = translated.value[0] as SetNoteOp

  const [now, next] = await Promise.all([noteSha(published), noteSha(op.sections)])
  const out = await saveOps(bucket, entity, etag, actor, (copy) => {
    const mine = (o: BundleOp): o is SetNoteOp => o.op === 'set-note' && o.note === note && o.target === op.target && o.owner === op.owner
    const before = copy.ops.find(mine)
    const rest = copy.ops.filter(o => !mine(o))
    return Promise.resolve({ ops: now === next ? rest : [...rest, { ...op, expectedSha: before?.expectedSha ?? now }] })
  })
  return 'error' in out ? out : { etag: out.etag }
}
