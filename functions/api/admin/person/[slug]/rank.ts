/**
 * PATCH /api/admin/person/:slug/rank — save the rank the person is known by to the working copy (#539)
 * (docs/PERSON-RANKS.md R1): exactly one `(Person)-[:RANK]->(Rank)`.
 *
 * Body: { rankSlug }
 *
 * Published, it is `verified` with sourceRef 'admin-edit'; the Sanity sync
 * only updates a RANK whose sourceRef is still the migration's, so this
 * takes precedence over later name changes in Sanity (they go to review).
 * A known rank makes the person a soldier, unless the type was chosen in
 * the editor (`type_sourceRef: 'admin-edit'`).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<{ rankSlug?: unknown }>().catch(() => null)
  if (!body || typeof body.rankSlug !== 'string' || !body.rankSlug) return json({ error: 'Bad rankSlug' }, 400)

  const rankSlug = body.rankSlug
  return onEntity(env, 'person', slug, async (person) => {
    const [rank] = await runCypher(env, `MATCH (rk:Rank {slug: $rankSlug}) RETURN rk.slug AS slug`, { rankSlug }, 'Read')
    if (!rank) return json({ error: `Finnes ikke: grad ${rankSlug}` }, 404)
    const out = await saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'rank', [{ label: 'Rank', slug: rankSlug }])
    return 'error' in out ? out : { etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
