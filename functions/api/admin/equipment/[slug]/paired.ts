/**
 * PATCH /api/admin/equipment/:slug/paired — save the EquipmentType's PAIRED_WITH set to its working copy (#626, header
 * `X-Working-Etag`).
 *
 * Body: { paired: [{ equipmentSlug: string }, ...] }
 * Returns: { ok, etag, ids }
 *
 * PAIRED_WITH is symmetric (Eureka ↔ Rebecca): pieces that only work together. It is stored as a single directed edge per
 * pair and read, compared and removed in both directions. Unknown slugs and self-pairing are skipped.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }

interface Body { paired?: Array<{ equipmentSlug?: unknown }> }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<Body>().catch(() => null)
  if (!body || !Array.isArray(body.paired)) return json({ error: 'paired must be an array' }, 400)

  const targets: string[] = []
  for (const p of body.paired) {
    if (typeof p.equipmentSlug !== 'string' || !p.equipmentSlug) return json({ error: 'Bad equipmentSlug' }, 400)
    targets.push(p.equipmentSlug)
  }

  return onEntity(env, 'equipment', String(params.slug), equipment => saveRelations(
    env, env.WORKING, equipment, seenEtag(request), actorOf(guard), 'equipmentPaired',
    targets.map(slug => ({ label: 'EquipmentType', slug })),
  ))
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
