/**
 * PATCH /api/admin/organization/:slug/operations — save the set of Operations
 * ORCHESTRATED_BY this Organization to the working copy (#627, header `X-Working-Etag`).
 *
 * Body: { operations: [{ operationSlug }, ...] }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body {
  operations?: { operationSlug: string }[]
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const operations = body.operations
  if (!Array.isArray(operations)) return json({ error: 'operations must be an array' }, 400)
  for (const o of operations) {
    if (typeof o.operationSlug !== 'string' || !o.operationSlug) return json({ error: 'Bad operationSlug' }, 400)
  }

  return onEntity(env, 'organization', slug, async (organization) => {
    const out = await saveRelations(env, env.WORKING, organization, seenEtag(request), actorOf(guard), 'orgOperations',
      operations.map(o => ({ label: 'Operation', slug: o.operationSlug })))
    return 'error' in out ? out : { count: operations.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
