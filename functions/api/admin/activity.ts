/**
 * GET /api/admin/activity — what was created, edited and deleted in the app, from the `:Change` log (#199). Admins only.
 *
 *   ?from=YYYY-MM-DD   first Norwegian day (default: yesterday)
 *   &days=1..31        how many days (default 1)
 *   &kind= &action= &actor= &via=   filters
 *
 * → { ok, from, days, range, summary, facets, entities, truncated, listTruncated }   (functions/_lib/activity-query.ts)
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { parseParams } from '~/_lib/activity.ts'
import { loadActivity, type ActivityEnv } from '~/_lib/activity-query.ts'

interface Env extends ActivityEnv { SESSION_SECRET: string }

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const parsed = parseParams(new URL(request.url).searchParams)
  if (!parsed.ok) return json({ error: parsed.error }, 400)
  try {
    return json({ ok: true, ...await loadActivity(env, parsed.params) })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
}
