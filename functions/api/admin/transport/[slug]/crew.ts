/**
 * PATCH /api/admin/transport/:slug/crew — save the CREW_OF links into this Transport to its working copy (#626, header
 * `X-Working-Etag`): one per stint, so a person can serve twice or change role. A role has to fit the transport's kind as
 * saved, published or not.
 *
 * Body: { crew: [{ id?, personSlug, role?, startDate?, endDate? }] }
 * Returns: { ok, etag, ids } — link ids in input order (new rows get fresh ids).
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { loadCopy } from '~/_lib/entity-working.ts'
import { saveRelations, type Link } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { findInvalidRole } from '~/_lib/role-scopes.ts'
import { findMisfitRole } from '~/_lib/crew-kind.ts'
import { periodError } from '~/_lib/period.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface CrewInput {
  id?:         string | null
  personSlug?: string
  role?:       string | null
  startDate?:  string | null
  endDate?:    string | null
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<{ crew?: CrewInput[] }>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const { crew } = body
  if (!Array.isArray(crew)) return json({ error: 'crew must be an array' }, 400)

  const links: Link[] = []
  for (const c of crew) {
    if (typeof c.personSlug !== 'string' || !c.personSlug) return json({ error: 'Bad personSlug' }, 400)
    if (c.id !== null && c.id !== undefined && (typeof c.id !== 'string' || !c.id)) return json({ error: 'Ugyldig id' }, 400)
    const period = periodError(c.startDate, c.endDate)
    if (period) return json({ error: period }, 400)
    links.push({
      label: 'Person', slug: c.personSlug, edgeId: c.id ?? undefined,
      props: { role: c.role || null, startDate: c.startDate || null, endDate: c.endDate || null },
    })
  }
  const given = links.flatMap(l => l.edgeId ? [l.edgeId] : [])
  if (new Set(given).size !== given.length) return json({ error: 'Samme id på to rader' }, 400)

  return onEntity(env, 'transport', String(params.slug), async (transport) => {
    const roles = crew.map(c => c.role)
    const badRole = await findInvalidRole(env, 'crew', roles)
    if (badRole) return json({ error: `Ukjent rolle for mannskap: ${badRole}` }, 400)
    const { copy } = await loadCopy(env.WORKING, transport)
    const saved = copy.ops.find(o => o.op === 'set-props')
    const kind = saved?.op === 'set-props' && saved.props.kind ? saved.props.kind.to : undefined
    const misfit = await findMisfitRole(env, transport.slug, roles, kind)
    if (misfit) return json({ error: misfit }, 400)
    const missing = await runCypher<{ slug: string }>(env, `
      UNWIND $slugs AS slug
      OPTIONAL MATCH (p:Person {slug: slug})
      WITH slug, p WHERE p IS NULL
      RETURN slug`, { slugs: [...new Set(links.map(l => l.slug))] }, 'Read')
    if (missing.length) return json({ error: `Finnes ikke: ${missing.map(m => `person:${m.slug}`).join(', ')}` }, 400)
    return saveRelations(env, env.WORKING, transport, seenEtag(request), actorOf(guard), 'crew', links)
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
