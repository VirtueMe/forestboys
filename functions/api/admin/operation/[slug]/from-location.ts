/**
 * PATCH /api/admin/operation/:slug/from-location — set or clear the
 * single Location an Operation departs from.
 *
 * Body: { locationSlug: string | null }
 *
 *   (Operation)-[:FROM]->(Location)
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string }
interface Body { locationSlug?: string | null }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const target = body.locationSlug
  if (target !== null && (typeof target !== 'string' || !target)) {
    return json({ error: 'locationSlug must be a non-empty string or null' }, 400)
  }

  try {
    const res = await updateEntity(env, {
      labels: ['Operation'], slug, actor: actorOf(guard), via: 'editor', summary: ['edge:FROM'],
      extra: [
        { statement: `
      MATCH (op:Operation {slug: $slug})-[r:FROM]->(:Location) DELETE r
    `, parameters: { slug } },
        ...(target ? [{ statement: `
        MATCH (op:Operation {slug: $slug})
        OPTIONAL MATCH (l:Location {slug: $target})
        FOREACH (_ IN CASE WHEN l IS NOT NULL THEN [1] ELSE [] END |
          MERGE (op)-[:FROM]->(l)
        )
      `, parameters: { slug, target } }] : []),
      ],
    })
    if (res === 'missing') return json({ error: 'Finnes ikke: operation ' + slug }, 404)
    return json({ ok: true, locationSlug: target ?? null })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
