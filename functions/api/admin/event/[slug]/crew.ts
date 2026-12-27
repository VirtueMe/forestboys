/**
 * PATCH /api/admin/event/:slug/crew — replace the crew of one transport on
 * this Operation or Incident.
 *
 * Body: { transportSlug, crew: [{ id?, personSlug, role? }] }
 * Returns: { ok, ids } — assignment ids in input order (new rows get fresh ids).
 *
 * The crew is saved to the event's working copy (#584, #610, functions/_lib/working-crew.ts).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import type { EventCrewInput } from '~/_lib/event-crew.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveCrew } from '~/_lib/working-crew.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING: R2Bucket
}

interface Body {
  transportSlug?: string
  crew?:          EventCrewInput[]
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  if (typeof body.transportSlug !== 'string' || !body.transportSlug) return json({ error: 'Bad transportSlug' }, 400)
  if (!Array.isArray(body.crew)) return json({ error: 'crew must be an array' }, 400)

  const { transportSlug, crew } = body
  return onEntity(env, 'event', String(params.slug), event =>
    saveCrew(env, env.WORKING, event, seenEtag(request), actorOf(guard), transportSlug, crew))
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
