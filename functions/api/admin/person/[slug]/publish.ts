/**
 * POST /api/admin/person/:slug/publish — give the graph the saved edits of a Person (#540). Editors and admins, with the
 * ETag of the copy they were looking at (`X-Working-Etag`), so only what has been seen is published.
 *
 * 409 when someone has saved since, or the graph has changed underneath (`drifted`); nothing is written then.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireEditor } from '~/_lib/require-editor.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { findPerson, publishCopy } from '~/_lib/person-working.ts'
import { failed, json, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket; PROPOSALS?: R2Bucket }

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  try {
    const person = await findPerson(env, String(params.slug))
    if (!person) return json({ error: 'Person not found' }, 404)
    const out = await publishCopy(env, env.WORKING, person, seenEtag(request), actorOf(guard), env.PROPOSALS)
    if ('error' in out) return failed(out)
    waitUntil(invalidateSitemap(env))
    return json({ ok: true, ...out })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
