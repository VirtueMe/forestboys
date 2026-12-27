/**
 * PATCH /api/admin/event/:slug/sections — replace the description sections of
 * an Operation or Incident (HAS_CONTENT → Description), each with optional
 * CITES and SOURCED_FROM edges. Same payload as the person and page editors:
 *
 *   { sections: [{ order, content, citations?: [{inline, sourceId}], sourcedFromId? }] }
 *
 * The sections are saved to the event's working copy (#584, #610).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { guardSections } from '~/_lib/link-guard.ts'
import { guardHeadings } from '~/_lib/heading-guard.ts'
import { validateSections } from '~/_lib/event-sections.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveSections } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING: R2Bucket
}

const EVENT = `(e:Operation|Incident {slug: $slug})`

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<{ sections?: unknown }>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const checked = validateSections(body.sections)
  if ('error' in checked) return json({ error: checked.error }, 400)

  try {
    const found = await runCypher<{ slug: string }>(env, `MATCH ${EVENT} RETURN e.slug AS slug`, { slug })
    if (!found.length) return json({ error: `Fant ikke hendelsen ${slug}.` }, 404)

    const outline = guardHeadings(checked.sections)
    if (outline) return outline

    const links = await guardSections(env, { labels: ['Operation', 'Incident'], key: slug }, checked.sections.map(s => s.content))
    if (links.blocked) return links.blocked

    return await onEntity(env, 'event', slug, async (event) => {
      const out = await saveSections(env, env.WORKING, event, seenEtag(request), actorOf(guard), checked.sections)
      return 'error' in out ? out : { count: checked.sections.length, warnings: links.warnings, etag: out.etag }
    })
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
