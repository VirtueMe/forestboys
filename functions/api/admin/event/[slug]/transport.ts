/**
 * PATCH /api/admin/event/:slug/transport — replace the set of Transport
 * (aircraft, vessels) used in this Operation or Incident.
 *
 * Body: { transport: [{ transportSlug }] }
 *
 *   (Operation|Incident)-[:USED]->(Transport)
 *
 * Edges to Transport that stay in the list are kept (their `role` and
 * `sourceRef` survive) and get `order` = the list position; the rest are removed. USED edges to
 * EquipmentType are not touched.
 *
 * An Operation's list is saved to its working copy (#584); an Incident's is written to the graph.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'
import { DROP_STRAY_CREW } from '~/_lib/event-crew-cypher.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { isOperation } from '~/_lib/event-save.ts'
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

  try {
    if (await isOperation(env, slug)) return await onEntity(env, 'event', slug, event => saveRelations(
      env, env.WORKING, event, seenEtag(request), actorOf(guard), 'eventTransport', slugs.map(s => ({ label: 'Transport', slug: s }))))

    const res = await updateEntity(env, {
      labels: ['Operation', 'Incident'], slug, actor: actorOf(guard), via: 'editor', summary: ['edge:USED'],
      extra: [
        { statement: `
      MATCH (e:Operation|Incident {slug: $slug})-[r:USED]->(t:Transport)
      WHERE NOT t.slug IN $slugs
      DELETE r`, parameters: { slug, slugs } },
        ...(slugs.length ? [{ statement: `
        MATCH (e:Operation|Incident {slug: $slug})
        UNWIND range(0, size($slugs) - 1) AS i
        OPTIONAL MATCH (t:Transport {slug: $slugs[i]})
        FOREACH (_ IN CASE WHEN t IS NOT NULL THEN [1] ELSE [] END |
          MERGE (e)-[r:USED]->(t)
          SET r.order = i + 1
        )`, parameters: { slug, slugs } }] : []),
        // A transport taken off the event takes its crew assignments with it.
        { statement: DROP_STRAY_CREW },
      ],
    })
    if (res === 'missing') return json({ error: 'Finnes ikke: event ' + slug }, 404)
    return json({ ok: true, count: slugs.length })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
