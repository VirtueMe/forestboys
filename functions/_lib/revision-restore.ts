/**
 * Going back to an earlier published version (#520): it is written to the graph at once, as a new revision. Unpublished
 * edits are dropped, once the graph has the restore; saves are refused while it runs.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from './neo4j.ts'
import { forApply, isStub, type Entity, type WorkingFailure } from './entity-working.ts'
import { contentKey, readContent, readRevision, withHistory } from './revisions.ts'
import { holdCopy } from './working-copies.ts'
import { loadPageIndex } from './working-refs.ts'
import { namesSha } from './names.ts'
import type { BundleOp } from './bundle-validate.ts'
import type { Actor } from './entity-facade.ts'
import type { RevisionContent } from '../../src/utils/revisions.ts'
import { referredKeys, toSlugs } from '../../src/utils/workingRefs.ts'
import { applyEntityOps, type BundleOp as ApplyOp } from '../api/admin/proposals/_apply.ts'

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** The ops that turn `now` into `then`, links still by id. */
async function opsBetween(now: RevisionContent, then: RevisionContent): Promise<BundleOp[]> {
  const ops: BundleOp[] = []
  const props: Record<string, { from: unknown; to: unknown }> = {}
  for (const key of new Set([...Object.keys(now.props), ...Object.keys(then.props)])) {
    if (!same(now.props[key], then.props[key])) props[key] = { from: now.props[key] ?? null, to: then.props[key] ?? null }
  }
  if (Object.keys(props).length) ops.push({ op: 'set-props', props })
  for (const s of then.sections) {
    if (same(now.sections.find(n => n.order === s.order), s)) continue
    ops.push({ op: 'set-description', order: s.order, content: s.content, citations: s.citations, sourcedFromId: s.sourcedFromId, expectedSha: '' })
  }
  for (const s of now.sections) {
    if (!then.sections.some(t => t.order === s.order)) ops.push({ op: 'remove-description', order: s.order, expectedSha: '' })
  }
  if (!same(now.names, then.names)) {
    const names = then.names as unknown as Extract<BundleOp, { op: 'set-names' }>['names']
    ops.push({ op: 'set-names', names, expectedSha: await namesSha(names) })
  }
  return ops
}

export async function restoreRevision(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, at: string, actor: Actor,
): Promise<{ applied: string[] } | WorkingFailure> {
  const revision = await readRevision(bucket, entity.kind, entity.id, at)
  if (!revision) return { error: 'Finnes ikke: versjonen', status: 404 }
  if (revision.state !== 'published') return { error: 'Bare publiserte versjoner kan gjenopprettes.', status: 409 }
  if (isStub(entity.props) || entity.props.state === 'draft') return { error: 'Siden er ikke publisert. Publiser den først.', status: 409 }

  const hold = await holdCopy(bucket, entity.kind, entity.id)
  if (!hold) return { error: 'Siden lagres eller publiseres akkurat nå. Prøv igjen om litt.', status: 409 }
  try {
    const now = await readContent(env, entity)
    if (await contentKey(now) === await contentKey(revision)) {
      await hold.release()
      return { error: 'Siden er allerede slik som denne versjonen.', status: 409 }
    }
    const draft = await opsBetween(now, revision)
    const { value, missing } = toSlugs(draft, await loadPageIndex(env, referredKeys(draft)))
    if (missing.length) {
      await hold.release()
      return { error: `Versjonen viser til sider som ikke finnes lenger: ${missing.join(', ')}`, status: 409 }
    }
    const entityId = `${entity.label}:${entity.slug}`
    const ops: ApplyOp[] = forApply(value, entity)
    const when = new Date(revision.at).toLocaleDateString('nb-NO', { timeZone: 'Europe/Oslo' })
    const summary = await withHistory(env, bucket, entityId, { actor, channel: 'restore', summary: `Gjenopprettet versjonen fra ${when}` }, () =>
      applyEntityOps(env, entityId,
        { entityId, ops, derivedFrom: { sanityId: '', sanityRev: '' }, source: 'editor', generatedAt: new Date().toISOString() },
        `restore:${entity.kind}:${entity.id}`, new Date().toISOString(), { actor, via: 'editor' }))
    // Once the graph has it the restore is done, whatever fails after: the edits it drops can still be discarded.
    await hold.remove().catch(e => console.error('[revisions] waiting edits not removed:', e))
    return { applied: summary.appliedOps }
  } catch (e) {
    await hold.release()
    return { error: (e as Error).message, status: 502 }
  }
}
