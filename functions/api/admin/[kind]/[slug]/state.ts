/**
 * Publish or unpublish one entity, for every kind with an edit header (#373, state model #372).
 *
 * PUT /api/admin/<kind>/<slug>/state   — { state: 'published' | 'draft' }  →  { ok, state }
 *
 * An unpublished entity leaves the public view and keeps its edits (no separate copy). The current
 * state is read through the named query `admin.entityState`, which an editor may call.
 * Editors and admins.
 */

import { requireEditor } from '~/_lib/require-editor.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { isEntityState, setStateQuery, STATE_KIND_LABELS } from '~/_lib/entity-state.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

const SLUG_RE = /^[a-z0-9-]+$/

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard

  const kind = String(params.kind)
  const slug = String(params.slug)
  const labels = Object.hasOwn(STATE_KIND_LABELS, kind) ? STATE_KIND_LABELS[kind] : undefined
  if (!labels)             return json({ error: `Unknown kind: ${kind}` }, 400)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)

  const body = await request.json<{ state?: unknown }>().catch(() => null)
  if (!body || !isEntityState(body.state)) return json({ error: "state must be 'draft' or 'published'" }, 400)

  try {
    const rows = await runCypher<{ state: string }>(env, setStateQuery(labels), { slug, state: body.state })
    if (!rows.length) return json({ error: 'Not found' }, 404)
    return json({ ok: true, state: rows[0].state })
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
