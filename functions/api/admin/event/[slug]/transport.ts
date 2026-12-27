/**
 * PATCH /api/admin/event/:slug/transport — replace the set of Transport
 * (aircraft, vessels) used in this Operation or Incident.
 *
 * Body: { transport: [{ transportSlug }] }
 *
 *   (Operation|Incident)-[:USED]->(Transport)
 *
 * The list is saved to the event's working copy (#584, #610). Publishing keeps the edges to Transport that stay (their
 * `role` and `sourceRef` survive), orders them by list position and takes a removed transport's crew with it.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING: R2Bucket
}

interface TransportInput { transportSlug: string }
interface Body { transport?: TransportInput[] }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const transport = body.transport
  if (!Array.isArray(transport)) return json({ error: 'transport must be an array' }, 400)

  for (const t of transport) {
    if (typeof t.transportSlug !== 'string' || !t.transportSlug) {
      return json({ error: 'Bad transportSlug' }, 400)
    }
  }
  const slugs = transport.map(t => t.transportSlug)

  return onEntity(env, 'event', slug, event => saveRelations(
    env, env.WORKING, event, seenEtag(request), actorOf(guard), 'eventTransport', slugs.map(s => ({ label: 'Transport', slug: s }))))
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
