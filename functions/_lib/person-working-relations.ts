/**
 * A Person's relations and their notes, saved to the working copy (#539). The editors send a whole list, or a whole note:
 * what differs from the published graph becomes ops, and what is as published is no op, so setting something back takes
 * the change out of the copy.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadPageIndex } from './working-refs.ts'
import { noteSha, readNote } from './working-ops.ts'
import { loadCopy, savePersonOps, type Person, type WorkingFailure } from './person-working.ts'
import type { Actor } from './entity-facade.ts'
import type { BundleOp, NoteName, SetNoteOp } from './bundle-validate.ts'
import { contentToIds, referredKeys, toIds } from '../../src/utils/workingRefs.ts'

interface Group {
  type:    string
  labels:  string[]
  /** Narrows the targets of the list, as Cypher on `t`. */
  where?:  string
  /** Several links to one target, told apart by their own id. */
  keyed?:  boolean
  fields:  string[]
  /** What a link that is new, or changed, is marked with. */
  created: Record<string, unknown>
  changed: Record<string, unknown>
}

const ADMIN_EDGE = { state: 'verified', sourceRef: 'admin-edit' }
const VERIFIED = { state: 'verified' }

export const RELATION_GROUPS = {
  memberships: { type: 'MEMBER_OF', labels: ['Unit'], where: "coalesce(t.type, '') <> 'course'", fields: ['role', 'startDate', 'endDate'], created: ADMIN_EDGE, changed: {} },
  attendances: { type: 'ATTENDED', labels: ['Unit'], where: "t.type = 'course'", fields: ['startDate', 'endDate', 'passed'], created: ADMIN_EDGE, changed: {} },
  operations:  { type: 'PARTICIPATED_IN', labels: ['Operation'], fields: [], created: ADMIN_EDGE, changed: {} },
  incidents:   { type: 'INVOLVED_IN', labels: ['Incident'], fields: [], created: ADMIN_EDGE, changed: {} },
  stays:       { type: 'STATIONED_AT', labels: ['Location', 'Station'], keyed: true, fields: ['role', 'startDate', 'endDate', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  ranks:       { type: 'HELD_RANK', labels: ['Rank'], keyed: true, fields: ['from', 'to', 'acting', 'sourceRefs'], created: VERIFIED, changed: VERIFIED },
  rank:        { type: 'RANK', labels: ['Rank'], fields: [], created: ADMIN_EDGE, changed: {} },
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

interface LiveLink { label: string; slug: string; edgeId: string | null; props: Record<string, unknown> }

// An unset value and an empty list are the same as the graph not holding the property, and so is «not acting». «Not
// passed» is an answer of its own.
const plain = (field: string, v: unknown) =>
  JSON.stringify(v === undefined || (field === 'acting' && v === false) || (Array.isArray(v) && !v.length) ? null : v)

async function liveLinks(env: Neo4jEnv, slug: string, group: Group): Promise<LiveLink[]> {
  const rows = await runCypher<LiveLink>(env, `
    MATCH (:Person {slug: $slug})-[r:\`${group.type}\`]->(t:${group.labels.join('|')})
    ${group.where ? `WHERE ${group.where}` : ''}
    RETURN labels(t)[0] AS label, t.slug AS slug, r.id AS edgeId, properties(r) AS props`, { slug }, 'Read')
  return rows
}

/** The targets of the list that are there, as `Label:slug`. */
async function there(env: Neo4jEnv, group: Group, links: Link[]): Promise<Set<string>> {
  if (!links.length) return new Set()
  const rows = await runCypher<{ ref: string }>(env, `
    MATCH (t:${group.labels.join('|')}) WHERE t.slug IN $slugs ${group.where ? `AND ${group.where}` : ''}
    RETURN labels(t)[0] + ':' + t.slug AS ref`, { slugs: links.map(l => l.slug) }, 'Read')
  return new Set(rows.map(r => r.ref))
}

const keyOf = (group: Group, ref: string, edgeId: string | null | undefined) => group.keyed ? edgeId ?? ref : ref

function edgeOps(group: Group, person: Person, live: LiveLink[], links: Link[]): EdgeOp[] {
  const from = `Person:${person.slug}`
  const published = new Map<string, LiveLink[]>()
  for (const l of live) {
    const key = keyOf(group, `${l.label}:${l.slug}`, l.edgeId)
    published.set(key, [...(published.get(key) ?? []), l])
  }
  const asSent = new Map(links.map(l => [keyOf(group, `${l.label}:${l.slug}`, l.edgeId), l]))
  const pick = (props: Record<string, unknown>) => Object.fromEntries(group.fields.map(f => [f, props[f] ?? null]))
  const ids = (edgeId: string | null | undefined) => group.keyed && edgeId ? { edgeId } : {}

  const removed = [...published].flatMap(([key, [l]]): EdgeOp[] => asSent.has(key) ? []
    : [{ op: 'remove-edge', type: group.type, from, to: `${l.label}:${l.slug}`, ...ids(l.edgeId), was: pick(l.props) }])

  const added = [...asSent].flatMap(([key, link]): EdgeOp[] => {
    const to = `${link.label}:${link.slug}`
    const held = published.get(key)
    const sent = pick(link.props ?? {})
    const unchanged = held?.some(l => `${l.label}:${l.slug}` === to && group.fields.every(f => plain(f, l.props[f]) === plain(f, sent[f])))
    if (unchanged) return []
    return [{
      op: 'add-edge', type: group.type, from, to, ...ids(link.edgeId),
      props: { ...sent, ...(held ? group.changed : group.created) },
      was: held ? pick(held[0].props) : null,
    }]
  })
  // Removals first: the known rank is one link, taken away before the next is made.
  return [...removed, ...added]
}

const opKey = (op: EdgeOp) => op.edgeId ?? op.to

/** Save one of the lists. Returns the link ids in the order sent, for the lists that have them. */
export async function saveRelations(
  env: Neo4jEnv, bucket: R2Bucket, person: Person, etag: string | null, actor: Actor, name: GroupName, sent: Link[],
): Promise<{ etag: string; ids: string[] } | WorkingFailure> {
  const group: Group = RELATION_GROUPS[name]
  const live = await liveLinks(env, person.slug, group)
  const known = await there(env, group, sent)
  let ids: string[] = []

  const out = await savePersonOps(bucket, person, etag, actor, async (copy) => {
    const held = new Map(copy.ops.flatMap(o =>
      (o.op === 'add-edge' || o.op === 'remove-edge') && o.type === group.type ? [[opKey(o), o] as const] : []))
    // An id the page has not been given by us is not taken over: it could be another person's link.
    const mine = new Set([...live.map(l => l.edgeId), ...[...held.values()].map(o => o.edgeId)])
    const links = sent.filter(l => known.has(`${l.label}:${l.slug}`)).map(l => group.keyed
      ? { ...l, edgeId: l.edgeId && mine.has(l.edgeId) ? l.edgeId : crypto.randomUUID() }
      : { ...l, edgeId: undefined })
    ids = links.flatMap(l => l.edgeId ? [l.edgeId] : [])

    const draft = edgeOps(group, person, live, links)
    const translated = toIds(draft, await loadPageIndex(env, referredKeys(draft)))
    if (translated.missing.length) throw new Error(`Mangler side-id: ${translated.missing.join(', ')}`)
    const ops = (translated.value as EdgeOp[]).map(op => {
      // What it was stays what it was at the first save: it is what publish checks the graph against.
      const before = held.get(opKey(op))
      return before && before.was !== undefined ? { ...op, was: before.was } : op
    })
    return { ops: [...copy.ops.filter(o => !((o.op === 'add-edge' || o.op === 'remove-edge') && o.type === group.type)), ...ops] }
  })
  return 'error' in out ? out : { etag: out.etag, ids }
}

export interface NoteSectionSave {
  order:          number
  content:        string
  citations?:     { inline: boolean; sourceId: string }[]
  sourcedFromId?: string | null
}

/** Whether there is something to write a note about: the page, or the link, in the graph or in the copy. */
async function noteTarget(env: Neo4jEnv, bucket: R2Bucket, person: Person, note: NoteName, target: string): Promise<boolean> {
  if (note !== 'stay' && note !== 'rank') {
    const [label, slug] = [target.slice(0, target.indexOf(':')), target.slice(target.indexOf(':') + 1)]
    const rows = await runCypher(env, `MATCH (t:\`${label}\` {slug: $slug}) RETURN t.slug AS slug`, { slug }, 'Read')
    return rows.length > 0
  }
  const { type } = RELATION_GROUPS[note === 'stay' ? 'stays' : 'ranks']
  const rows = await runCypher(env, `MATCH (:Person {slug: $slug})-[r:\`${type}\` {id: $target}]->() RETURN r.id AS id`, { slug: person.slug, target }, 'Read')
  if (rows.length) return true
  const { copy } = await loadCopy(bucket, person)
  return copy.ops.some(o => o.op === 'add-edge' && o.type === type && o.edgeId === target)
}

/** Save the whole note on one relation; an empty list takes it away. `target`: `Label:slug`, or the link's id. */
export async function saveNote(
  env: Neo4jEnv, bucket: R2Bucket, person: Person, etag: string | null, actor: Actor,
  note: NoteName, target: string, sections: NoteSectionSave[],
): Promise<{ etag: string } | WorkingFailure> {
  if (sections.length && !await noteTarget(env, bucket, person, note, target)) {
    return { error: `Finnes ikke: ${target}`, status: 404 }
  }
  const live = await readNote(env, person.slug, note, target)
  const sent = sections.map(s => ({ order: s.order, content: s.content, citations: s.citations ?? [], sourcedFromId: s.sourcedFromId ?? null }))
  const draft: SetNoteOp = { op: 'set-note', note, target, sections: sent, expectedSha: '' }
  const ix = await loadPageIndex(env, referredKeys([draft], live.map(s => s.content)))
  const published = live.map(s => ({ ...s, content: contentToIds(s.content, ix) }))
  const translated = toIds([draft], ix)
  if (translated.missing.length) throw new Error(`Mangler side-id: ${translated.missing.join(', ')}`)
  const op = translated.value[0] as SetNoteOp

  const [now, next] = await Promise.all([noteSha(published), noteSha(op.sections)])
  const out = await savePersonOps(bucket, person, etag, actor, (copy) => {
    const mine = (o: BundleOp): o is SetNoteOp => o.op === 'set-note' && o.note === note && o.target === op.target
    const before = copy.ops.find(mine)
    const rest = copy.ops.filter(o => !mine(o))
    return Promise.resolve({ ops: now === next ? rest : [...rest, { ...op, expectedSha: before?.expectedSha ?? now }] })
  })
  return 'error' in out ? out : { etag: out.etag }
}
