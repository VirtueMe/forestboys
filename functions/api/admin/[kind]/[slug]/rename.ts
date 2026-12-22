/**
 * POST /api/admin/<kind>/<slug>/rename — change a page's slug (#456, #287), on `renameSlug` (#96): the old address keeps
 * working, links to it are rewritten, and what an outline produced follows. Every kind with an edit header but the event,
 * which renames with its other fields (api/admin/event/<slug>).
 *
 * Body: { slug: string }  →  { ok, slug, descriptions, links, skipped }
 * 409 when the slug is taken, or a bundle (for an outline also a bot job) is open for the page.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { renameSlug } from '~/_lib/slug-rename.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { checkRename } from '~/_lib/rename-block.ts'
import { renameLabel } from '~/_lib/rename-label.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  PROPOSALS?:     R2Bucket
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)
  const label = renameLabel(String(params.kind))
  if (!label) return json({ error: `Unknown kind: ${String(params.kind)}` }, 400)
  const from = String(params.slug)
  const body = await request.json<{ slug?: unknown }>().catch(() => null)
  if (!body || typeof body.slug !== 'string') return json({ error: 'slug required' }, 400)

  try {
    const check = await checkRename(env, env.PROPOSALS, { label, from, to: body.slug })
    if ('error' in check) return json({ error: check.error }, check.status)
    const r = await renameSlug(env, { label, from, to: body.slug }, { actor: actorOf(guard), via: 'editor' })
    if ('error' in r) return json({ error: r.error }, r.status)
    waitUntil(invalidateSitemap(env))
    return json({ ok: true, slug: r.to, descriptions: r.descriptions, links: r.links, skipped: r.skipped })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
