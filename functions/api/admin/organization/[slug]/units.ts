/**
 * PATCH /api/admin/organization/:slug/units — save the PART_OF edges from Units
 * into this Organization to the working copy (#627, header `X-Working-Etag`).
 * Each incoming entry carries role; the list's order is the units' order.
 * Description is modelled separately as a Description node via
 * HAS_MEMBER_UNIT_NOTE — see /member-unit-note/:unitSlug.
 *
 * Body: { units: [{ unitSlug, role?, order? }, ...] }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { findInvalidRole } from '~/_lib/role-scopes.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface UnitInput {
  unitSlug: string
  role?:    string | null
  order?:   number | null
}

interface Body {
  units?: UnitInput[]
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const units = body.units
  if (!Array.isArray(units)) return json({ error: 'units must be an array' }, 400)

  for (const u of units) {
    if (typeof u.unitSlug !== 'string' || !u.unitSlug) return json({ error: 'Bad unitSlug' }, 400)
    if (u.order !== undefined && u.order !== null && (!Number.isInteger(u.order) || u.order < 0)) {
      return json({ error: `Bad order: ${u.order}` }, 400)
    }
  }

  try {
    const badRole = await findInvalidRole(env, 'part-of', units.map(u => u.role))
    if (badRole) return json({ error: `Ukjent rolle for denne koblingen: ${badRole}` }, 400)
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }

  return onEntity(env, 'organization', slug, async (organization) => {
    // The list is sent in its order; `order` in the body is not read.
    const out = await saveRelations(env, env.WORKING, organization, seenEtag(request), actorOf(guard), 'orgUnits',
      units.map(u => ({ label: 'Unit', slug: u.unitSlug, props: { role: u.role ?? null } })))
    return 'error' in out ? out : { count: units.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
