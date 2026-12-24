/**
 * The saved, unpublished edits of a Person (#539, #540).
 *
 * GET    /api/admin/person/:slug/working  → { etag, pending, editors, stamps, props, sections }
 * DELETE /api/admin/person/:slug/working  → { ok, etag }   discard them (header `X-Working-Etag`)
 *        …/working?change=<key>           → { ok, etag }   undo one of them
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireEditor } from '~/_lib/require-editor.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { discardCopy, findPerson, undoChange } from '~/_lib/person-working.ts'
import { copyView } from '~/_lib/person-working-view.ts'
import { failed, json, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  try {
    const person = await findPerson(env, String(params.slug))
    if (!person) return json({ error: 'Person not found' }, 404)
    return json(await copyView(env, env.WORKING, person))
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

export const onRequestDelete: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  try {
    const person = await findPerson(env, String(params.slug))
    if (!person) return json({ error: 'Person not found' }, 404)
    const change = new URL(request.url).searchParams.get('change')
    const out = change
      ? await undoChange(env.WORKING, person, seenEtag(request), actorOf(guard), change)
      : await discardCopy(env.WORKING, person, seenEtag(request))
    return 'error' in out ? failed(out) : json({ ok: true, etag: out.etag })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
