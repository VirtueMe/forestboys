/**
 * Writing and reading a page's history (#520, format in src/utils/revisions.ts). The graph is written first and the
 * revision read back from it: a failed R2 write is logged and is a gap in the history, never a failed save.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { KIND_LABELS, copiedProps } from './duplicate.ts'
import { labelExpr } from './entity-images.ts'
import { entitySections, findEntity, isStub, type Entity } from './entity-working.ts'
import { loadPageIndex } from './working-refs.ts'
import { readNames } from './names.ts'
import { stableSha } from './stable-sha.ts'
import { FIELD_LABELS } from '../../src/utils/fieldLabels.ts'
import type { BundleOp } from './bundle-validate.ts'
import type { Actor } from './entity-facade.ts'
import type { WorkingKind } from '../../src/utils/workingCopy.ts'
import { contentToIds, referredKeys } from '../../src/utils/workingRefs.ts'
import {
  revisionKey, revisionPrefix,
  type Revision, type RevisionChannel, type RevisionContent, type RevisionLink, type RevisionSummary,
} from '../../src/utils/revisions.ts'

export async function readContent(env: Neo4jEnv, entity: Entity): Promise<RevisionContent> {
  const sections = await entitySections(env, entity)
  const ix = await loadPageIndex(env, referredKeys([], sections.map(s => s.content)))
  return {
    props:    copiedProps(entity.props),
    sections: sections.map(s => ({
      order: s.order, content: contentToIds(s.content, ix),
      citations: [...s.citations].sort((a, b) => a.sourceId.localeCompare(b.sourceId)), sourcedFromId: s.sourcedFromId ?? null,
    })),
    names: entity.kind === 'station' ? (await readNames(env, entity.slug)).map(n => ({ ...n })) : [],
  }
}

export const contentKey = (c: RevisionContent) => stableSha([c.props, c.sections, c.names])

/** Newest first, from the metadata alone: no revision is read. */
export async function listRevisions(bucket: R2Bucket, kind: WorkingKind, id: string): Promise<RevisionSummary[]> {
  const out: RevisionSummary[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix: revisionPrefix(kind, id), cursor, include: ['customMetadata'] })
    for (const o of page.objects) {
      const m = o.customMetadata
      if (m?.at) out.push({
        at: m.at, actor: m.actor ?? '', channel: m.channel as RevisionChannel, state: m.state === 'draft' ? 'draft' : 'published',
        summary: m.summary ?? '', ...(m.bundleId ? { bundleId: m.bundleId } : {}),
      })
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

export async function readRevision(bucket: R2Bucket, kind: WorkingKind, id: string, at: string): Promise<Revision | null> {
  const o = await bucket.get(revisionKey(kind, id, at))
  return o ? o.json<Revision>() : null
}

async function write(bucket: R2Bucket, r: Revision): Promise<void> {
  await bucket.put(revisionKey(r.kind, r.id, r.at), JSON.stringify(r), {
    httpMetadata:   { contentType: 'application/json' },
    // R2 holds about 2 KB of metadata, so the texts are cut: they are only shown in the list.
    customMetadata: {
      at: r.at, actor: r.actor.slice(0, 100), channel: r.channel, state: r.state, summary: r.summary.slice(0, 500),
      ...(r.bundleId ? { bundleId: r.bundleId.slice(0, 200) } : {}),
    },
  })
}

/** The page with this id, whatever its slug and label are now. */
async function entityById(env: Neo4jEnv, kind: WorkingKind, id: string): Promise<Entity | null> {
  const [row] = await runCypher<{ slug: string }>(env,
    `MATCH (n:${labelExpr(...KIND_LABELS[kind])} {id: $id}) RETURN n.slug AS slug`, { id }, 'Read')
  return row ? findEntity(env, kind, row.slug) : null
}

const show = (v: unknown): string => {
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return 'tomt'
  const text = Array.isArray(v) ? v.join(', ') : typeof v === 'string' ? v : JSON.stringify(v)
  return text.length > 40 ? `${text.slice(0, 40)}…` : text
}
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** «Hjem: Oslo → Bergen · Beskrivelse endret · lagt til: Kari». */
function summarize(before: Revision | null, after: RevisionContent, state: string, links: RevisionLink[], notes: number): string {
  const parts: string[] = []
  if (before) {
    if (before.state !== state) parts.push(state === 'published' ? 'Publisert' : 'Avpublisert')
    for (const key of new Set([...Object.keys(before.props), ...Object.keys(after.props)])) {
      const [was, now] = [before.props[key], after.props[key]]
      if (!same(was, now)) parts.push(`${FIELD_LABELS[key] ?? key}: ${show(was)} → ${show(now)}`)
    }
    if (!same(before.sections, after.sections)) parts.push('Beskrivelse endret')
    if (!same(before.names, after.names)) parts.push('Andre navn endret')
  }
  for (const [action, word] of [['add', 'lagt til'], ['remove', 'fjernet']] as const) {
    const names = links.filter(l => l.action === action).map(l => l.name)
    if (names.length) parts.push(`${word}: ${names.length > 3 ? `${names.length} koblinger` : names.join(', ')}`)
  }
  if (notes) parts.push('Notat endret')
  return parts.join(' · ') || 'Publisert'
}

/** The links a publish or a bundle added and took away, each with the other page's name. */
async function linksOf(env: Neo4jEnv, self: string, ops: readonly BundleOp[]): Promise<RevisionLink[]> {
  const edges = ops.flatMap(o => o.op === 'add-edge' || o.op === 'remove-edge'
    ? [{ action: o.op === 'add-edge' ? 'add' as const : 'remove' as const, type: o.type, other: o.to === self ? o.from : o.to }]
    : [])
  if (!edges.length) return []
  const rows = await runCypher<{ ref: string; name: string | null }>(env, `
    MATCH (t) WHERE t.slug IS NOT NULL
    WITH t, [l IN labels(t) WHERE l + ':' + t.slug IN $refs | l + ':' + t.slug] AS hit WHERE size(hit) > 0
    RETURN hit[0] AS ref, coalesce(t.canonicalName, t.codeName, t.title, t.name) AS name`, { refs: edges.map(e => e.other) }, 'Read')
  const names = new Map(rows.map(r => [r.ref, r.name]))
  return edges.map(e => ({ ...e, name: names.get(e.other) ?? e.other.slice(e.other.indexOf(':') + 1) }))
}

/**
 * When the content a page has now was made: its newest Sanity stamp, or a later edit in the change log. Nothing where the
 * page has neither.
 */
async function contentDate(env: Neo4jEnv, entity: Entity): Promise<string | undefined> {
  const edits = await runCypher<{ at: string }>(env,
    `MATCH (c:Change {entityId: $ref}) RETURN c.at AS at`, { ref: `${entity.label}:${entity.slug}` }, 'Read')
  const dates = [entity.props.sanityUpdatedAt, entity.props.description_sanityUpdatedAt, entity.props.links_sanityUpdatedAt, ...edits.map(e => e.at)]
    .map(d => typeof d === 'string' ? Date.parse(d) : NaN).filter(t => !Number.isNaN(t))
  return dates.length ? new Date(Math.max(...dates)).toISOString() : undefined
}

export interface RevisionMeta {
  actor:     Actor
  channel:   RevisionChannel
  bundleId?: string
  /** What was applied, for the links and notes in the revision. */
  ops?:      readonly BundleOp[]
  /** In place of the summary worked out from the change. */
  summary?:  string
  /** When the content is from, where that is not now. */
  at?:       string
}

/** Keep the page as it is now. Nothing is written when it is as the newest revision and no link or note changed. */
async function record(env: Neo4jEnv, bucket: R2Bucket, entity: Entity, meta: RevisionMeta): Promise<void> {
  const content = await readContent(env, entity)
  const [newest] = await listRevisions(bucket, entity.kind, entity.id)
  const before = newest ? await readRevision(bucket, entity.kind, entity.id, newest.at) : null
  const state = entity.props.state === 'draft' ? 'draft' : 'published'
  const ops = meta.ops ?? []
  const links = await linksOf(env, `${entity.label}:${entity.slug}`, ops)
  const notes = ops.filter(o => o.op === 'set-note' || o.op === 'set-crew').length
  if (before && before.state === state && !links.length && !notes && await contentKey(before) === await contentKey(content)) return

  await write(bucket, {
    schemaVersion: 1, kind: entity.kind, id: entity.id,
    at: meta.at ?? new Date().toISOString(), actor: meta.actor.name ?? meta.actor.id, actorId: String(meta.actor.id),
    channel: meta.channel, state, ...(meta.bundleId ? { bundleId: meta.bundleId } : {}),
    summary: meta.summary ?? (meta.channel === 'initial' ? 'Slik siden var før historikken' : summarize(before, content, state, links, notes)),
    links, ...content,
  })
}

const KIND_OF = (label: string) => (Object.keys(KIND_LABELS) as WorkingKind[]).find(k => KIND_LABELS[k].includes(label))

/**
 * Run a write that publishes a page, and keep the history around it. `ref` is `Label:slug` as it is before the write. A
 * page that has been published and has no history yet gets its content saved first, so there is always a «before».
 */
export async function withHistory<T>(
  env: Neo4jEnv, bucket: R2Bucket | undefined, ref: string, meta: RevisionMeta, write_: () => Promise<T>,
): Promise<T> {
  const [label, slug] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]
  const kind = KIND_OF(label)
  if (!bucket || !kind) return write_()

  let id: string | null = null
  try {
    const entity = await findEntity(env, kind, slug)
    id = entity?.id ?? null
    if (entity && !isStub(entity.props) && entity.props.state !== 'draft' && !(await listRevisions(bucket, kind, entity.id)).length) {
      await record(env, bucket, entity, { actor: meta.actor, channel: 'initial', at: await contentDate(env, entity) })
    }
  } catch (e) {
    console.error(`[revisions] before ${ref}:`, e)
  }

  const out = await write_()

  try {
    // By id where the page was there: the write may have renamed it.
    const entity = id ? await entityById(env, kind, id) : await findEntity(env, kind, slug)
    if (entity && !isStub(entity.props)) await record(env, bucket, entity, meta)
  } catch (e) {
    console.error(`[revisions] after ${ref}:`, e)
  }
  return out
}
