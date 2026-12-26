/**
 * PATCH /api/admin/station/:slug/names — save the Station's other names to its working copy (#585): they replace
 * (HAS_NAME → Name) on publish: former and later names, aliases, each with an optional
 * period (a date can be "about") and sourceRefs.
 *
 * Body: { names: [{ id?, value, type, from?, fromAbout?, to?, toAbout?, sourceRefs? }] }
 * Returns: { ok, etag, ids } — name ids in input order (new names get fresh ids).
 *
 * See functions/_lib/names.ts for the shape and the checks.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { validateNames } from '~/_lib/names.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { loadCopy, saveNames } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { unknownSources } from '~/_lib/source-refs.ts'
import { actorOf } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<{ names?: unknown }>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const checked = validateNames(body.names)
  if ('error' in checked) return json({ error: checked.error }, 400)

  return onEntity(env, 'station', slug, async (station) => {
    // The name it would have once published: the other names are other than that.
    const { copy } = await loadCopy(env.WORKING, station)
    const own = copy.name.trim().toLowerCase()
    const same = checked.names.find(n => n.value.toLowerCase() === own)
    if (same) return json({ error: `«${same.value}» er stasjonens eget navn — legg det ikke til som et annet navn` }, 400)
    const missing = await unknownSources(env, checked.names.flatMap(n => n.sourceRefs))
    if (missing.length) return json({ error: `Kilden finnes ikke: ${missing.join(', ')}` }, 400)
    return saveNames(env, env.WORKING, station, seenEtag(request), actorOf(guard), checked.names)
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
