/**
 * Restore an entity from the trash (#519): POST /api/admin/deleted/<kind>/<slug>/<at>/restore
 * It comes back as a draft with its text, names, old addresses, crew and relationships; a relationship to something that is
 * gone since is left out and reported in `skipped`. Refused when the slug is taken. Admins only. docs/TRASH.md.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { failure, restoreFromTrash } from '~/_lib/trash.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; PROPOSALS?: R2Bucket }

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  try {
    const res = await restoreFromTrash(env, String(params.kind), String(params.slug), String(params.at), actorOf(guard))
    waitUntil(invalidateSitemap(env))
    return new Response(JSON.stringify(res), { headers: { 'Content-Type': 'application/json' } })
  } catch (e) {
    return failure(e)
  }
}
