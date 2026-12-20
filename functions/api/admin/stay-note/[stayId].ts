/**
 * PATCH /api/admin/stay-note/:stayId
 *
 * Replace-all the note sections for one stay (one STATIONED_AT edge):
 *
 *   (Person)-[:HAS_STATIONED_NOTE]->(Description {stayId})-[:ABOUT_PLACE]->(place)
 *
 * Keyed by the edge's `id`, not the place, so two stays at the same place
 * keep separate notes. See functions/_lib/edge-note.ts.
 *
 * Body: { sections: [{ order, content, citations?, sourcedFromId? }, ...] }
 * Empty sections clears the note.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { STAY_NOTE, parseSections, writeEdgeNote } from '~/_lib/edge-note.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const sections = parseSections(await request.json().catch(() => null))
  if (typeof sections === 'string') return json({ error: sections }, 400)

  try {
    const out = await writeEdgeNote(env, STAY_NOTE, String(params.stayId), sections, { actor: actorOf(guard), via: 'editor' })
    return 'error' in out ? json({ error: out.error }, out.status) : json(out)
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
