/**
 * PATCH /api/admin/person/:slug/attendances — save to the working copy (#539) the person's ATTENDED edges on a Person.
 *
 * Body: { attendances: [{ unitSlug, startDate?, endDate? }] }
 *
 * Course attendance is a distinct concern from organisational membership:
 *   (Person)-[:ATTENDED {startDate, endDate}]->(Unit { type: "course" })
 *
 * Unknown slugs silently skip. Non-course Units also silently skip so admins
 * can't accidentally wire a membership via this endpoint. Saved as a difference
 * (saveEdgeSet): an attendance that stays keeps its `order` in the course.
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

interface AttendanceInput {
  unitSlug:   string
  startDate?: string | null
  endDate?:   string | null
  passed?:    boolean | null
}

interface Body {
  attendances?: AttendanceInput[]
}

function isDateOrNull(v: unknown): v is string | null {
  if (v === null || v === undefined) return true
  return typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const attendances = body.attendances
  if (!Array.isArray(attendances)) return json({ error: 'attendances must be an array' }, 400)

  for (const a of attendances) {
    if (typeof a.unitSlug !== 'string' || !a.unitSlug) return json({ error: 'Bad unitSlug' }, 400)
    if (!isDateOrNull(a.startDate)) return json({ error: `Bad startDate: ${String(a.startDate)}` }, 400)
    if (!isDateOrNull(a.endDate))   return json({ error: `Bad endDate: ${String(a.endDate)}` }, 400)
    if (a.passed !== undefined && a.passed !== null && typeof a.passed !== 'boolean') {
      return json({ error: `Bad passed: ${String(a.passed)}` }, 400)
    }
  }

  return onEntity(env, 'person', slug, async (person) => {
    const out = await saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'attendances',
      attendances.map(a => ({
        label: 'Unit', slug: a.unitSlug,
        props: { startDate: a.startDate ?? null, endDate: a.endDate ?? null, passed: a.passed ?? null },
      })))
    return 'error' in out ? out : { count: attendances.length, etag: out.etag }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
