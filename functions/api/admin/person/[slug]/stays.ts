/**
 * PATCH /api/admin/person/:slug/stays — save a Person's STATIONED_AT links to the working copy (#539).
 *
 * Body: { stays: [{ id?, place: 'location:<slug>' | 'station:<slug>', role?, startDate?, endDate?, sourceRefs? }] }
 * Returns: { ok, ids } — stay ids in input order (new stays get fresh ids).
 *
 * See functions/_lib/entity-working-relations.ts for state handling.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations, type Link } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { parsePlace, PLACE_LABEL, stayFieldError, stayRefs, type StayInput } from '~/_lib/stays.ts'
import { findInvalidRole } from '~/_lib/role-scopes.ts'
import { unknownSources } from '~/_lib/source-refs.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body {
  stays?: (StayInput & { place?: string })[]
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const personSlug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  if (!Array.isArray(body.stays)) return json({ error: 'stays must be an array' }, 400)

  const stays: (Link & { props: { role: string | null; startDate: string | null; endDate: string | null; sourceRefs: string[] } })[] = []
  for (const s of body.stays) {
    const place = parsePlace(s.place)
    if (!place) return json({ error: `Bad place: ${String(s.place)}` }, 400)
    const err = stayFieldError(s)
    if (err) return json({ error: err }, 400)
    stays.push({
      label: PLACE_LABEL[place.kind], slug: place.slug, edgeId: s.id ?? undefined,
      props: { role: s.role ?? null, startDate: s.startDate ?? null, endDate: s.endDate ?? null, sourceRefs: stayRefs(s) },
    })
  }

  return onEntity(env, 'person', personSlug, async (person) => {
    const badRole = await findInvalidRole(env, 'stationed', stays.map(s => s.props.role))
    if (badRole) return json({ error: `Ukjent rolle for denne koblingen: ${badRole}` }, 400)
    const missing = await runCypher<{ ref: string }>(env, `
      UNWIND $places AS x
      OPTIONAL MATCH (pl:Location|Station {slug: x.slug}) WHERE x.label IN labels(pl)
      WITH x, pl WHERE pl IS NULL
      RETURN toLower(x.label) + ':' + x.slug AS ref`, { places: stays.map(s => ({ label: s.label, slug: s.slug })) }, 'Read')
    if (missing.length) return json({ error: `Finnes ikke: ${missing.map(m => m.ref).join(', ')}` }, 400)
    const missingSources = await unknownSources(env, stays.flatMap(s => s.props.sourceRefs))
    if (missingSources.length) return json({ error: `Kilden finnes ikke: ${missingSources.join(', ')}` }, 400)
    return saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'stays', stays)
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
