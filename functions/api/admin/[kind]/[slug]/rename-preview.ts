/**
 * POST /api/admin/<kind>/<slug>/rename-preview — what a rename of this page's slug would change (#456, #287). Writes
 * nothing.
 *
 * Body: { slug: string }  →  { ok, from, to, descriptions, links, restoresAlias }
 * or { error } with the status the rename itself would answer (409 when the slug is taken, or something is open for the page).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { planRename } from '~/_lib/slug-rename.ts'
import { renameBlock } from '~/_lib/rename-block.ts'
import { renameLabel } from '~/_lib/rename-label.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  PROPOSALS?:     R2Bucket
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)
  const label = renameLabel(String(params.kind))
  if (!label) return json({ error: `Unknown kind: ${String(params.kind)}` }, 400)
  const from = String(params.slug)
  const body = await request.json<{ slug?: unknown }>().catch(() => null)
  if (!body || typeof body.slug !== 'string') return json({ error: 'slug required' }, 400)

  try {
    const plan = await planRename(env, { label, from, to: body.slug })
    if ('error' in plan) return json({ error: plan.error }, plan.status)
    const blocked = await renameBlock(env.PROPOSALS, label, from)
    if (blocked) return json({ error: blocked }, 409)
    return json({
      ok: true, from: plan.from, to: plan.to,
      descriptions:  plan.rewrites.length,
      links:         plan.rewrites.reduce((n, r) => n + r.links, 0),
      restoresAlias: plan.restoresAlias,
    })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
