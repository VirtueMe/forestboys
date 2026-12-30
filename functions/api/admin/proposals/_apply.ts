/**
 * Apply / unwind helpers shared by accept.ts + deny.ts.
 *
 * Responsibilities:
 *   - Drift check for `modify-block` ops (recompute live sha vs `expectedSha`),
 *     `set-props` ops (live value vs the op's `from`) and `set-description` ops
 *     (sha of the live description vs the op's `expectedSha`).
 *   - Translate a payload's ops into Neo4j writes (per-entity transaction).
 *   - R2 conditional-write helpers (intent lock, manifest patch, index patch).
 *
 * v1 limitations (callouts where a follow-up is needed):
 *   - Links are written with `MATCH`, which does nothing, without failing,
 *     when an end is missing. The accept endpoints therefore ask first
 *     (`checkMissingEnds`) and refuse the entity; `applyEntityOps` alone
 *     does not.
 */

import { runCypher, runCypherTx, type CypherStatement, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { changeStatement, type Actor, type Channel } from '~/_lib/entity-facade.ts'
import { STATE_LABELS } from '~/_lib/entity-state.ts'
import { DROP_STRAY_CREW } from '~/_lib/event-crew-cypher.ts'
import { aliasTaken, aliasTakenMessage, routeOf } from '~/_lib/slug-alias.ts'
import { planRename, renameSlug } from '~/_lib/slug-rename.ts'
import { contentSha, stableSha } from '~/_lib/stable-sha.ts'
import { isEntityStateKind } from '../../../../src/utils/entityState.ts'
import { originStamp, sourceIndexKey, type BundleOriginFields, type DerivedFrom } from '~/_lib/bundle-origin.ts'
import { bundleCounts } from '../../../../src/utils/bundleStatus.ts'
import type { SetCrewOp, SetNamesOp, SetNoteOp } from '~/_lib/bundle-validate.ts'
import { crewOpStatements, readCrew } from '~/_lib/working-crew.ts'
import { crewSha } from '~/_lib/working-crew-ops.ts'
import { nameStatements, namesSha, readNames } from '~/_lib/names.ts'
import type { MissingLink } from '../../../../src/utils/refusalText.ts'
import { ENTITY_ID_RE, keyProp, nodePattern, parseNodeRef } from '~/_lib/entity-ref.ts'
import { PAGE_LABELS } from '~/_lib/page-id.ts'
import { deleteOwnedStatement } from '~/_lib/entity-owned.ts'
import { DEMOTE_TO_INCIDENT, PROMOTE_TO_OPERATION } from '~/_lib/event-kind.ts'
import { judgeStored, storedContents, type LinkProblem } from '~/_lib/link-guard.ts'
import { setRecordStatusSafe } from '~/_lib/entity-records.ts'
import { NOTE_KINDS, arrowOf, edgeKey, keyedEdgeStatement, noteOwner, noteSha, noteStatements, noteUpkeepStatements, readNote, readSources, sourceStatements, sourcesSha } from '~/_lib/working-ops.ts'

export { ENTITY_ID_RE, deleteOwnedStatement }
export const BLOCK_PATH_RE = /^section\.([a-z0-9-]+)\.block\.([A-Za-z0-9_-]+)$/

export type BundleOp =
  | { op: 'create-entity'; kind: string; slug: string; props: Record<string, unknown>; edges?: { type: string; to: string; props?: Record<string, unknown> }[]; descriptions?: { order: number; content: string }[] }
  | { op: 'modify-block'; blockPath: string; expectedSha: string; newValue: PtNode }
  /** `edgeId` and `was` are a working copy's own (working-ops.ts): the link's id where a pair can have several, and its properties before, null when it was not there. */
  | { op: 'add-edge';     type: string; from: string; to: string; props?: Record<string, unknown>; edgeId?: string; was?: Record<string, unknown> | null }
  | { op: 'remove-edge';  type: string; from: string; to: string; edgeId?: string; was?: Record<string, unknown> | null }
  /** The whole text of one Description of the entity, replaced (or created when `expectedSha` is empty): #161. */
  | { op: 'set-description'; order: number; expectedSha: string; content: string; citations?: { inline: boolean; sourceId: string }[]; sourcedFromId?: string | null; expectedSourcesSha?: string }
  | { op: 'remove-description'; order: number; expectedSha: string }
  | SetNoteOp
  | SetNamesOp
  | SetCrewOp
  | { op: 'delete-entity' }
  | { op: 'obsolete-outline'; reason: string }
  /** Scalar properties on the payload's entity; `to: null` removes it. `from` is the value the proposal expects to replace. */
  | { op: 'set-props';    props: Record<string, { from: unknown; to: unknown }> }
  /** Operation ↔ Incident (functions/_lib/event-kind.ts). Demotion drops ORCHESTRATED_BY and unit participation. */
  | { op: 'set-kind';     to: 'Operation' | 'Incident' }

export interface EntityPayload {
  entityId:    string
  ops:         BundleOp[]
  derivedFrom: DerivedFrom
  source:      string
  generatedAt: string
}

export interface BundleManifest extends BundleOriginFields {
  bundleId:    string
  summary:     string
  createdAt:   string
  model:       string
  promptHash:  string
  entities:    { entityId: string; status: 'pending' | 'accepted' | 'denied' | 'drifted'; opSummary: string[]; refusal?: DriftedProp[] }[]
  /** Written by ingest as 'blocked' only; the status the reviewer sees is derived (src/utils/bundleStatus.ts, #185). */
  status?:          'pending' | 'blocked' | 'closed'
  unresolvedRefs?:  string[]
  parentBundle?:    string
  resolvesEntities?: string[]
}

export interface IndexFile { bundleIds: string[] }

/**
 * Minimal Portable Text block shape — we only commit to the fields we
 * actually traverse (`_type`, `_key`). Per-span content (`children`,
 * `markDefs`) is opaque to the proposal pipeline; full PT typing lives
 * in `src/utils/portableText.ts`.
 */
export interface PtBlock {
  _type:    'block'
  _key:     string
  children: unknown[]
  [k: string]: unknown
}

/** A box or a table, which holds blocks of its own. For a bundle it is one block: replaced whole, hashed whole (#315). */
export interface PtContainer {
  _type: 'infoBox' | 'table'
  _key:  string
  [k: string]: unknown
}

/** What a `modify-block` replaces and writes: a text block, or a container. */
export type PtNode = PtBlock | PtContainer

export interface DriftedProp {
  prop:     string
  expected: unknown
  actual:   unknown
}

const norm = (v: unknown) => JSON.stringify(v ?? null)

/**
 * Archive an outline once a bundle made from it is fully accepted, and record what was absorbed: the hash of the
 * text the bundle was made from (`absorbedSha`, the bundle's `outlineRev`) and the bundle. An outline whose text
 * has changed since is stale (functions/_lib/outline-version.ts); nothing here is stored as a state.
 */
export function archiveOutlineStatement(a: { slug: string; at: string; reason: string; sha?: string; bundleId: string }): { statement: string; parameters: Record<string, unknown> } {
  return {
    statement: `MATCH (o:Outline {slug: $slug})
                SET o.archivedAt = $at, o.archivedReason = $reason, o.absorbedSha = $sha, o.absorbedBundle = $bundle`,
    parameters: { slug: a.slug, at: a.at, reason: a.reason, sha: a.sha ?? null, bundle: a.bundleId },
  }
}

/** Compare each set-props op's `from` against the live node. */
export async function checkPropDrift(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<DriftedProp[]> {
  const setOps = ops.filter((o): o is Extract<BundleOp, { op: 'set-props' }> => o.op === 'set-props')
  if (!setOps.length) return []
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) return []
  const [, kind, slug] = idMatch
  const [row] = await runCypher<{ props: Record<string, unknown> | null }>(
    env, `OPTIONAL MATCH ${nodePattern('n', kind, 'slug')} RETURN properties(n) AS props`, { slug })
  const live = row?.props ?? {}
  const drifted: DriftedProp[] = []
  for (const op of setOps) {
    for (const [prop, { from }] of Object.entries(op.props)) {
      if (norm(live[prop]) !== norm(from)) drifted.push({ prop, expected: from ?? null, actual: live[prop] ?? null })
    }
  }
  return drifted
}

/**
 * A `create-entity` for an entity the graph already holds is refused: the apply would `CREATE` a second node. Reported
 * like a drifted property (`prop` «entity»), so the review shows it the same way and the entity is set aside, not applied.
 * This is what makes the order of the conversion of earlier absorptions safe (#158): a bundle that creates what we made
 * from an outline cannot be accepted before those nodes are removed.
 */
export async function checkEntityExists(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<DriftedProp[]> {
  if (!ops.some(o => o.op === 'create-entity')) return []
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) return []
  const [, kind, slug] = idMatch
  const rows = await runCypher<{ n: number }>(env, `MATCH ${nodePattern('n', kind, 'slug')} RETURN count(n) AS n`, { slug })
  return Number(rows[0]?.n ?? 0) > 0 ? [{ prop: 'entity', expected: null, actual: 'exists' }] : []
}

/**
 * Compare each set-description op's `expectedSha` with the sha of the live description of that order
 * (the stableSha of its parsed blocks; empty when there is none). Reported like a drifted property, so the
 * review shows it the same way: `prop` is «description <order>», `expected` and `actual` are the shas.
 */
export async function checkDescriptionDrift(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<DriftedProp[]> {
  const setOps = ops.filter((o): o is Extract<BundleOp, { op: 'set-description' | 'remove-description' }> => o.op === 'set-description' || o.op === 'remove-description')
  if (!setOps.length) return []
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) return []
  const [, kind, slug] = idMatch
  const rows = await runCypher<{ order: number; content: string | null }>(
    env,
    `MATCH ${nodePattern('e', kind, 'slug')}-[:HAS_CONTENT]->(d:Description)
     RETURN d.order AS order, d.content AS content`,
    { slug },
  )
  const drifted: DriftedProp[] = []
  for (const op of setOps) {
    const live = rows.find(r => Number(r.order) === op.order)
    const actual = live?.content ? await contentSha(live.content) : ''
    if (actual !== op.expectedSha) drifted.push({ prop: `description ${op.order}`, expected: op.expectedSha, actual })
  }
  return drifted
}

/**
 * What a working copy's ops were made from, against what is there now: a link's properties (`was`), a description's
 * sources (`expectedSourcesSha`) and a note (`expectedSha`). A bundle has none of these.
 */
export async function checkWorkingDrift(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<DriftedProp[]> {
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) return []
  const [, kind, slug] = idMatch
  const drifted: DriftedProp[] = []
  for (const op of ops) {
    if ((op.op === 'add-edge' || op.op === 'remove-edge') && op.was !== undefined) {
      const from = parseNodeRef(op.from)
      const to   = parseNodeRef(op.to)
      if (!from || !to) continue
      // A link with an id is found by it, wherever it leads now: an add may be moving it.
      const [row] = await runCypher<{ props: Record<string, unknown> }>(env, op.edgeId
        ? `MATCH ()-[r:\`${op.type}\`]->() WHERE ${edgeKey(op.type)} = $edgeId RETURN properties(r) AS props`
        : `MATCH ${nodePattern('a', from.kind, 'fromKey')}-[r:\`${op.type}\`]${arrowOf(op.type)}${nodePattern('b', to.kind, 'toKey')} RETURN properties(r) AS props`,
        { edgeId: op.edgeId ?? null, fromKey: from.key, toKey: to.key })
      const live = row?.props ?? null
      const same = op.was === null || live === null
        ? op.was === live
        : Object.entries(op.was).every(([k, v]) => norm(live[k]) === norm(v))
      if (!same) drifted.push({ prop: `${op.type} ${op.to}`, expected: op.was, actual: live })
    }
    if (op.op === 'set-description' && op.expectedSourcesSha !== undefined) {
      const actual = await sourcesSha(await readSources(env, nodePattern('e', kind, 'slug'), { slug }, op.order))
      if (actual !== op.expectedSourcesSha) drifted.push({ prop: `sources ${op.order}`, expected: op.expectedSourcesSha, actual })
    }
    if (op.op === 'set-crew') {
      const actual = await crewSha(await readCrew(env, slug, op.transport.slice(op.transport.indexOf(':') + 1)))
      if (actual !== op.expectedSha) drifted.push({ prop: `crew ${op.transport}`, expected: op.expectedSha, actual })
    }
    if (op.op === 'set-names') {
      const actual = await namesSha(await readNames(env, slug))
      if (actual !== op.expectedSha) drifted.push({ prop: 'names', expected: op.expectedSha, actual })
    }
    if (op.op === 'set-note') {
      const actual = await noteSha(await readNote(env, noteOwner(op, kind, slug), op.note, op.target))
      if (actual !== op.expectedSha) drifted.push({ prop: `${op.note} note ${op.target}`, expected: op.expectedSha, actual })
    }
  }
  return drifted
}

export interface DriftedBlock {
  blockPath:    string
  expectedSha:  string
  actualSha:    string
  currentValue: PtNode | null
}

/** Compare the user-supplied expectedShas against live block content. */
export async function checkDrift(
  env:           Neo4jEnv,
  entityId:      string,
  ops:           BundleOp[],
  expectedShas:  Record<string, string>,
): Promise<DriftedBlock[]> {
  const drifted: DriftedBlock[] = []
  for (const op of ops) {
    if (op.op !== 'modify-block') continue
    const expected = expectedShas[op.blockPath]
    if (typeof expected !== 'string') {
      drifted.push({ blockPath: op.blockPath, expectedSha: '', actualSha: '<missing-from-request>', currentValue: null })
      continue
    }
    const live = await readLiveBlock(env, entityId, op.blockPath)
    const actualSha = live === null ? '' : await stableSha(live)
    if (actualSha !== expected) {
      drifted.push({ blockPath: op.blockPath, expectedSha: expected, actualSha, currentValue: live })
    }
  }
  return drifted
}

/** Read the live PT block addressed by blockPath, or null if absent. */
export async function readLiveBlock(
  env:       Neo4jEnv,
  entityId:  string,
  blockPath: string,
): Promise<PtNode | null> {
  const idMatch = entityId.match(ENTITY_ID_RE)
  const pMatch  = blockPath.match(BLOCK_PATH_RE)
  if (!idMatch || !pMatch) return null
  const [, kind, slug]      = idMatch
  const [, sectionSlug, key] = pMatch

  // TODO: the section→Description mapping is approximate. Spec says
  // Description.id is `desc:<kind>:<slug>:<order>`; section identity
  // (heading slug → Description) needs validation against live data.
  // For v1, walk every Description on the entity and find the block by
  // _key — section slug is informational.
  void sectionSlug

  const rows = await runCypher<{ content: string | null }>(
    env,
    `MATCH ${nodePattern('e', kind, 'slug')}-[:HAS_CONTENT]->(d:Description)
     RETURN d.content AS content`,
    { slug },
  )

  for (const row of rows) {
    if (!row.content) continue
    try {
      const blocks = JSON.parse(row.content) as PtNode[]
      const found  = blocks.find((b) => b?._key === key)
      if (found) return found
    } catch {
      // malformed content, skip
    }
  }
  return null
}

/**
 * New links in the descriptions this entity's ops write that lead nowhere
 * (functions/_lib/link-guard.ts). Checked on accept, before anything is
 * applied, like drift. A link already in the stored description is left alone.
 */
export async function checkOpLinks(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<LinkProblem[]> {
  const written: string[] = []
  for (const op of ops) {
    if (op.op === 'modify-block') written.push(JSON.stringify([op.newValue]))
    else if (op.op === 'create-entity') for (const d of op.descriptions ?? []) written.push(d.content)
    else if (op.op === 'set-description') written.push(op.content)
  }
  if (!written.length) return []
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) return []
  const previous = await storedContents(env, { labels: [idMatch[1]], key: idMatch[2] })
  return (await judgeStored(env, previous, written)).blocked
}

/**
 * New links whose other end is not there (#472): the apply writes a link with `MATCH`, so it would write nothing and
 * report it as written. Checked on accept, before anything is applied. The entity the payload creates counts as there.
 * A removal is not asked about: a link to nothing is already gone.
 */
export async function checkMissingEnds(env: Neo4jEnv, entityId: string, ops: BundleOp[]): Promise<MissingLink[]> {
  const links: { type: string; from: string; to: string }[] = []
  for (const op of ops) {
    if (op.op === 'add-edge') links.push({ type: op.type, from: op.from, to: op.to })
    else if (op.op === 'create-entity') for (const e of op.edges ?? []) links.push({ type: e.type, from: entityId, to: e.to })
  }
  if (!links.length) return []

  const there = new Set<string>(ops.some(o => o.op === 'create-entity') ? [entityId] : [])
  const wanted = new Map<string, Set<string>>()  // kind → keys
  for (const ref of links.flatMap(l => [l.from, l.to])) {
    const node = there.has(ref) ? null : parseNodeRef(ref)
    if (node) wanted.set(node.kind, (wanted.get(node.kind) ?? new Set()).add(node.key))
  }
  for (const [kind, keys] of wanted) {
    const key = keyProp(kind)
    const rows = await runCypher<{ key: string }>(
      env, `MATCH (n:\`${kind}\`) WHERE n.${key} IN $keys RETURN n.${key} AS key`, { keys: [...keys] })
    for (const row of rows) there.add(`${kind}:${row.key}`)
  }

  // A malformed ref is never found, so it is refused like any other.
  return links
    .map(l => ({ ...l, missing: [l.from, l.to].filter(ref => !there.has(ref)) }))
    .filter(l => l.missing.length)
}

/**
 * Apply every op for one entity, in one transaction; a rename follows it, checked beforehand. The descriptions are read
 * before the transaction, which is safe with a single writer.
 *
 * Returns a summary suitable for the history-log entry.
 */
export interface ApplySummary {
  appliedOps:    string[]
  droppedEdges:  { type: string; from: string; to: string; reason: string }[]
}

export async function applyEntityOps(
  env:        Neo4jEnv,
  entityId:   string,
  payload:    EntityPayload,
  bundleId:   string,
  acceptedAt: string,
  by:         { actor: Actor; via: Channel },
): Promise<ApplySummary> {
  const idMatch = entityId.match(ENTITY_ID_RE)
  if (!idMatch) throw new Error(`entityId malformed: ${entityId}`)
  const [, kind, slug] = idMatch

  const summary: ApplySummary = { appliedOps: [], droppedEdges: [] }
  // Written on what this bundle creates, in the same transaction (docs/BUNDLE-FORMAT.md, #157).
  const stamp = originStamp(payload.derivedFrom, bundleId)
  // What an outline or a package bundle creates is a draft until an admin publishes it (#372). A bundle derived from a
  // Sanity document is the sync's own, and the sync creates what Sanity has as published.
  const createdState = 'sanityId' in payload.derivedFrom ? 'published' : 'draft'
  const txStatements: CypherStatement[] = []
  let rename: string | null = null

  for (const op of payload.ops) {
    switch (op.op) {
      case 'create-entity': {
        // A page cannot take over an old address (#96): the old slug still leads to the page that was renamed.
        if (await aliasTaken(env, op.kind, op.slug)) throw new Error(`create-entity: ${aliasTakenMessage(op.slug)}`)
        // Strip the descriptions field if Claude leaked it into props
        // (older malformed bundles) so it doesn't land as a node prop.
        const { descriptions: _drop, ...sanitizedProps } = op.props
        void _drop
        // A Source is keyed by `id`, every other kind by `slug` (entity-ref.ts `keyProp`).
        const key = keyProp(op.kind)
        txStatements.push({
          statement: `CREATE (n:\`${op.kind}\`) SET n = $props, n.${key} = $slug${PAGE_LABELS.includes(op.kind) ? ', n.id = randomUUID()' : ''}`,
          // Whatever the props say: a bundle cannot choose its entity's state (docs/SCHEMA.md, *Publication state*).
          parameters: { props: { ...sanitizedProps, ...stamp, ...(isEntityStateKind(op.kind) ? { state: createdState } : {}), [key]: op.slug }, slug: op.slug },
        })
        if (op.descriptions?.length) {
          for (const d of op.descriptions) {
            const descId = `desc:${op.kind}:${op.slug}:${d.order}`
            txStatements.push({
              statement:
                `MATCH ${nodePattern('n', op.kind, 'slug')}
                 CREATE (n)-[:HAS_CONTENT]->(:Description { id: $id, order: $order, content: $content })`,
              parameters: { slug: op.slug, id: descId, order: d.order, content: d.content },
            })
          }
        }
        if (op.edges) {
          for (const edge of op.edges) {
            const to = parseNodeRef(edge.to)
            if (!to) {
              summary.droppedEdges.push({ type: edge.type, from: entityId, to: edge.to, reason: 'malformed target id' })
              continue
            }
            txStatements.push({
              statement:
                `MATCH ${nodePattern('a', op.kind, 'fromSlug')}, ${nodePattern('b', to.kind, 'toKey')}
                 CREATE (a)-[r:\`${edge.type}\`]->(b) SET r = $props`,
              parameters: { fromSlug: op.slug, toKey: to.key, props: { ...edge.props, ...stamp } },
            })
          }
        }
        summary.appliedOps.push(`create ${entityId}${op.descriptions?.length ? ` (+${op.descriptions.length} descriptions)` : ''}`)
        break
      }
      case 'add-edge': {
        const from = parseNodeRef(op.from)
        const to   = parseNodeRef(op.to)
        if (!from || !to) throw new Error(`add-edge: malformed from/to (${op.from}, ${op.to})`)
        if (op.edgeId) {
          txStatements.push(keyedEdgeStatement(nodePattern('a', from.kind, 'fromKey'), nodePattern('b', to.kind, 'toKey'), op.type,
            { fromKey: from.key, toKey: to.key, edgeId: op.edgeId, props: op.props ?? {}, stamp }))
        } else txStatements.push({
          statement:
            `MATCH ${nodePattern('a', from.kind, 'fromKey')}, ${nodePattern('b', to.kind, 'toKey')}
             MERGE (a)-[r:\`${op.type}\`]${arrowOf(op.type)}(b)
             ON CREATE SET r += $stamp
             SET r += $props`,
          // The stamp only goes on an edge this op creates: an edge that was there is not this bundle's.
          parameters: { fromKey: from.key, toKey: to.key, props: op.props ?? {}, stamp },
        })
        summary.appliedOps.push(`+${op.type} ${op.from} → ${op.to}`)
        break
      }
      case 'remove-edge': {
        const from = parseNodeRef(op.from)
        const to   = parseNodeRef(op.to)
        if (!from || !to) throw new Error(`remove-edge: malformed from/to (${op.from}, ${op.to})`)
        txStatements.push({
          statement:
            `MATCH ${nodePattern('a', from.kind, 'fromKey')}-[r:\`${op.type}\`]${arrowOf(op.type)}${nodePattern('b', to.kind, 'toKey')}
             ${op.edgeId ? `WHERE ${edgeKey(op.type)} = $edgeId` : ''}
             DELETE r`,
          parameters: { fromKey: from.key, toKey: to.key, ...(op.edgeId ? { edgeId: op.edgeId } : {}) },
        })
        summary.appliedOps.push(`-${op.type} ${op.from} → ${op.to}`)
        break
      }
      case 'delete-entity': {
        // Its text, names and the notes about it first, while the edges that find them still exist (#187).
        txStatements.push(deleteOwnedStatement(kind, slug))
        // Its old addresses go with it: they would lead to a page that is gone (#96).
        txStatements.push({ statement: `MATCH (a:SlugAlias)-[:ALIAS_OF]->${nodePattern('n', kind, 'slug')} DETACH DELETE a`, parameters: { slug } })
        txStatements.push({
          statement: `MATCH ${nodePattern('n', kind, 'slug')} DETACH DELETE n`,
          parameters: { slug },
        })
        summary.appliedOps.push(`delete ${entityId}`)
        break
      }
      case 'obsolete-outline': {
        txStatements.push(archiveOutlineStatement({
          slug, at: acceptedAt, reason: op.reason, bundleId,
          sha: 'outlineRev' in payload.derivedFrom ? payload.derivedFrom.outlineRev : undefined,
        }))
        summary.appliedOps.push(`archive ${entityId}`)
        break
      }
      case 'set-props': {
        const set = Object.fromEntries(Object.entries(op.props).map(([k, v]) => [k, v.to ?? null]))
        // A page with an address of its own is renamed by the rename helper, after the rest: it keeps the old slug as an
        // alias and rewrites the links to it (#96). A kind without an address (a Source) just gets the property.
        const renameTo = routeOf(kind) && typeof set.slug === 'string' && set.slug !== slug ? set.slug : null
        if (renameTo) { rename = renameTo; delete set.slug }
        if (!Object.keys(set).length) break      // only the rename; it is reported when it runs
        txStatements.push({
          // A null in `SET n += map` removes that property.
          statement: `MATCH ${nodePattern('n', kind, 'slug')} SET n += $set`,
          parameters: { slug, set },
        })
        summary.appliedOps.push(`set ${Object.keys(set).join(', ')} on ${entityId}`)
        break
      }
      case 'modify-block':
      case 'set-description':
      case 'remove-description':
      case 'set-note':
      case 'set-names':
      case 'set-crew':
      case 'set-kind':
        // Handled below, after the entity and its links are there; set-kind last, as it relabels the entity.
        break
    }
  }

  // Links with an id of their own: their notes follow them.
  for (const type of new Set(payload.ops.flatMap(o => (o.op === 'add-edge' || o.op === 'remove-edge') && o.edgeId ? [o.type] : []))) {
    const of = (op: string) => payload.ops.flatMap(o => o.op === op && (o.op === 'add-edge' || o.op === 'remove-edge') && o.type === type && o.edgeId ? [o.edgeId] : [])
    txStatements.push(...noteUpkeepStatements(type, of('add-edge'), of('remove-edge')))
  }

  // Descriptions are read now and written with the rest, so that nothing is left half done. `contents` follows what the
  // statements so far will have made, starting with what a create in this payload brings.
  const contents = await descriptionsOf(env, kind, slug, payload.ops)
  for (const op of payload.ops) {
    if (op.op !== 'modify-block') continue
    txStatements.push(modifyBlockStatement(contents, `${kind}:${slug}`, op, bundleId, acceptedAt, await stableShaOfBlock(contents, op)))
    summary.appliedOps.push(`modify ${op.blockPath}`)
  }
  for (const op of payload.ops) {
    if (op.op === 'set-description') {
      txStatements.push(...await setDescriptionStatements(contents, kind, slug, op, bundleId, acceptedAt))
      summary.appliedOps.push(`description ${op.order} on ${entityId}`)
    }
    if (op.op === 'remove-description') {
      txStatements.push({
        statement:  `MATCH ${nodePattern('e', kind, 'slug')}-[:HAS_CONTENT]->(d:Description {order: $order}) DETACH DELETE d`,
        parameters: { slug, order: op.order },
      })
      summary.appliedOps.push(`remove description ${op.order} on ${entityId}`)
    }
    if (op.op === 'set-note') {
      txStatements.push(...noteStatements(noteOwner(op, kind, slug), op))
      summary.appliedOps.push(`${op.note} note ${op.target}`)
    }
    if (op.op === 'set-crew') {
      txStatements.push(...await crewOpStatements(env, kind, slug, op))
      summary.appliedOps.push(`crew ${op.transport}`)
    }
    if (op.op === 'set-names') {
      txStatements.push(...nameStatements(slug, op.names))
      summary.appliedOps.push(`names on ${entityId}`)
    }
  }

  const setKind = payload.ops.find((o): o is Extract<BundleOp, { op: 'set-kind' }> => o.op === 'set-kind')
  if (setKind && kind !== 'Operation' && kind !== 'Incident') throw new Error(`set-kind: ${entityId} is not an Operation/Incident`)

  // A removed link or entity can leave a crew assignment with nothing to stand on (functions/_lib/event-crew-cypher.ts).
  const breaksCrew = payload.ops.some(o =>
    (o.op === 'remove-edge' && ['USED', 'PARTICIPATED_IN', 'INVOLVED_IN'].includes(o.type)) || o.op === 'set-crew' ||
    (o.op === 'delete-entity' && ['Person', 'Transport', 'Operation', 'Incident'].includes(kind)))
  if (breaksCrew) txStatements.push({ statement: DROP_STRAY_CREW })

  // One :Change for the entity this bundle entry changes, by the door's own statement (#198). A Source is keyed by `id` and
  // the kinds without a state (roles, ranks) stay outside the log, as they do for the editors. A rename logs itself.
  const logged = keyProp(kind) === 'slug' && STATE_LABELS.includes(kind)
  const names = [...new Set(payload.ops.flatMap(o =>
    o.op === 'create-entity' ? [...Object.keys(o.props).filter(k => k !== 'slug' && k !== 'descriptions'), ...(o.descriptions?.length ? ['sections'] : []), ...(o.edges ?? []).map(e => `edge:${e.type}`)]
    : o.op === 'set-props' ? Object.keys(o.props).filter(k => k !== 'slug')
    : o.op === 'add-edge' || o.op === 'remove-edge' ? [`edge:${o.type}`]
    : o.op === 'modify-block' || o.op === 'set-description' || o.op === 'remove-description' ? ['sections']
    : o.op === 'set-note' ? [`note:${NOTE_KINDS[o.note].noteEdge}`]
    : o.op === 'set-names' ? ['names']
    : o.op === 'set-crew' ? ['crew']
    : o.op === 'set-kind' ? ['kind']
    : o.op === 'obsolete-outline' ? ['archived']
    : []))]
  const deleting = payload.ops.some(o => o.op === 'delete-entity')
  const action   = deleting ? 'deleted' : payload.ops.some(o => o.op === 'create-entity') ? 'created' : 'edited'
  const change   = changeStatement([kind], slug, { action, actor: by.actor, via: by.via, summary: names })
  const doesWrite = payload.ops.some(o => o.op !== 'set-props' || Object.keys(o.props).some(k => k !== 'slug'))
  if (logged && doesWrite) { if (deleting) txStatements.unshift(change); else txStatements.push(change) }

  // Relabel last — every statement above matches the entity by its current label.
  if (setKind && setKind.to !== kind) {
    txStatements.push({
      statement:  setKind.to === 'Incident' ? DEMOTE_TO_INCIDENT : PROMOTE_TO_OPERATION,
      parameters: { slugs: [slug] },
    })
    summary.appliedOps.push(`kind ${kind} → ${setKind.to}`)
  }

  // The rename is a transaction of its own, so ask first whether it will go through: nothing is written if it will not.
  if (rename) {
    const plan = await planRename(env, { label: kind, from: slug, to: rename })
    if ('error' in plan) throw new Error(`rename ${entityId} → ${rename}: ${plan.error}`)
  }

  if (txStatements.length) await runCypherTx(env, txStatements)

  // Rename after the rest, which all match the entity by its current slug (#96).
  if (rename) {
    // By now the entity has the kind it was changed to.
    const r = await renameSlug(env, { label: setKind?.to ?? kind, from: slug, to: rename }, by)
    if ('error' in r) throw new Error(`rename ${entityId} → ${rename}: ${r.error}`)
    summary.appliedOps.push(`rename ${entityId} → ${rename} (${r.descriptions} descriptions, ${r.links} links rewritten)`)
  }

  return summary
}

interface Held { descId: string; order: number; content: string | null }

/** The entity's descriptions as the ops will find them: the graph's, or the ones a create in the same payload brings. */
async function descriptionsOf(env: Neo4jEnv, kind: string, slug: string, ops: BundleOp[]): Promise<Held[]> {
  if (!ops.some(o => o.op === 'modify-block' || o.op === 'set-description')) return []
  const create = ops.find((o): o is Extract<BundleOp, { op: 'create-entity' }> => o.op === 'create-entity')
  if (create) return (create.descriptions ?? []).map(d => ({ descId: `desc:${create.kind}:${create.slug}:${d.order}`, order: d.order, content: d.content }))
  const rows = await runCypher<Held>(
    env,
    `MATCH ${nodePattern('e', kind, 'slug')}-[:HAS_CONTENT]->(d:Description)
     RETURN d.id AS descId, d.order AS order, d.content AS content`,
    { slug },
  )
  return rows.map(r => ({ ...r, order: Number(r.order) }))
}

/** The description holding the block a `modify-block` names, or null. */
function findBlock(contents: Held[], blockPath: string): { held: Held; blocks: PtNode[]; idx: number } | null {
  const key = blockPath.match(BLOCK_PATH_RE)?.[2]
  if (!key) return null
  for (const held of contents) {
    if (!held.content) continue
    try {
      const blocks = JSON.parse(held.content) as PtNode[]
      const idx    = blocks.findIndex((b) => b?._key === key)
      if (idx !== -1) return { held, blocks, idx }
    } catch { /* skip malformed */ }
  }
  return null
}

async function stableShaOfBlock(contents: Held[], op: Extract<BundleOp, { op: 'modify-block' }>): Promise<string> {
  const found = findBlock(contents, op.blockPath)
  return found ? stableSha(found.blocks[found.idx]) : ''
}

/**
 * Replace the whole content of the entity's Description with this `order`, or create it when there is none.
 * A replaced description keeps what was there, as every write does (docs/PROPOSALS.md, *Single-step revert*):
 * `previousValue` is the **whole content** (a JSON string of blocks) and `previousKind` says so, where a
 * modify-block keeps the one block it replaced (`previousKind: 'block'`).
 */
async function setDescriptionStatements(
  contents:   Held[],
  kind:       string,
  slug:       string,
  op:         Extract<BundleOp, { op: 'set-description' }>,
  bundleId:   string,
  acceptedAt: string,
): Promise<CypherStatement[]> {
  const there = contents.find(c => c.order === op.order)
  const descId = there?.descId ?? `desc:${kind}:${slug}:${op.order}`
  // Sources are written only when the op speaks of them: a bundle does not, and leaves them.
  const sources = op.citations !== undefined || op.sourcedFromId !== undefined
    ? sourceStatements('(d:Description {id: $descId})', { descId }, op.citations ?? [], op.sourcedFromId ?? null)
    : []
  if (!there) {
    contents.push({ descId, order: op.order, content: op.content })
    return [{
      statement:
        `MATCH ${nodePattern('e', kind, 'slug')}
         CREATE (e)-[:HAS_CONTENT]->(:Description { id: $id, order: $order, content: $content })`,
      parameters: { slug, id: descId, order: op.order, content: op.content },
    }, ...sources]
  }
  const previous = there.content
  there.content = op.content
  // The same text with other sources keeps the value before it.
  if (previous === op.content) return sources
  return [{
    statement:
      `MATCH (d:Description {id: $descId})
       SET d.content        = $content,
           d.previousValue  = $previousValue,
           d.previousSha    = $previousSha,
           d.previousAt     = $previousAt,
           d.previousSource = $previousSource,
           d.previousKind   = 'description'`,
    parameters: {
      descId,
      content:        op.content,
      previousValue:  previous ?? '',
      previousSha:    previous ? await contentSha(previous) : '',
      previousAt:     acceptedAt,
      previousSource: `proposal:${bundleId}`,
    },
  }, ...sources]
}

function modifyBlockStatement(
  contents:    Held[],
  entity:      string,
  op:          Extract<BundleOp, { op: 'modify-block' }>,
  bundleId:    string,
  acceptedAt:  string,
  previousSha: string,
): CypherStatement {
  const key = op.blockPath.match(BLOCK_PATH_RE)?.[2]
  if (!key) throw new Error(`modify-block: malformed blockPath ${op.blockPath}`)
  const target = findBlock(contents, op.blockPath)
  if (!target) throw new Error(`modify-block: no Description on ${entity} contains a block with _key="${key}"`)

  const previousJson = JSON.stringify(target.blocks[target.idx])
  target.blocks[target.idx] = op.newValue
  target.held.content = JSON.stringify(target.blocks)

  return {
    statement:
      `MATCH (d:Description {id: $descId})
       SET d.content        = $content,
           d.previousValue  = $previousValue,
           d.previousSha    = $previousSha,
           d.previousAt     = $previousAt,
           d.previousSource = $previousSource,
           d.previousKind   = 'block'`,
    parameters: {
      descId:         target.held.descId,
      content:        target.held.content,
      previousValue:  previousJson,
      previousSha,
      previousAt:     acceptedAt,
      previousSource: `proposal:${bundleId}`,
    },
  }
}

/* ────────────────────────── R2 helpers ────────────────────────── */

interface R2Like {
  PROPOSALS: R2Bucket
}

/** PUT with `If-None-Match: *` — fail if key exists (intent-lock semantics). */
export async function putIntentLock(
  bucket: R2Bucket,
  key:    string,
  body:   string,
): Promise<boolean> {
  const result = await bucket.put(key, body, {
    httpMetadata: { contentType: 'application/json' },
    onlyIf: { etagDoesNotMatch: '*' },
  })
  return result !== null
}

/** Append a bundleId to an index file with If-Match retry. Idempotent. */
export async function indexAdd(env: R2Like, key: string, bundleId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await env.PROPOSALS.get(key)
    let index: IndexFile
    let etag: string | undefined
    if (existing) {
      etag  = stripEtag(existing.httpEtag)
      index = await existing.json<IndexFile>()
      if (index.bundleIds.includes(bundleId)) return
    } else {
      index = { bundleIds: [] }
    }
    index.bundleIds.push(bundleId)
    const opts: R2PutOptions = {
      httpMetadata: { contentType: 'application/json' },
      onlyIf:       etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
    }
    const result = await env.PROPOSALS.put(key, JSON.stringify(index), opts)
    if (result) return
  }
  throw new Error(`indexAdd: conditional write failed after 3 attempts (${key})`)
}

/** Remove a bundleId from an index file with If-Match retry. Idempotent. */
export async function indexRemove(env: R2Like, key: string, bundleId: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await env.PROPOSALS.get(key)
    if (!existing) return  // nothing to remove
    const etag    = stripEtag(existing.httpEtag)
    const index   = await existing.json<IndexFile>()
    const filtered = index.bundleIds.filter((b) => b !== bundleId)
    if (filtered.length === index.bundleIds.length) return  // wasn't there

    const next: IndexFile = { bundleIds: filtered }
    const opts: R2PutOptions = {
      httpMetadata: { contentType: 'application/json' },
      onlyIf:       { etagMatches: etag },
    }
    if (filtered.length === 0) {
      // Keep the (empty) index file rather than delete — simpler invariant
      // for readers, who treat absent and empty-array equivalently.
    }
    const result = await env.PROPOSALS.put(key, JSON.stringify(next), opts)
    if (result) return
  }
  throw new Error(`indexRemove: conditional write failed after 3 attempts (${key})`)
}

/**
 * Patch the manifest's entity status with If-Match retry. Returns the
 * post-update manifest so the caller can decide bundleClosed / archive.
 */
export async function manifestSetStatus(
  env:       R2Like,
  bundleId:  string,
  entityId:  string,
  status:    'accepted' | 'denied' | 'drifted',
  refusal?:  DriftedProp[],
): Promise<BundleManifest> {
  const key = `proposals/bundles/${bundleId}/manifest.json`
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await env.PROPOSALS.get(key)
    if (!existing) throw new Error(`manifestSetStatus: bundle ${bundleId} not found`)
    const etag     = stripEtag(existing.httpEtag)
    const manifest = await existing.json<BundleManifest>()
    const ent      = manifest.entities.find((e) => e.entityId === entityId)
    if (!ent)      throw new Error(`manifestSetStatus: entity ${entityId} not in bundle ${bundleId}`)
    ent.status     = status
    if (refusal?.length) ent.refusal = refusal
    const result   = await env.PROPOSALS.put(key, JSON.stringify(manifest), {
      httpMetadata: { contentType: 'application/json' },
      onlyIf:       { etagMatches: etag },
    })
    if (result) return manifest
  }
  throw new Error(`manifestSetStatus: conditional write failed after 3 attempts`)
}

/**
 * Accept refused an entity for a reason that will not go away (it exists, a property changed): set it aside, with the
 * reason, so the bundle does not count it as waiting and the reviewer can see why. It leaves the open-bundle lists like a
 * decided entity does (#185): its record becomes `drifted` (#273). The reviewer can still deny it.
 */
export async function setAside(env: R2Like, bundleId: string, entityId: string, refusal: DriftedProp[]): Promise<BundleManifest> {
  const manifest = await manifestSetStatus(env, bundleId, entityId, 'drifted', refusal)
  await setRecordStatusSafe(env.PROPOSALS, entityId, bundleId, 'drifted')
  if (bundleCounts(manifest.entities).pending === 0) await indexRemove(env, sourceIndexKey(manifest), bundleId)
  return manifest
}

/** R2's `httpEtag` returns the HTTP-quoted form (`"abc"`); the conditional
 *  put's `etagMatches` rejects the quotes. Strip them. */
function stripEtag(etag: string): string {
  return etag.replace(/^"(.*)"$/, '$1')
}
