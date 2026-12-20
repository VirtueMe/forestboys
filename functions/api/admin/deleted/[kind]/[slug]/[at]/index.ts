/**
 * Delete an entity for good (#519): DELETE /api/admin/deleted/<kind>/<slug>/<at>
 * The snapshot is removed and the slug is free again. Cannot be undone. Admins only. docs/TRASH.md.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { failure, purgeFromTrash } from '~/_lib/trash.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; PROPOSALS?: R2Bucket }

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  try {
    await purgeFromTrash(env, String(params.kind), String(params.slug), String(params.at))
    return new Response(JSON.stringify({ ok: true }), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    return failure(e)
  }
}
