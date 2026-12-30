/**
 * PATCH /api/admin/organization/:slug/incidents — save the set of Incidents
 * ORCHESTRATED_BY this Organization to the working copy (#627, header `X-Working-Etag`).
 *
 * Body: { incidents: [{ incidentSlug }, ...] }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body {
  incidents?: { incidentSlug: string }[]
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const incidents = body.incidents
  if (!Array.isArray(incidents)) return json({ error: 'incidents must be an array' }, 400)
  for (const i of incidents) {
    if (typeof i.incidentSlug !== 'string' || !i.incidentSlug) return json({ error: 'Bad incidentSlug' }, 400)
  }

  return onEntity(env, 'organization', slug, async (organization) => {
    const out = await saveRelations(env, env.WORKING, organization, seenEtag(request), actorOf(guard), 'orgIncidents',
      incidents.map(i => ({ label: 'Incident', slug: i.incidentSlug })))
    return 'error' in out ? out : { count: incidents.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
