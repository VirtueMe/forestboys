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
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveNote, stayOwner } from '~/_lib/entity-working-relations.ts'
import { onEntity, pageHeader, PERSON_HEADER, seenEtag } from '~/_lib/working-request.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { STAY_NOTE, parseSections, writeEdgeNote } from '~/_lib/edge-note.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const sections = parseSections(await request.json().catch(() => null))
  if (typeof sections === 'string') return json({ error: sections }, 400)

  // From the person's own page it is saved to the working copy (#539).
  const personSlug = request.headers.get(PERSON_HEADER)
  if (personSlug) {
    return onEntity(env, 'person', personSlug, async (person) => {
      const out = await saveNote(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'stay', String(params.stayId), sections)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

  // From a place's page it is saved to the place's copy (#585): the note is still the person's.
  for (const kind of ['location', 'station'] as const) {
    const placeSlug = request.headers.get(pageHeader(kind))
    if (!placeSlug) continue
    return onEntity(env, kind, placeSlug, async (place) => {
      const stayId = String(params.stayId)
      const owner = await stayOwner(env, env.WORKING, place, stayId)
      // A stay that was added and taken off again took its note with it: there is nothing to clear.
      if (!owner) return sections.length ? json({ error: `Finnes ikke: ${stayId}` }, 404) : { count: 0 }
      const out = await saveNote(env, env.WORKING, place, seenEtag(request), actorOf(guard), 'stay', stayId, sections, owner)
      return 'error' in out ? out : { count: sections.length, etag: out.etag }
    })
  }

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
