/**
 * Delete an entity for good (#519): DELETE /api/admin/deleted/<kind>/<slug>/<at>
 * The snapshot is removed and the slug is free again. Cannot be undone. Admins only. docs/TRASH.md.
 * `?images=1` also deletes the entity's photos that nothing else uses, with their files (#524).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { failure, purgeFromTrash } from '~/_lib/trash.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; PROPOSALS?: R2Bucket; IMAGES?: R2Bucket }

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  try {
    const images = new URL(request.url).searchParams.get('images') === '1'
    const res = await purgeFromTrash(env, String(params.kind), String(params.slug), String(params.at), { images })
    return new Response(JSON.stringify({ ok: true, ...res }), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    return failure(e)
  }
}
