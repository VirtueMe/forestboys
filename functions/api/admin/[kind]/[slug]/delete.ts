/**
 * Delete an entity into the trash (#519), for every kind with an edit header.
 *
 * GET  /api/admin/<kind>/<slug>/delete   →  the plan: what goes with the entity, and what stops the delete
 * POST /api/admin/<kind>/<slug>/delete   →  { ok, trash }: the snapshot is written first, then the graph is cleared
 *
 * A published entity has to be unpublished first, and an open bundle that touches it decided. Admins only.
 * Restore and delete for good are under /api/admin/deleted. docs/TRASH.md.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { deleteToTrash, failure, planDelete } from '~/_lib/trash.ts'
import { SLUG_RE } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  PROPOSALS?:     R2Bucket
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  const slug = String(params.slug)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)
  try {
    return json({ ok: true, plan: await planDelete(env, String(params.kind), slug) })
  } catch (e) {
    return failure(e)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  const slug = String(params.slug)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)
  try {
    const trash = await deleteToTrash(env, String(params.kind), slug, { id: guard.id, name: guard.name })
    waitUntil(invalidateSitemap(env))
    return json({ ok: true, trash })
  } catch (e) {
    return failure(e)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
