/**
 * GET /api/admin/proposals/runs — the analysis runs (#338), newest first. One listing with the objects' custom
 * metadata: no record is read. Admin-session-gated.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { listRuns } from '~/_lib/analysis-run-store.ts'

interface Env {
  SESSION_SECRET: string
  PROPOSALS:      R2Bucket
  milorg_users?:  D1Database
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)
  try {
    return json({ runs: await listRuns(env.PROPOSALS) })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
