/**
 * An entity's working copy (#539, #540, #583): what the editors save goes here and not to the graph, publish gives it to the
 * graph through the bundle apply, and discard drops it. The format is src/utils/workingCopy.ts.
 *
 * Every write says which copy it was made from, by ETag (`null`: there was none), and is refused when that is no longer so.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { KIND_LABELS } from './duplicate.ts'
import { labelExpr } from './entity-images.ts'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { isHeld, readWorkingCopy, writeWorkingCopy } from './working-copies.ts'
import { loadPageIndex, publishableOps } from './working-refs.ts'
import { sourcesSha } from './working-ops.ts'
import { withoutCrew } from './working-crew-ops.ts'
import { findMisfitRole } from './crew-kind.ts'
import { namesSha, readNames, type CleanName } from './names.ts'
import { contentSha } from './stable-sha.ts'
import { checkRename } from './rename-block.ts'
import { withHistory } from './revisions.ts'
import { planRename } from './slug-rename.ts'
import type { BundleOp } from './bundle-validate.ts'
import type { Actor } from './entity-facade.ts'
import { hasChanges, withEditor, type Editor, type WorkingCopy, type WorkingKind } from '../../src/utils/workingCopy.ts'
import { contentToIds, referredKeys, toIds } from '../../src/utils/workingRefs.ts'
import {
  applyEntityOps, checkDescriptionDrift, checkMissingEnds, checkOpLinks, checkPropDrift, checkWorkingDrift,
  type BundleOp as ApplyOp,
} from '../api/admin/proposals/_apply.ts'

/**
 * The kinds that have working copies. `claims`: fields whose published change is marked as the editor's own, as a direct
 * save marked it.
 */
export const KINDS: Record<WorkingKind, { label: 'Person' | 'Unit' | 'Location' | 'Station' | 'Operation' | 'Transport' | 'EquipmentType' | 'Organization' | 'Outline'; name: 'canonicalName' | 'codeName'; claims: string[] }> = {
  person:   { label: 'Person', name: 'canonicalName', claims: ['canonicalName', 'secretName', 'birthYear', 'home', 'type'] },
  unit:     { label: 'Unit', name: 'canonicalName', claims: [] },
  location: { label: 'Location', name: 'canonicalName', claims: [] },
  station:  { label: 'Station', name: 'canonicalName', claims: [] },
  // Operations and incidents: `label` and `name` are an operation's, and name the page header. A node's own are on its
  // `Entity`.
  event:    { label: 'Operation', name: 'codeName', claims: [] },
  transport: { label: 'Transport', name: 'canonicalName', claims: [] },
  equipment: { label: 'EquipmentType', name: 'canonicalName', claims: [] },
  organization: { label: 'Organization', name: 'canonicalName', claims: [] },
  // What the analysis reads is the graph, so only published text (#628, outline-version.ts).
  outline: { label: 'Outline', name: 'canonicalName', claims: [] },
}

type Scalar = string | number | boolean | null
type PropValue = Scalar | string[]
export interface SectionSave {
  order:          number
  content:        string
  citations?:     { inline: boolean; sourceId: string }[]
  sourcedFromId?: string | null
}

export interface WorkingFailure { error: string; status: number; [detail: string]: unknown }

/** `label`: the node's own, as an event is an Operation or an Incident. */
export interface Entity { kind: WorkingKind; label: string; id: string; slug: string; props: Record<string, unknown> }

/** The property a page's name is in. */
export const nameProp = (entity: Entity): 'canonicalName' | 'codeName' | 'title' => entity.label === 'Incident' ? 'title' : KINDS[entity.kind].name
interface Stored { copy: WorkingCopy; etag: string | null }
/**
 * The version of the copy a request was made from: its ETag, `null` when there was none, and `undefined` when the request
 * says neither that nor which page sent it (working-request.ts): a page loaded before there were working copies.
 */
export type Seen = string | null | undefined

export async function findEntity(env: Neo4jEnv, kind: WorkingKind, slug: string): Promise<Entity | null> {
  const [row] = await runCypher<{ label: string; props: Record<string, unknown> }>(env, `
    MATCH (n:${labelExpr(...KIND_LABELS[kind])} {slug: $slug})
    RETURN [l IN labels(n) WHERE l IN $labels][0] AS label, properties(n) AS props`, { slug, labels: KIND_LABELS[kind] }, 'Read')
  return typeof row?.props.id === 'string' ? { kind, label: row.label, id: row.props.id, slug, props: row.props } : null
}

/** The kind a transport has saved and not published yet; undefined when its copy does not touch it. */
export async function savedKind(env: Neo4jEnv, bucket: R2Bucket, transportSlug: string): Promise<unknown> {
  const transport = await findEntity(env, 'transport', transportSlug)
  if (!transport) return undefined
  const set = (await loadCopy(bucket, transport)).copy.ops.find(o => o.op === 'set-props')
  return set?.op === 'set-props' && set.props.kind ? set.props.kind.to : undefined
}

/** How a copy's ops name the entity itself. */
export const selfRef = (entity: Entity): string => `${entity.label}:${entity.id}`

export async function entitySections(env: Neo4jEnv, entity: Entity): Promise<Required<SectionSave>[]> {
  const rows = await runCypher<Required<SectionSave>>(env, `
    MATCH (:${entity.label} {slug: $slug})-[:HAS_CONTENT]->(d:Description)
    OPTIONAL MATCH (d)-[c:CITES]->(cs:Source)
    WITH d, [x IN collect({inline: coalesce(c.inline, false), sourceId: cs.id}) WHERE x.sourceId IS NOT NULL] AS citations
    OPTIONAL MATCH (d)-[:SOURCED_FROM]->(f:Source)
    RETURN d.order AS order, coalesce(d.content, '[]') AS content, citations, f.id AS sourcedFromId
    ORDER BY order`, { slug: entity.slug }, 'Read')
  return rows.map(r => ({ ...r, order: Number(r.order) }))
}

/**
 * A page that has never been published is a stub (#542): a draft with no name in the graph, everything it holds being in
 * its working copy. So there is nothing to discard to, and nothing to publish without a name.
 */
export const isStub = (props: Record<string, unknown>): boolean => props.state === 'draft' && !props.canonicalName && !props.codeName && !props.title

const STUB_DISCARD: WorkingFailure = { code: 'stub', status: 409, error: 'Siden har aldri vært publisert. Slett den i stedet.' }

/** The copy as it is, with the ETag to write the next one on. */
export async function loadCopy(bucket: R2Bucket, entity: Entity): Promise<Stored> {
  const stored = await readWorkingCopy(bucket, entity.kind, entity.id)
  return stored ?? {
    etag: null,
    copy: { schemaVersion: 1, kind: entity.kind, id: entity.id, name: displayName(entity, entity.props[nameProp(entity)]), ops: [], editors: [] },
  }
}

const displayName = (entity: Entity, name: unknown): string => typeof name === 'string' ? name : entity.slug

/** The name a publish would give. Read from the ops each time, so a change taken back takes its name with it. */
const nameOf = (entity: Entity, ops: readonly BundleOp[]): string => {
  const set = ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')
  const name = nameProp(entity)
  return displayName(entity, set?.props[name]?.to ?? entity.props[name])
}

const moved = (stored: Stored): WorkingFailure => {
  const who = stored.copy.editors.at(-1)?.name
  return {
    code: 'conflict', status: 409, etag: stored.etag, editors: stored.copy.editors, publishing: isHeld(stored.copy),
    error: isHeld(stored.copy)
      ? 'Endringene publiseres akkurat nå. Prøv igjen om litt.'
      : `${who ?? 'Noen andre'} har lagret i mellomtiden. Det du har skrevet står her ennå. Lagre en gang til for å lagre over.`,
  }
}

// No `etag`, so the page is not told of a newer version to save on: it has to be loaded again (#595).
const OUTDATED: WorkingFailure = { code: 'outdated', status: 409, error: 'Siden er utdatert. Last den på nytt.' }

/** The page at the far end of a link from `self`, or the one that leads to it. */
export const otherEnd = (op: { from: string; to: string }, self: string): string => op.to === self ? op.from : op.to

/** `self`: how the copy names its own entity (`selfRef`). */
export const changeKey = (op: BundleOp, self: string): string => {
  if (op.op === 'set-description' || op.op === 'remove-description') return `section:${op.order}`
  if (op.op === 'add-edge' || op.op === 'remove-edge') return `edge:${op.type}:${op.edgeId ?? otherEnd(op, self)}`
  // A note on the entity's own page is kept by the person who owns it.
  // A stay's and a rank's note is about one link: a person can have several stays at one place.
  if (op.op === 'set-crew') return `crew:${op.transport}`
  if (op.op === 'set-note') return `note:${op.note}:${op.note === 'stay' || op.note === 'rank' ? op.target : op.owner ?? op.target}`
  return op.op
}

/**
 * Write what `change` makes of the copy. The stamps follow what it changed: a change that is new or different is the
 * saver's, one that is as before keeps whoever made it, one that is gone takes its stamp with it.
 */
export async function saveOps(
  bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor,
  change: (copy: WorkingCopy) => Promise<{ ops: BundleOp[] }>,
): Promise<{ etag: string; copy: WorkingCopy } | WorkingFailure> {
  const stored = await loadCopy(bucket, entity)
  if (etag === undefined && stored.etag !== null) return OUTDATED
  const from = etag ?? null
  if (stored.etag !== from || isHeld(stored.copy)) return moved(stored)
  const before = stored.copy
  const next = await change(before)

  const who: Editor = { id: actor.id, name: actor.name ?? actor.id, at: new Date().toISOString() }
  const self = selfRef(entity)
  const was = new Map(entries(before.ops, self))
  const stamps: Record<string, Editor> = {}
  let touched = false
  for (const [key, value] of entries(next.ops, self)) {
    const same = was.get(key) === value
    stamps[key] = (same && before.stamps?.[key]) || who
    if (!same) touched = true
  }
  if (!touched && entries(next.ops, self).length === was.size) return { etag: from ?? '', copy: before }

  const copy: WorkingCopy = {
    schemaVersion: 1, kind: entity.kind, id: entity.id,
    name: nameOf(entity, next.ops), ops: next.ops, stamps,
    editors: next.ops.length ? withEditor(before.editors, who) : [],
  }
  const written = await writeWorkingCopy(bucket, copy, from)
  return written ? { etag: written, copy } : moved(await loadCopy(bucket, entity))
}

/** One entry per change: per property for `set-props`, per section for a description. */
function entries(ops: readonly BundleOp[], self: string): [string, string][] {
  return ops.flatMap((op): [string, string][] => op.op === 'set-props'
    ? Object.entries(op.props).map(([name, c]) => [`prop:${name}`, JSON.stringify(c.to)])
    : [[changeKey(op, self), JSON.stringify(op)]])
}

// A list is compared by what it holds, and an empty one is the graph not holding the property.
const same = (a: unknown, b: unknown) => {
  const plain = (v: unknown) => JSON.stringify(Array.isArray(v) && !v.length ? null : v ?? null)
  return plain(a) === plain(b)
}

/** Save basic fields. One set back to what is published is no change. */
export function saveProps(bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, props: Record<string, PropValue>) {
  return saveOps(bucket, entity, etag, actor, (copy) => {
    const held = copy.ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')?.props ?? {}
    const merged = { ...held }
    for (const [name, to] of Object.entries(props)) {
      const published = entity.props[name] ?? null
      // `from` stays what it was at the first save: it is what publish checks the graph against.
      if (same(to, published)) delete merged[name]
      else merged[name] = { from: held[name] ? held[name].from : published, to }
    }
    const rest = copy.ops.filter(o => o.op !== 'set-props')
    const ops: BundleOp[] = Object.keys(merged).length ? [{ op: 'set-props', props: merged }, ...rest] : rest
    return Promise.resolve({ ops })
  })
}

/** Save the description: the whole list of sections, as the editor holds it. */
export function saveSections(env: Neo4jEnv, bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, sections: SectionSave[]) {
  return saveOps(bucket, entity, etag, actor, async (copy) => {
    const live = await entitySections(env, entity)
    const draft: BundleOp[] = sections.map(s => ({ op: 'set-description', order: s.order, content: s.content, expectedSha: '' }))
    const ix = await loadPageIndex(env, referredKeys(draft, live.map(s => s.content)))
    const held = new Map(copy.ops.flatMap(o => o.op === 'set-description' || o.op === 'remove-description' ? [[o.order, o] as const] : []))

    const ops: BundleOp[] = []
    const sent = new Map(sections.map(s => [s.order, s]))
    for (const order of [...new Set([...live.map(s => s.order), ...sent.keys()])].sort((a, b) => a - b)) {
      const published = live.find(s => s.order === order)
      const next = sent.get(order)
      const before = held.get(order)
      const publishedContent = published ? contentToIds(published.content, ix) : null
      const expectedSha = before ? before.expectedSha : publishedContent === null ? '' : await contentSha(publishedContent)
      if (!next) {
        if (published) ops.push({ op: 'remove-description', order, expectedSha })
        continue
      }
      const content = contentToIds(next.content, ix)
      const sources = { citations: next.citations ?? [], sourcedFromId: next.sourcedFromId ?? null }
      const sourcesNow = await sourcesSha(published ?? {})
      if (content === publishedContent && await sourcesSha(sources) === sourcesNow) continue
      const expectedSourcesSha = before?.op === 'set-description' ? before.expectedSourcesSha : sourcesNow
      ops.push({ op: 'set-description', order, content, expectedSha, expectedSourcesSha, ...sources })
    }
    // Only edge ends can be missing on a save, and there are none here.
    const rest = copy.ops.filter(o => o.op !== 'set-description' && o.op !== 'remove-description')
    return { ops: [...rest, ...toIds(ops, ix).value] }
  })
}

/** Save a station's other names: the whole list, as the editor holds it. Returns the ids in that order. */
export async function saveNames(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, names: CleanName[],
): Promise<{ etag: string; ids: string[] } | WorkingFailure> {
  const live = await readNames(env, entity.slug)
  let ids: string[] = []
  const out = await saveOps(bucket, entity, etag, actor, async (copy) => {
    const held = copy.ops.find((o): o is Extract<BundleOp, { op: 'set-names' }> => o.op === 'set-names')
    // A name keeps its id when the one sent is this station's own; anything else gets a fresh one.
    const own = new Set([...live, ...held?.names ?? []].map(n => n.id))
    const used = new Set<string>()
    const next = names.map((n) => {
      const id = n.id && own.has(n.id) && !used.has(n.id) ? n.id : crypto.randomUUID()
      used.add(id)
      return { ...n, id }
    })
    ids = next.map(n => n.id)
    const now = await namesSha(live)
    const rest = copy.ops.filter(o => o !== held)
    return { ops: await namesSha(next) === now ? rest : [...rest, { op: 'set-names', names: next, expectedSha: held?.expectedSha ?? now }] }
  })
  return 'error' in out ? out : { etag: out.etag, ids }
}

/** Take every change out of the copy. The graph is as it was. */
export async function discardCopy(bucket: R2Bucket, entity: Entity, seen: Seen): Promise<{ etag: string | null } | WorkingFailure> {
  const etag = seen ?? null
  const stored = await loadCopy(bucket, entity)
  if (stored.etag !== etag || isHeld(stored.copy)) return moved(stored)
  if (isStub(entity.props)) return STUB_DISCARD
  if (!hasChanges(stored.copy)) return { etag }
  const written = await writeWorkingCopy(bucket, emptied(stored.copy), etag)
  return written ? { etag: written } : moved(await loadCopy(bucket, entity))
}

/** The kind of page a link of this type leads to, where the type alone says it. */
const TARGET_OF: Record<string, string> = { PARTICIPATED_IN: 'Operation', INVOLVED_IN: 'Incident' }

// A link that was added or taken off takes its note's change with it.
const NOTE_OF: Record<string, string> = {
  MEMBER_OF: 'membership', ATTENDED: 'attendance', PARTICIPATED_IN: 'operation', INVOLVED_IN: 'incident', STATIONED_AT: 'stay', HELD_RANK: 'rank', PART_OF: 'member-unit',
}

/** An operation's places, one link each: taking the old one off and putting the new one on are one change. */
const SLOTS = ['FROM', 'TO', 'FROM_STATION', 'TO_STATION', 'AT', 'AT_STATION']

/** Take one change out of the copy, by the key the page was given; `rank` is the known rank, both its links. */
export function undoChange(bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, key: string) {
  // The name is all a stub is found by: it is changed, not taken back.
  if (key === `prop:${nameProp(entity)}` && isStub(entity.props)) return Promise.resolve(STUB_DISCARD)
  const self = selfRef(entity)
  return saveOps(bucket, entity, etag, actor, (copy) => {
    const slot = entity.kind === 'event' ? SLOTS.find(t => key.startsWith(`edge:${t}:`)) : undefined
    const goes = new Set([key])
    // An incident's one parent operation is a slot as well, among links of a type that also holds its sub-incidents.
    const parent = (o: BundleOp) => entity.label === 'Incident' && (o.op === 'add-edge' || o.op === 'remove-edge')
      && o.type === 'RELATED_TO' && o.from.startsWith('Operation:')
    const parentUndone = copy.ops.some(o => parent(o) && changeKey(o, self) === key)
    for (const op of copy.ops) {
      if ((op.op !== 'add-edge' && op.op !== 'remove-edge') || changeKey(op, self) !== key) continue
      if (op.op === 'remove-edge' || op.was === null) goes.add(`note:${NOTE_OF[op.type]}:${op.edgeId ?? otherEnd(op, self)}`)
    }
    const ops = copy.ops.flatMap((op): BundleOp[] => {
      if (op.op === 'set-props') {
        const props = Object.fromEntries(Object.entries(op.props).filter(([name]) => !goes.has(`prop:${name}`)))
        return Object.keys(props).length ? [{ op: 'set-props', props }] : []
      }
      const linked = op.op === 'add-edge' || op.op === 'remove-edge' ? op.type : null
      if ((key === 'rank' && linked === 'RANK') || (slot && linked === slot) || (parentUndone && parent(op))) return []
      return goes.has(changeKey(op, self)) ? [] : [op]
    })
    // A transport or a person that was only added takes the waiting crew places it had with it.
    const unadded = new Set(copy.ops.flatMap(o => o.op === 'add-edge' && o.was === null && !ops.includes(o)
      ? o.type === 'USED' ? [o.to] : o.type === 'PARTICIPATED_IN' || o.type === 'INVOLVED_IN' ? [o.from] : []
      : []))
    return withoutCrew(ops, unadded).then(kept => ({ ops: kept }))
  })
}

const emptied = (c: WorkingCopy): WorkingCopy => ({ schemaVersion: 1, kind: c.kind, id: c.id, name: c.name, ops: [], editors: [] })

/** The ops as they are applied: with the provenance a claim gets, and a draft published by its first publish. */
export function forApply(ops: BundleOp[], entity: Entity): ApplyOp[] {
  const extra: Record<string, { from: unknown; to: unknown }> = {}
  const set = ops.find((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')
  const mark = (name: string, to: unknown) => { extra[name] = { from: entity.props[name] ?? null, to } }
  for (const [name, { to }] of Object.entries(set?.props ?? {})) {
    if (!KINDS[entity.kind].claims.includes(name)) continue
    mark(`${name}_sourceRef`, 'admin-edit')
    mark(`${name}_state`, to === null ? 'unknown' : 'verified')
  }
  // A known rank makes the person a soldier, unless an editor has chosen the type.
  const ranked = ops.some(o => o.op === 'add-edge' && o.type === 'RANK')
  if (ranked && !set?.props.type && entity.props.type_sourceRef !== 'admin-edit' && entity.props.type !== 'soldier') mark('type', 'soldier')
  // A stub has no type: a new person is a civilian until a rank or an editor says otherwise.
  if (entity.kind === 'person' && isStub(entity.props) && !entity.props.type && !set?.props.type && !ranked) mark('type', 'civilian')
  if (entity.props.state === 'draft') mark('state', 'published')
  const rest = ops.filter(o => o !== set)
  const props = { ...set?.props, ...extra }
  return [...(Object.keys(props).length ? [{ op: 'set-props' as const, props }] : []), ...rest] as ApplyOp[]
}

export interface Published { etag: string | null; slug: string; applied: string[] }

/** Give the graph what the copy holds. Refused, with nothing written, when the graph is no longer what it was made from. */
export async function publishCopy(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, seen: Seen, actor: Actor, proposals?: R2Bucket,
): Promise<Published | WorkingFailure> {
  const etag = seen ?? null
  const stored = await loadCopy(bucket, entity)
  if (stored.etag !== etag || isHeld(stored.copy)) return moved(stored)
  const { copy } = stored
  if (!hasChanges(copy)) return { code: 'nothing', error: 'Det er ingenting å publisere', status: 409 }
  const { label } = entity
  if (isStub(entity.props) && !copy.ops.some(o => o.op === 'set-props' && o.props[nameProp(entity)]?.to)) {
    return { code: 'name', error: 'Siden trenger et navn før den kan publiseres.', status: 409 }
  }

  const at = new Date().toISOString()
  const locked = await writeWorkingCopy(bucket, { ...copy, publishing: at }, etag)
  if (!locked) return moved(await loadCopy(bucket, entity))
  // A refusal hands the copy back as it was, under a new ETag.
  const refuse = async (failure: WorkingFailure) => ({ ...failure, etag: await writeWorkingCopy(bucket, copy, locked) })

  let written = false
  try {
    const ready = await publishableOps(env, copy)
    if (!ready.ok) return refuse({
      status: 409, code: ready.error, ...('missing' in ready ? { missing: ready.missing } : {}),
      error: ready.error === 'gone' ? 'Siden finnes ikke lenger.' : `Endringene viser til sider som ikke finnes lenger: ${ready.missing.join(', ')}`,
    })
    const entityId = ready.entityId
    // An event can have gone from operation to incident since it was linked: the link's type says which it was.
    const turned = ready.ops.flatMap(o => o.op === 'add-edge' && TARGET_OF[o.type] && !o.to.startsWith(`${TARGET_OF[o.type]}:`) ? [o.to] : [])
    if (turned.length) return refuse({
      code: 'kind', status: 409,
      error: `En hendelse har byttet type siden du lagret (${turned.map(t => t.slice(t.indexOf(':') + 1)).join(', ')}). Angre koblingen og legg den inn på nytt.`,
    })
    const ops = forApply(ready.ops, entity)

    // A crew role was checked against the kind saved at the time, which may since have been taken back or changed.
    if (entity.kind === 'transport') {
      const set = ops.find(o => o.op === 'set-props')
      const kind = set?.op === 'set-props' && set.props.kind ? set.props.kind.to : undefined
      const roles = ops.flatMap(o => o.op === 'add-edge' && o.type === 'CREW_OF' ? [o.props?.role] : [])
      const misfit = await findMisfitRole(env, entity.slug, roles, kind)
      if (misfit) return refuse({ code: 'role', status: 409, error: `${misfit}. Endre rollen eller kategorien.` })
    }

    // The address may have been taken, or a bundle may have come for the page, since it was saved.
    const renameTo = ops.flatMap(o => o.op === 'set-props' && typeof o.props.slug?.to === 'string' ? [o.props.slug.to] : [])[0]
    if (renameTo) {
      const req = { label, from: entity.slug, to: renameTo }
      const check = proposals ? await checkRename(env, proposals, req) : await planRename(env, req)
      if ('error' in check) return refuse({ code: 'rename', status: 409, error: check.error })
    }

    const drifted = [...await checkPropDrift(env, entityId, ops), ...await checkDescriptionDrift(env, entityId, ops), ...await checkWorkingDrift(env, entityId, ops)]
    if (drifted.length) return refuse({
      code: 'drift', status: 409, drifted,
      error: `Siden er endret et annet sted siden du lagret (${drifted.map(d => d.prop).join(', ')}). Forkast endringene og gjør dem på nytt.`,
    })
    const missing = await checkMissingEnds(env, entityId, ops)
    if (missing.length) return refuse({ code: 'missing-targets', status: 409, links: missing, error: 'Noen koblinger peker til sider som ikke finnes lenger.' })
    const links = await checkOpLinks(env, entityId, ops)
    if (links.length) return refuse({ code: 'links', status: 422, links, error: 'Noen lenker i beskrivelsen peker ikke til en side som finnes.' })

    const summary = await withHistory(env, bucket, entityId, { actor, channel: 'editor', ops: ready.ops }, () => applyEntityOps(env, entityId,
      // Nothing is created, so no origin is stamped: a `sanityId` is the origin that stamps nothing.
      { entityId, ops, derivedFrom: { sanityId: '', sanityRev: '' }, source: 'editor', generatedAt: at },
      `working:${entity.kind}:${copy.id}`, at, { actor, via: 'editor' }))
    written = true
    const emptyEtag = await writeWorkingCopy(bucket, emptied(copy), locked)
    const after = await runCypher<{ slug: string }>(env, `MATCH (n:${label} {id: $id}) RETURN n.slug AS slug`, { id: copy.id }, 'Read')
    return { etag: emptyEtag, slug: after[0]?.slug ?? entity.slug, applied: summary.appliedOps }
  } catch (e) {
    // Once the graph has it, the copy is done with whatever failed after.
    const etag = await writeWorkingCopy(bucket, written ? emptied(copy) : copy, locked)
    return { status: 502, code: 'failed', error: (e as Error).message, etag }
  }
}

export const WAITING_COPY = 'Siden har lagrede endringer som ikke er publisert. Publiser eller forkast dem først.'

/** True when this entity has saved edits that are not published: a bundle for it waits (#540). */
export async function hasWaitingCopy(env: Neo4jEnv, bucket: R2Bucket | undefined, entityId: string): Promise<boolean> {
  const [, label, slug] = entityId.match(/^(\w+):(.+)$/) ?? []
  const kind = (Object.keys(KINDS) as WorkingKind[]).find(k => KIND_LABELS[k].includes(label))
  if (!kind || !bucket) return false
  const entity = await findEntity(env, kind, slug)
  return !!entity && hasChanges((await loadCopy(bucket, entity)).copy)
}
