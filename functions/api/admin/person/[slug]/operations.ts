/**
 * PATCH /api/admin/person/:slug/operations — save to the working copy (#539) the person's PARTICIPATED_IN edges.
 *
 * Body: { operations: [{ operationSlug }] }
 *
 *   (Person)-[:PARTICIPATED_IN]->(Operation)
 *
 * The edge carries no metadata; the Operation node owns codeName + dates.
 * Per-person descriptions live on HAS_OPERATION_NOTE → Description.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface OperationInput {
  operationSlug: string
}

interface Body {
  operations?: OperationInput[]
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
    if (typeof o.operationSlug !== 'string' || !o.operationSlug) {
      return json({ error: 'Bad operationSlug' }, 400)
    }
  }

  return onEntity(env, 'person', slug, async (person) => {
    const out = await saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'operations',
      operations.map(o => ({ label: 'Operation', slug: o.operationSlug })))
    return 'error' in out ? out : { count: operations.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
