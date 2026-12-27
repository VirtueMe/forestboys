/**
 * PATCH /api/admin/event/:slug — update scalar fields on an Incident or
 * Operation. The endpoint is kind-agnostic: body carries { name, date,
 * slug } and the server routes `name` to `title` (Incident) or
 * `codeName` (Operation) based on the node's label.
 *
 * Body:
 *   { name?: string, date?: string | null, slug?: string }
 *
 * Slug rename: validates shape + collision against any other Incident/
 * Operation. Edges survive (Neo4j keys edges by node identity, not
 * property).
 *
 * Response: { name, date, slug, kind }
 *
 * The fields are saved to the event's working copy (#584, #610): the new address is live when it is published.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { checkRename } from '~/_lib/rename-block.ts'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  PROPOSALS?:     R2Bucket
  WORKING:        R2Bucket
}

interface Body {
  name?: string
  date?: string | null
  slug?: string
}

const SLUG_RE = /^[a-z0-9-]+$/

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

  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
    return json({ error: 'name must be a non-empty string' }, 400)
  }
  if (body.date !== undefined && !isDateOrNull(body.date)) {
    return json({ error: `Bad date: ${String(body.date)}` }, 400)
  }
  if (body.slug !== undefined) {
    if (typeof body.slug !== 'string' || !SLUG_RE.test(body.slug)) {
      return json({ error: 'slug må være små bokstaver, tall og bindestrek' }, 400)
    }
    if (body.slug === 'new') return json({ error: 'slug "new" er reservert' }, 400)
  }

  try {
    const [current] = await runCypher<{ kind: 'incident' | 'operation' | null }>(env, `
      MATCH (n {slug: $slug})
      WHERE n:Incident OR n:Operation
      RETURN CASE WHEN 'Operation' IN labels(n) THEN 'operation' ELSE 'incident' END AS kind
    `, { slug })
    if (!current?.kind) return json({ error: 'Node not found or not an Incident/Operation' }, 404)

    // Validated first, so a refused slug leaves the other fields alone.
    const label    = current.kind === 'operation' ? 'Operation' : 'Incident'
    const renaming = body.slug !== undefined && body.slug !== slug
    if (renaming) {
      if (!env.PROPOSALS) return json({ error: 'PROPOSALS R2 binding missing' }, 500)
      const check = await checkRename(env, env.PROPOSALS, { label, from: slug, to: body.slug! })
      if ('error' in check) return json({ error: check.error }, check.status)
    }

    const nameKey = current.kind === 'operation' ? 'codeName' : 'title'
    const edits: Record<string, string | null> = {}
    if (body.name !== undefined) edits[nameKey] = body.name.trim()
    if (body.date !== undefined) edits.date = body.date
    // Set back to the published address, it is no change (saveProps): it must be sent for that.
    if (body.slug !== undefined) edits.slug = body.slug
    if (!Object.keys(edits).length) return json({ ok: true, kind: current.kind, unchanged: true })
    return await onEntity(env, 'event', slug, async (event) => {
      const out = await saveProps(env.WORKING, event, seenEtag(request), actorOf(guard), edits)
      if ('error' in out) return out
      const set = out.copy.ops.find(o => o.op === 'set-props')
      const saved = set?.op === 'set-props' ? set.props : {}
      const value = (prop: string) => prop in saved ? saved[prop].to : event.props[prop] ?? null
      return { etag: out.etag, kind: current.kind, slug, name: value(nameKey), date: value('date') }
    })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
