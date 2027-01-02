/**
 * POST /api/admin/proposals/<bundleId>/accept-all
 *
 * Topologically sort the bundle's create-entity ops by their inter-entity
 * edge dependencies, then accept each pending entity in order via the
 * same logic as the per-entity endpoint. Outline (obsolete-outline) is
 * accepted last, after all non-Outline entities are decided — same as
 * the per-entity flow's auto-archive.
 *
 * Returns a summary: which entities were accepted / skipped / failed.
 *
 * Body: { message?: string } — applied to every accepted entity's
 * history log.
 */

import { withHistory } from '~/_lib/revisions.ts'
import { invalidateSitemap, opsChangeUrls, type SitemapBinding } from '~/_lib/sitemap.ts'
import { requireAdmin } from '~/_lib/require-admin.ts'
import {
  applyEntityOps,
  checkOpLinks,
  archiveOutlineStatement,
  checkDescriptionDrift,
  checkEntityExists,
  checkMissingEnds,
  checkPropDrift,
  ENTITY_ID_RE,
  indexRemove,
  manifestSetStatus,
  putIntentLock,
  setAside,
  type BundleManifest,
  type EntityPayload,
} from '~/api/admin/proposals/_apply.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { sourceIndexKey } from '~/_lib/bundle-origin.ts'
import { bundleCounts } from '../../../../../src/utils/bundleStatus.ts'
import { missingLinksText, refusalsText } from '../../../../../src/utils/refusalText.ts'
import { refsNeededFirst } from '../../../../../src/utils/acceptOrder.ts'
import { actorOf, recordEvent } from '~/_lib/bundle-events.ts'
import { refreshRow } from '~/_lib/bundle-index.ts'
import { setRecordStatusSafe } from '~/_lib/entity-records.ts'
import { WAITING_COPY, hasWaitingCopy } from '~/_lib/entity-working.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  PROPOSALS:      R2Bucket
  WORKING?:       R2Bucket
}

const BUNDLE_ID_RE = /^bundle:[a-z0-9-]+:[0-9TZ:.-]+$/

interface Body { message?: unknown }

interface AcceptResult {
  entityId: string
  status:   'accepted' | 'skipped' | 'failed'
  reason?:  string
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  const actor = actorOf(guard)
  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)

  const bundleId = decodeURIComponent(String(params.bundleId))
  if (!BUNDLE_ID_RE.test(bundleId)) return json({ error: 'bundleId malformed' }, 400)

  const body = await request.json<Body>().catch((): Body => ({}))
  const message = typeof body.message === 'string' ? body.message : null

  const manifestObj = await env.PROPOSALS.get(`proposals/bundles/${bundleId}/manifest.json`)
  if (!manifestObj) return json({ error: 'Bundle not found' }, 404)
  const manifest = await manifestObj.json<BundleManifest>()

  // Load every payload up front so we can topo-sort by edges.
  const payloads = new Map<string, EntityPayload>()
  for (const ent of manifest.entities) {
    const obj = await env.PROPOSALS.get(`proposals/bundles/${bundleId}/entity/${ent.entityId}.json`)
    if (obj) payloads.set(ent.entityId, await obj.json<EntityPayload>())
  }

  const order = topoSort(manifest, payloads)
  const results: AcceptResult[] = []

  for (const entityId of order) {
    const ent = manifest.entities.find((e) => e.entityId === entityId)
    if (!ent) continue
    if (ent.status !== 'pending') {
      results.push({ entityId, status: 'skipped', reason: `already ${ent.status}` })
      continue
    }
    const payload = payloads.get(entityId)
    if (!payload) {
      results.push({ entityId, status: 'failed', reason: 'payload missing' })
      continue
    }

    if (await hasWaitingCopy(env, env.WORKING, entityId)) {
      results.push({ entityId, status: 'failed', reason: WAITING_COPY })
      continue
    }

    // Field values changed since the proposal was made → leave it for a per-entity look.
    const driftedProps = [...await checkEntityExists(env, entityId, payload.ops), ...await checkPropDrift(env, entityId, payload.ops), ...await checkDescriptionDrift(env, entityId, payload.ops)]
    if (driftedProps.length) {
      await setAside(env, bundleId, entityId, driftedProps)
      results.push({ entityId, status: 'failed', reason: refusalsText(driftedProps) })
      continue
    }

    const missing = await checkMissingEnds(env, entityId, payload.ops)
    if (missing.length) {
      results.push({ entityId, status: 'failed', reason: missingLinksText(missing) })
      continue
    }

    const badLinks = await checkOpLinks(env, entityId, payload.ops)
    if (badLinks.length) {
      results.push({ entityId, status: 'failed', reason: `lenker som ikke fungerer: ${badLinks.map(l => `«${l.text}» → ${l.stored || '(tom)'}`).join(', ')}` })
      continue
    }

    const acceptedAt = new Date().toISOString()
    const intentKey  = `proposals/bundles/${bundleId}/accepted/${entityId.replace(':', '-')}-${acceptedAt}.json`
    const locked = await putIntentLock(env.PROPOSALS, intentKey,
      JSON.stringify({ entityId, bundleId, acceptedAt, actor, message, ops: payload.ops }))
    if (!locked) {
      results.push({ entityId, status: 'failed', reason: 'concurrent accept in flight' })
      continue
    }

    try {
      const summary = await withHistory(env, env.WORKING, entityId, { actor: { id: guard.id, name: guard.name }, channel: 'bundle', bundleId, ops: payload.ops },
        () => applyEntityOps(env, entityId, payload, bundleId, acceptedAt, { actor: { id: guard.id, name: guard.name }, via: 'bundle' }))
      if (opsChangeUrls(payload.ops)) waitUntil(invalidateSitemap(env))
      await env.PROPOSALS.put(
        `history/${entityId}/${acceptedAt}-apply.json`,
        JSON.stringify({ kind: 'apply', entityId, bundleId, acceptedAt, actor, message, summary }),
        { httpMetadata: { contentType: 'application/json' } },
      )
      await manifestSetStatus(env, bundleId, entityId, 'accepted')
      await setRecordStatusSafe(env.PROPOSALS, entityId, bundleId, 'accepted')

      // If this is the outline and it has obsolete-outline, archive it.
      const m = entityId.match(ENTITY_ID_RE)
      if (m && m[1] === 'Outline') {
        const archiveOp = payload.ops.find((o) => o.op === 'obsolete-outline')
        if (archiveOp && archiveOp.op === 'obsolete-outline') {
          const archive = archiveOutlineStatement({ slug: m[2], at: acceptedAt, reason: archiveOp.reason, sha: manifest.outlineRev, bundleId })
          await runCypher(env, archive.statement, archive.parameters)
        }
      }

      results.push({ entityId, status: 'accepted' })
    } catch (e) {
      results.push({ entityId, status: 'failed', reason: (e as Error).message })
    }
  }

  // One event for the whole run: a bundle of 287 entities must not write 287 objects.
  await recordEvent(env.PROPOSALS, bundleId, actor, {
    kind:     'accepted-all',
    accepted: results.filter((r) => r.status === 'accepted').map((r) => r.entityId),
    refused:  results.filter((r) => r.status === 'failed').map((r) => ({ entityId: r.entityId, why: r.reason ?? 'ukjent grunn' })),
  })

  await refreshRow(env.PROPOSALS, bundleId)

  // Final manifest read so the caller sees the post-state.
  const finalObj      = await env.PROPOSALS.get(`proposals/bundles/${bundleId}/manifest.json`)
  const finalManifest = finalObj ? await finalObj.json<BundleManifest>() : manifest
  const remainingPending = bundleCounts(finalManifest.entities).pending
  if (remainingPending === 0) {
    await indexRemove(env, sourceIndexKey(finalManifest), bundleId)
  }

  return json({ bundleId, results, remainingPending, bundleClosed: remainingPending === 0 })
}

/**
 * Kahn's algorithm: edge T → E means "T must be accepted before E"
 * (because T is an end of a link E writes). Outline entities sort
 * to the end so the obsolete-outline op fires after every non-Outline
 * sibling is accepted.
 */
function topoSort(manifest: BundleManifest, payloads: Map<string, EntityPayload>): string[] {
  const ids = manifest.entities.map((e) => e.entityId)
  const created = new Set(ids)
  const incoming = new Map<string, Set<string>>()  // E → {T1, T2}
  for (const id of ids) incoming.set(id, new Set())

  for (const id of ids) {
    const payload = payloads.get(id)
    if (!payload) continue
    for (const t of refsNeededFirst(payload.ops)) {
      if (created.has(t) && t !== id) incoming.get(id)!.add(t)
    }
  }

  const isOutline = (id: string) => id.startsWith('Outline:')
  const out: string[] = []
  const ready: string[] = ids.filter((id) => incoming.get(id)!.size === 0 && !isOutline(id))
  while (ready.length) {
    ready.sort()
    const next = ready.shift()!
    out.push(next)
    for (const id of ids) {
      const inc = incoming.get(id)!
      if (inc.delete(next) && inc.size === 0 && !isOutline(id) && !out.includes(id) && !ready.includes(id)) {
        ready.push(id)
      }
    }
  }
  // Append any remaining (cycles) plus all Outlines last.
  for (const id of ids) {
    if (!out.includes(id) && !isOutline(id)) out.push(id)
  }
  for (const id of ids) {
    if (isOutline(id) && !out.includes(id)) out.push(id)
  }
  return out
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
