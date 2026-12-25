/**
 * PATCH /api/admin/person/:slug/incidents — save to the working copy (#539) the person's INVOLVED_IN edges.
 *
 * Body: { incidents: [{ incidentSlug }] }
 *
 *   (Person)-[:INVOLVED_IN]->(Incident)
 *
 * The edge carries no metadata; the Incident itself owns date + attribution.
 * Per-person descriptions live on HAS_INCIDENT_NOTE → Description.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface IncidentInput {
  incidentSlug: string
}

interface Body {
  incidents?: IncidentInput[]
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
    if (typeof i.incidentSlug !== 'string' || !i.incidentSlug) {
      return json({ error: 'Bad incidentSlug' }, 400)
    }
  }

  return onEntity(env, 'person', slug, async (person) => {
    const out = await saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'incidents',
      incidents.map(i => ({ label: 'Incident', slug: i.incidentSlug })))
    return 'error' in out ? out : { count: incidents.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
