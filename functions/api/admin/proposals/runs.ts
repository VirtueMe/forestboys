/**
 * GET /api/admin/proposals/runs[?outline=<slug>] — the analysis runs (#338), newest first. One listing with the objects' custom
 * metadata: no record is read. Admin-session-gated.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { listRuns } from '~/_lib/analysis-run-store.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { routeOf } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  PROPOSALS:      R2Bucket
  milorg_users?:  D1Database
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)
  const outline = new URL(request.url).searchParams.get('outline') ?? undefined
  if (outline !== undefined && !/^[a-z0-9-]+$/.test(outline)) return json({ error: 'Invalid outline' }, 400)
  try {
    return json({ runs: await listRuns(env.PROPOSALS, outline, await renamedOutlines(env)) })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

/** Old outline slugs and where they lead now. Without the graph the runs are still listed, under the slugs they have. */
async function renamedOutlines(env: Env): Promise<Map<string, string>> {
  try {
    const rows = await runCypher<{ from: string; to: string }>(env, `
      MATCH (a:SlugAlias {route: $route})-[:ALIAS_OF]->(n:Outline) RETURN a.slug AS from, n.slug AS to`,
    { route: routeOf('Outline')! }, 'Read')
    return new Map(rows.map(r => [r.from, r.to]))
  } catch (e) {
    console.error('outline aliases not read:', (e as Error).message)
    return new Map()
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
