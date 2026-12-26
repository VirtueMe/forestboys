/**
 * PATCH /api/admin/<location|station>/:slug/stays — save the STATIONED_AT links into a place to its working copy (#585,
 * header `X-Working-Etag`), from the place side (e.g. a whole camp roster at once).
 *
 * Body: { stays: [{ id?, personSlug, role?, startDate?, endDate?, sourceRefs? }] }
 * Returns: { ok, etag, ids } — stay ids in input order (new stays get fresh ids).
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireAdmin } from './require-admin.ts'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { actorOf } from './entity-facade.ts'
import { saveRelations, type Link } from './entity-working-relations.ts'
import { json, onEntity, seenEtag } from './working-request.ts'
import { stayFieldError, stayRefs, type PlaceKind, type StayInput } from './stays.ts'
import { findInvalidRole } from './role-scopes.ts'
import { unknownSources } from './source-refs.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }
interface Body { stays?: (StayInput & { personSlug?: string })[] }

export const placeStaysHandler = (kind: PlaceKind): PagesFunction<Env> => async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  if (!Array.isArray(body.stays)) return json({ error: 'stays must be an array' }, 400)

  const stays: (Link & { props: { role: string | null; startDate: string | null; endDate: string | null; sourceRefs: string[] } })[] = []
  for (const s of body.stays) {
    if (typeof s.personSlug !== 'string' || !s.personSlug) return json({ error: 'Bad personSlug' }, 400)
    const err = stayFieldError(s)
    if (err) return json({ error: err }, 400)
    stays.push({
      label: 'Person', slug: s.personSlug, edgeId: s.id ?? undefined,
      props: { role: s.role ?? null, startDate: s.startDate ?? null, endDate: s.endDate ?? null, sourceRefs: stayRefs(s) },
    })
  }

  return onEntity(env, kind, String(params.slug), async (place) => {
    const badRole = await findInvalidRole(env, 'stationed', stays.map(s => s.props.role))
    if (badRole) return json({ error: `Ukjent rolle for denne koblingen: ${badRole}` }, 400)
    const missing = await runCypher<{ slug: string }>(env, `
      UNWIND $slugs AS slug
      OPTIONAL MATCH (p:Person {slug: slug})
      WITH slug, p WHERE p IS NULL
      RETURN slug`, { slugs: stays.map(s => s.slug) }, 'Read')
    if (missing.length) return json({ error: `Finnes ikke: ${missing.map(m => `person:${m.slug}`).join(', ')}` }, 400)
    const missingSources = await unknownSources(env, stays.flatMap(s => s.props.sourceRefs))
    if (missingSources.length) return json({ error: `Kilden finnes ikke: ${missingSources.join(', ')}` }, 400)
    return saveRelations(env, env.WORKING, place, seenEtag(request), actorOf(guard), `${kind}Stays`, stays)
  })
}
