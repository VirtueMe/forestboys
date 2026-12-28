/**
 * Delete an entity into the trash, restore it, or delete it for good (#519). The format and the listing are in
 * src/utils/trash.ts; docs/TRASH.md.
 *
 * Order matters, because R2 and the graph share no transaction: the snapshot is written and read back BEFORE the graph is
 * touched, so a failed write deletes nothing; the graph delete is one transaction; if it fails the snapshot is removed again.
 * A restore creates everything in one transaction and removes the snapshot last.
 */

import { runCypher, runCypherTx, type CypherStatement, type Neo4jEnv } from './neo4j.ts'
import { ABOUT_EDGES, OWNED_EDGES } from './entity-owned.ts'
import { KIND_LABELS } from './duplicate.ts'
import { changeStatement } from './entity-facade.ts'
import { holdCopy, readWorkingCopy, writeWorkingCopy } from './working-copies.ts'
import { hasChanges, isWorkingKind, type WorkingKind } from '../../src/utils/workingCopy.ts'
import { DROP_STRAY_CREW } from './event-crew-cypher.ts'
import { listRecords } from './entity-records.ts'
import { routeOf } from './slug-alias.ts'
import { displayKey, DISPLAY_SIZES, isImageId, MASTERS_PREFIX } from './images.ts'
import {
  KEY_PROPS, TRASH_PREFIX, fromMetadata, sameRef, stampOf, summaryOf, toMetadata, trashKey,
  type KeyProp, type NodeRef, type SnapshotNode, type SnapshotRel, type TrashSnapshot, type TrashSummary,
} from '../../src/utils/trash.ts'

export class TrashError extends Error {
  constructor(readonly status: 404 | 409 | 422 | 502, message: string) { super(message) }
}

/** The answer for a failed trash action: the status the failure carries, or 502 for anything else. */
export function failure(e: unknown): Response {
  const status = e instanceof TrashError ? e.status : 502
  return new Response(JSON.stringify({ error: (e as Error).message }), { status, headers: { 'Content-Type': 'application/json' } })
}

const LABEL_RE = /^[A-Za-z][A-Za-z0-9]*$/
const lbl = (l: string) => {
  if (!LABEL_RE.test(l)) throw new TrashError(422, `unsafe label in a snapshot: ${l}`)
  return `\`${l}\``
}
const REL_RE = /^[A-Z][A-Z0-9_]*$/
const rel = (t: string) => {
  if (!REL_RE.test(t)) throw new TrashError(422, `unsafe relationship type in a snapshot: ${t}`)
  return `\`${t}\``
}
const labelPattern = (labels: string[]) => labels.map(lbl).map(l => `:${l}`).join('')
const TMP = '_rk'

// ── Reading what a delete removes ─────────────────────────────────────────────────────────────

interface GNode { eid: string; labels: string[]; props: Record<string, unknown> }
interface GEnd  { eid: string; labels: string[]; slug?: string | null; id?: string | null; key?: string | null }
interface GRel  { type: string; props: Record<string, unknown>; a: GEnd; b: GEnd }

/**
 * Every node the delete removes (what `deleteOwnedStatement` removes, plus the old addresses and the crew assignments that
 * touch the entity), so the snapshot and the delete are the same set.
 */
const nodesQuery = (label: string) => `
  MATCH (n:${lbl(label)} {slug: $slug})
  OPTIONAL MATCH (n)-[:${OWNED_EDGES}]->(o) WHERE o:Description OR o:Name
  WITH n, collect(DISTINCT o) AS owned
  OPTIONAL MATCH (a:Description)-[:${ABOUT_EDGES}]->(n)
    WHERE NOT EXISTS { (a)-[:${ABOUT_EDGES}]->(m) WHERE m <> n }
  WITH n, owned, collect(DISTINCT a) AS about
  OPTIONAL MATCH (al:SlugAlias)-[:ALIAS_OF]->(n)
  WITH n, owned, about, collect(DISTINCT al) AS aliases
  OPTIONAL MATCH (c:CrewAssignment)--(n)
  WITH n, owned, about, aliases, collect(DISTINCT c) AS crew
  UNWIND ([n] + owned + about + aliases + crew) AS x
  WITH DISTINCT x
  RETURN elementId(x) AS eid, labels(x) AS labels, properties(x) AS props`

const relsQuery = `
  MATCH (a)-[r]->(b) WHERE elementId(a) IN $ids OR elementId(b) IN $ids
  RETURN type(r) AS type, properties(r) AS props,
    {eid: elementId(a), labels: labels(a), slug: a.slug, id: a.id, key: a.key} AS a,
    {eid: elementId(b), labels: labels(b), slug: b.slug, id: b.id, key: b.key} AS b`

function externalRef(end: GEnd): NodeRef {
  for (const prop of KEY_PROPS) {
    const v = end[prop]
    if (typeof v === 'string' && v) return { labels: end.labels, prop, value: v }
  }
  throw new TrashError(422, `a relationship ends at a ${end.labels.join(':')} node that has no slug, id or key, so it cannot be put back`)
}

export interface Gathered { ids: string[]; nodes: SnapshotNode[]; rels: SnapshotRel[]; entity: SnapshotNode }

/** The snapshot's nodes and relationships; pure, so it is tested without a database. */
export function buildGathered(label: string, slug: string, gNodes: GNode[], gRels: GRel[]): Gathered {
  const refs = new Map<string, NodeRef>()
  const nodes: SnapshotNode[] = []
  let tmp = 0
  const isEntity = (n: GNode) => n.labels.includes(label) && n.props.slug === slug
  const ordered = [...gNodes].sort((x, y) => Number(isEntity(y)) - Number(isEntity(x)))
  for (const n of ordered) {
    let ref: NodeRef
    if (isEntity(n))                                                          ref = { labels: n.labels, prop: 'slug', value: slug }
    else if ((n.labels.includes('Description') || n.labels.includes('CrewAssignment')) && typeof n.props.id === 'string' && n.props.id)
                                                                              ref = { labels: n.labels, prop: 'id', value: n.props.id }
    else                                                                      ref = { labels: n.labels, tmp: `t${tmp++}` }
    refs.set(n.eid, ref)
    nodes.push({ labels: n.labels, props: n.props, ref })
  }
  const entity = nodes[0]
  if (!entity || !isEntity(ordered[0])) throw new TrashError(404, 'Not found')

  const rels: SnapshotRel[] = gRels.map(r => {
    const aIn = refs.get(r.a.eid)
    const bIn = refs.get(r.b.eid)
    return {
      type: r.type, props: r.props,
      from: aIn ?? externalRef(r.a),
      to:   bIn ?? externalRef(r.b),
      external: aIn && bIn ? null : aIn ? 'to' : 'from',
    }
  })
  return { ids: gNodes.map(n => n.eid), nodes, rels, entity }
}

export async function gather(env: Neo4jEnv, label: string, slug: string): Promise<Gathered> {
  const gNodes = await runCypher<GNode>(env, nodesQuery(label), { slug }, 'Read')
  if (!gNodes.length) throw new TrashError(404, 'Not found')
  const gRels = await runCypher<GRel>(env, relsQuery, { ids: gNodes.map(n => n.eid) }, 'Read')
  return buildGathered(label, slug, gNodes, gRels)
}

function labelOf(kind: string, labels: string[]): string {
  const allowed = Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : undefined
  if (!allowed) throw new TrashError(404, `Unknown kind: ${kind}`)
  const hit = labels.find(l => allowed.includes(l))
  if (!hit) throw new TrashError(404, 'Not found')
  return hit
}

/** The label of the node at `kind`/`slug`: an event is an Operation or an Incident. */
async function findLabel(env: Neo4jEnv, kind: string, slug: string): Promise<string> {
  const allowed = Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : undefined
  if (!allowed) throw new TrashError(404, `Unknown kind: ${kind}`)
  const [row] = await runCypher<{ labels: string[] }>(env,
    `MATCH (n) WHERE n.slug = $slug AND any(l IN labels(n) WHERE l IN $allowed) RETURN labels(n) AS labels LIMIT 1`, { slug, allowed }, 'Read')
  if (!row) throw new TrashError(404, 'Not found')
  return labelOf(kind, row.labels)
}

// ── Plan: what a delete would remove, and what stops it ────────────────────────────────────────

export interface DeletePlan {
  kind: string; label: string; slug: string; name: string
  state: string
  descriptions: number
  images: number
  crew: number
  /** Relationships to other entities, by type. */
  relations: Record<string, number>
  /** What stops the delete: a published entity must be unpublished first, an open bundle must be decided first. */
  blockers: string[]
  /** It has saved edits that are not published: they go to the trash with it (#611). */
  unpublished: boolean
}

/** The page's working copy; a kind without them has none. */
const workingOf = (bucket: R2Bucket | undefined, kind: string, id: unknown) =>
  bucket && typeof id === 'string' ? readWorkingCopy(bucket, kind as WorkingKind, id) : Promise.resolve(null)

export async function planDelete(env: Neo4jEnv & { PROPOSALS?: R2Bucket; WORKING?: R2Bucket }, kind: string, slug: string): Promise<DeletePlan> {
  const label = await findLabel(env, kind, slug)
  const g = await gather(env, label, slug)
  const sum = summaryOf(snapshotOf(g, kind, label, slug, 'plan', { id: '', name: '' }))
  const relations: Record<string, number> = {}
  for (const r of g.rels) {
    if (r.external === null || r.type === 'HAS_IMAGE' || r.type === 'ALIAS_OF') continue
    if (g.nodes.some(n => n.labels.includes('CrewAssignment') && (sameRef(n.ref, r.from) || sameRef(n.ref, r.to)))) continue
    relations[r.type] = (relations[r.type] ?? 0) + 1
  }
  const blockers: string[] = []
  const state = typeof g.entity.props.state === 'string' ? g.entity.props.state : 'published'
  if (state !== 'draft') blockers.push('published')
  if (env.PROPOSALS) {
    const open = (await listRecords(env.PROPOSALS, `${label}:${slug}`)).filter(r => r.status === 'pending')
    if (open.length) blockers.push('bundle')
  }
  const waiting = await workingOf(env.WORKING, kind, g.entity.props.id)
  return {
    unpublished: !!waiting && hasChanges(waiting.copy),
    kind, label, slug, name: nameOf(g.entity, slug), state,
    descriptions: sum.descriptions, images: sum.images, crew: sum.crew, relations, blockers,
  }
}

const nameOf = (entity: SnapshotNode, slug: string) => {
  const p = entity.props
  const n = typeof p.canonicalName === 'string' && p.canonicalName ? p.canonicalName : typeof p.codeName === 'string' && p.codeName ? p.codeName : slug
  return n
}

function snapshotOf(g: Gathered, kind: string, label: string, slug: string, at: string, by: { id: string; name: string }, now = new Date()): TrashSnapshot {
  return {
    version: 1, kind, label, slug, name: nameOf(g.entity, slug), at, deletedAt: now.toISOString(),
    deletedBy: by.name, ...(by.id ? { deletedById: by.id } : {}),
    sanityId: typeof g.entity.props.sanityId === 'string' ? g.entity.props.sanityId : null,
    nodes: g.nodes, rels: g.rels,
  }
}

// ── Delete ────────────────────────────────────────────────────────────────────────────────────

export interface TrashEnv extends Neo4jEnv { PROPOSALS?: R2Bucket; IMAGES?: R2Bucket; WORKING?: R2Bucket }

export async function deleteToTrash(env: TrashEnv, kind: string, slug: string, by: { id: string; name: string }, now = new Date()): Promise<TrashSummary> {
  const bucket = env.PROPOSALS
  if (!bucket) throw new TrashError(502, 'PROPOSALS R2 binding missing')
  const plan = await planDelete(env, kind, slug)
  if (plan.blockers.includes('published')) throw new TrashError(409, 'En publisert side må avpubliseres før den kan slettes')
  if (plan.blockers.includes('bundle'))    throw new TrashError(409, 'Et åpent forslag berører siden. Avgjør det først')

  const g = await gather(env, plan.label, slug)
  const at = stampOf(now)
  const snap = snapshotOf(g, kind, plan.label, slug, at, by, now)
  const key = trashKey(kind, slug, at)

  // Held while the page is deleted, as a publish holds it: a save in between would be in neither place.
  const id = g.entity.props.id
  const hold = env.WORKING && isWorkingKind(kind) && typeof id === 'string' ? await holdCopy(env.WORKING, kind, id) : undefined
  if (hold === null) throw new TrashError(409, 'Siden lagres eller publiseres akkurat nå. Prøv igjen om litt.')
  if (hold?.copy && hasChanges(hold.copy)) {
    snap.working = { ...hold.copy }
    delete snap.working.publishing
    // A page never published has its name only there.
    if (snap.name === slug) snap.name = hold.copy.name
  }

  let summary: TrashSummary
  try {
    summary = summaryOf(snap)

    await bucket.put(key, JSON.stringify(snap), { httpMetadata: { contentType: 'application/json' }, customMetadata: toMetadata(summary) })
    const back = await bucket.get(key)
    const stored = back ? await back.json<TrashSnapshot>().catch(() => null) : null
    if (!stored || stored.nodes.length !== snap.nodes.length || stored.rels.length !== snap.rels.length) {
      await bucket.delete(key).catch(() => {})
      throw new TrashError(502, 'The snapshot could not be read back, so nothing was deleted')
    }

    const route = routeOf(plan.label) ?? null
    const statements: CypherStatement[] = [
      // The log first, while the entity is there; it stops the rest when the entity is gone since the plan (#198).
      { ...changeStatement([plan.label], slug, { action: 'deleted', actor: { id: by.id, name: by.name }, via: 'editor', summary: ['trash'] }), guard: true },
      {
        statement: `MERGE (t:Tombstone {label: $label, slug: $slug})
                    SET t.kind = $kind, t.route = $route, t.sanityId = $sanityId, t.deletedAt = $deletedAt, t.at = $at, t.purged = false`,
        parameters: { label: plan.label, slug, kind, route, sanityId: snap.sanityId, deletedAt: snap.deletedAt, at },
      },
      { statement: `MATCH (x) WHERE elementId(x) IN $ids DETACH DELETE x`, parameters: { ids: g.ids } },
    ]
    try {
      const out = await runCypherTx(env, statements)
      if (!Number(out[0]?.[0]?.n ?? 0)) throw new TrashError(404, 'Not found')
    } catch (e) {
      await bucket.delete(key).catch(() => {})
      throw e instanceof TrashError ? e : new TrashError(502, (e as Error).message)
    }
  } catch (e) {
    await hold?.release().catch(err => console.error('[trash] working copy still held:', err))
    throw e
  }
  // The graph no longer has the page: a copy left behind is only unused, so this cannot fail the delete.
  await hold?.remove().catch(e => console.error('[trash] working copy left:', e))
  return summary
}

// ── The list, and one snapshot ────────────────────────────────────────────────────────────────

export async function listTrash(bucket: R2Bucket): Promise<TrashSummary[]> {
  const out: TrashSummary[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix: TRASH_PREFIX, cursor, include: ['customMetadata'] })
    for (const o of page.objects) {
      const s = fromMetadata(o.customMetadata)
      if (s) out.push(s)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return out.sort((a, b) => b.deletedAt.localeCompare(a.deletedAt))
}

export async function readSnapshot(bucket: R2Bucket, kind: string, slug: string, at: string): Promise<TrashSnapshot> {
  const obj = await bucket.get(trashKey(kind, slug, at))
  if (!obj) throw new TrashError(404, 'Not in the trash')
  return obj.json<TrashSnapshot>()
}

// ── Restore ───────────────────────────────────────────────────────────────────────────────────

export interface RestoreResult { ok: true; slug: string; nodes: number; rels: number; skipped: { type: string; other: string }[] }

const specOf = (r: NodeRef) => ('tmp' in r ? `${labelPattern(r.labels)}|${TMP}` : `${labelPattern(r.labels)}|${r.prop}`)
const keyOf  = (r: NodeRef, token: string) => ('tmp' in r ? `${token}${r.tmp}` : r.value)
const otherName = (r: NodeRef) => ('tmp' in r ? r.labels.join(':') : `${r.labels.join(':')} ${r.value}`)

export async function restoreFromTrash(
  env: TrashEnv, kind: string, slug: string, at: string, by: { id: string; name?: string },
): Promise<RestoreResult> {
  const bucket = env.PROPOSALS
  if (!bucket) throw new TrashError(502, 'PROPOSALS R2 binding missing')
  const snap = await readSnapshot(bucket, kind, slug, at)
  const entity = snap.nodes[0]
  const route = routeOf(snap.label) ?? null

  // The slug must be free again: no live page, and no old address of another page.
  const labelsOnRoute = route ? Object.keys(KIND_LABELS).flatMap(k => KIND_LABELS[k]).filter(l => routeOf(l) === route) : [snap.label]
  const [live] = await runCypher<{ c: number }>(env,
    `MATCH (n) WHERE n.slug = $slug AND any(l IN labels(n) WHERE l IN $labels) RETURN count(n) AS c`, { slug, labels: labelsOnRoute }, 'Read')
  if (Number(live?.c ?? 0) > 0) throw new TrashError(409, `Slug finnes allerede: ${slug}`)
  if (route) {
    const [alias] = await runCypher<{ c: number }>(env, `MATCH (a:SlugAlias {route: $route, slug: $slug}) RETURN count(a) AS c`, { route, slug }, 'Read')
    if (Number(alias?.c ?? 0) > 0) throw new TrashError(409, `Slug er et gammelt navn på en annen side: ${slug}`)
  }

  // An end outside the deleted set is found again by its key; one that is gone since is reported, not made up.
  const external = new Map<string, { ref: NodeRef; keys: Set<string> }>()
  for (const r of snap.rels) {
    const ref = r.external === 'from' ? r.from : r.external === 'to' ? r.to : null
    if (!ref || 'tmp' in ref) continue
    const g = external.get(specOf(ref)) ?? { ref, keys: new Set<string>() }
    g.keys.add(ref.value)
    external.set(specOf(ref), g)
  }
  const missing = new Set<string>()
  for (const [spec, g] of external) {
    const ref = g.ref as Extract<NodeRef, { prop: KeyProp }>
    const have = await runCypher<{ k: string }>(env,
      `MATCH (x${labelPattern(ref.labels)}) WHERE x.${ref.prop} IN $keys RETURN x.${ref.prop} AS k`, { keys: [...g.keys] }, 'Read')
    const found = new Set(have.map(h => h.k))
    for (const k of g.keys) if (!found.has(k)) missing.add(`${spec}|${k}`)
  }
  const gone = (r: NodeRef | null) => !!r && !('tmp' in r) && missing.has(`${specOf(r)}|${r.value}`)

  const token = `rk-${stampOf(new Date())}-${Math.random().toString(36).slice(2, 8)}-`
  const statements: CypherStatement[] = []

  // 1. Nodes, grouped by their labels. A node with no key of its own is tagged while the relationships find it.
  const byLabels = new Map<string, { labels: string[]; rows: { props: Record<string, unknown>; tmp: string | null }[] }>()
  for (const n of snap.nodes) {
    const k = n.labels.join(':')
    const g = byLabels.get(k) ?? { labels: n.labels, rows: [] }
    // An entity deleted before pages had a permanent id (#545) is given one on the way back.
    const props = n === entity ? { ...n.props, state: 'draft', id: n.props.id ?? crypto.randomUUID() } : n.props
    g.rows.push({ props, tmp: 'tmp' in n.ref ? `${token}${n.ref.tmp}` : null })
    byLabels.set(k, g)
  }
  for (const g of byLabels.values()) {
    statements.push({
      statement: `UNWIND $rows AS r CREATE (x${labelPattern(g.labels)}) SET x = r.props SET x.${TMP} = r.tmp`,
      parameters: { rows: g.rows },
    })
  }

  // 2. Relationships, grouped by type and by how each end is found.
  const skipped: { type: string; other: string }[] = []
  const byShape = new Map<string, { type: string; from: NodeRef; to: NodeRef; rows: { a: string; b: string; props: Record<string, unknown> }[] }>()
  let rels = 0
  for (const r of snap.rels) {
    const other = r.external === 'from' ? r.from : r.external === 'to' ? r.to : null
    if (gone(other)) { skipped.push({ type: r.type, other: otherName(other!) }); continue }
    const shape = `${r.type}|${specOf(r.from)}|${specOf(r.to)}`
    const g = byShape.get(shape) ?? { type: r.type, from: r.from, to: r.to, rows: [] }
    g.rows.push({ a: keyOf(r.from, token), b: keyOf(r.to, token), props: r.props })
    byShape.set(shape, g)
    rels++
  }
  for (const g of byShape.values()) {
    const prop = (r: NodeRef) => ('tmp' in r ? TMP : r.prop)
    statements.push({
      statement: `UNWIND $rows AS e
                  MATCH (a${labelPattern(g.from.labels)} {${prop(g.from)}: e.a})
                  MATCH (b${labelPattern(g.to.labels)} {${prop(g.to)}: e.b})
                  CREATE (a)-[r:${rel(g.type)}]->(b) SET r = e.props`,
      parameters: { rows: g.rows },
    })
  }

  // 3. The tags come off, and the tombstone: the entity is back, so the sync finds it by its Sanity id again.
  for (const labels of new Set(snap.nodes.filter(n => 'tmp' in n.ref).map(n => n.labels.join(':')))) {
    statements.push({ statement: `MATCH (x${labelPattern(labels.split(':'))}) WHERE x.${TMP} STARTS WITH $token REMOVE x.${TMP}`, parameters: { token } })
  }
  statements.push({ statement: `MATCH (t:Tombstone {label: $label, slug: $slug}) DELETE t`, parameters: { label: snap.label, slug } })
  // A crew assignment whose event, transport or place among the event's people is gone since means nothing: the rule of every writer (event-crew.ts).
  if (snap.nodes.some(n => n.labels.includes('CrewAssignment'))) statements.push({ statement: DROP_STRAY_CREW })
  // The entity is back, so it is a new life in the log (#198): last, when the node is there to be matched.
  statements.push(changeStatement([snap.label], slug, { action: 'created', actor: by, via: 'editor', summary: ['restore'] }))

  // Before the graph: a copy whose page is not there is unused, and a failure below leaves it for the next try.
  if (snap.working) {
    if (!env.WORKING) throw new TrashError(502, 'WORKING R2 binding missing')
    await writeWorkingCopy(env.WORKING, snap.working, null)
  }

  try {
    await runCypherTx(env, statements)
  } catch (e) {
    throw new TrashError(502, (e as Error).message)
  }
  // The snapshot goes last: a failure above leaves it in the trash, ready for another try.
  await bucket.delete(trashKey(kind, slug, at))
  return { ok: true, slug, nodes: snap.nodes.length, rels, skipped }
}

// ── Delete for good ───────────────────────────────────────────────────────────────────────────

export interface PurgeResult {
  /** Only when the photos were asked for. `deleted`: photos removed with their files; `kept`: used elsewhere (or not an image of ours). */
  images?: { deleted: number; kept: number; files: number }
}

/** The image id of a `Source` whose url is `/images/<hash>`, or null for any other url. */
const hashOf = (url: unknown): string | null => {
  const m = typeof url === 'string' ? /^\/images\/([^/?#]+)$/.exec(url) : null
  return m && isImageId(m[1]) ? m[1] : null
}

/**
 * The snapshot is removed and the slug is free again. A tombstone with a Sanity id stays (marked purged), or the nightly sync
 * would create the entity again; one without is deleted.
 *
 * The photos' `Source` nodes and files stay, as when an editor removes a photo from a page, unless `images` is asked for (#524):
 * then a photo that nothing else uses (its `Source` has no relationship left at all, so not another page's photo and not a
 * citation) is deleted with its files. The nodes go first, in the same transaction as the tombstone; the files after, and a
 * file that cannot be deleted is only logged: an orphan file is harmless, a photo with no file is not.
 */
export async function purgeFromTrash(env: TrashEnv, kind: string, slug: string, at: string, opts: { images?: boolean } = {}): Promise<PurgeResult> {
  const bucket = env.PROPOSALS
  if (!bucket) throw new TrashError(502, 'PROPOSALS R2 binding missing')
  if (opts.images && !env.IMAGES) throw new TrashError(502, 'IMAGES R2 binding missing')
  const snap = await readSnapshot(bucket, kind, slug, at)

  // Which photos are this entity's own: the Sources its HAS_IMAGE relationships ended at, with nothing else attached now.
  const photoIds = [...new Set(snap.rels.flatMap(r => {
    const end = r.type === 'HAS_IMAGE' && r.external === 'to' ? r.to : null
    return end && !('tmp' in end) && end.prop === 'id' ? [end.value] : []
  }))]
  let unused: { id: string; hash: string }[] = []
  if (opts.images && photoIds.length) {
    const rows = await runCypher<{ id: string; url: string | null; free: boolean }>(env,
      `MATCH (s:Source) WHERE s.id IN $ids RETURN s.id AS id, s.url AS url, NOT (s)--() AS free`, { ids: photoIds }, 'Read')
    unused = rows.flatMap(r => { const hash = hashOf(r.url); return r.free && hash ? [{ id: r.id, hash }] : [] })
  }

  const statements: CypherStatement[] = [
    { statement: `MATCH (t:Tombstone {label: $label, slug: $slug}) WHERE t.sanityId IS NULL DELETE t`, parameters: { label: snap.label, slug } },
    { statement: `MATCH (t:Tombstone {label: $label, slug: $slug}) SET t.purged = true`, parameters: { label: snap.label, slug } },
  ]
  // Checked again where it is deleted: a photo another page took up since the read above stays.
  if (unused.length) statements.push({ statement: `MATCH (s:Source) WHERE s.id IN $ids AND NOT (s)--() WITH s, s.id AS id DETACH DELETE s RETURN id`, parameters: { ids: unused.map(u => u.id) } })
  const out = await runCypherTx(env, statements)
  await bucket.delete(trashKey(kind, slug, at))
  if (!opts.images) return {}

  const gone = new Set((unused.length ? out[out.length - 1] : []).map(r => r.id as string))
  let files = 0
  for (const u of unused.filter(x => gone.has(x.id))) {
    try {
      const masters = await env.IMAGES!.list({ prefix: `${MASTERS_PREFIX}${u.hash}.` })
      const keys = [...DISPLAY_SIZES.map(size => displayKey(u.hash, size)), ...masters.objects.map(o => o.key)]
      await env.IMAGES!.delete(keys)
      files += keys.length
    } catch (e) {
      console.error(`photo files of ${u.id} not deleted:`, (e as Error).message)
    }
  }
  return { images: { deleted: gone.size, kept: photoIds.length - gone.size, files } }
}
