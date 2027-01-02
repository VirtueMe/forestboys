/**
 * PATCH /api/admin/outline/:slug/sections — save the Outline's Description
 * sections to the working copy (#628, header `X-Working-Etag`). Same shape as
 * /api/admin/person/:slug/sections.
 *
 * Outlines are documentary so citations / sourcedFrom are typically
 * empty in v1, but the schema mirrors the other kinds so future
 * editorial overlays slot in without an endpoint rewrite.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveSections } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { guardSections } from '~/_lib/link-guard.ts'
import { guardHeadings } from '~/_lib/heading-guard.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface CitationInput { inline: boolean; sourceId: string }

interface SectionInput {
  order:          number
  content:        string
  citations?:     CitationInput[]
  sourcedFromId?: string | null
}

interface Body { sections?: SectionInput[] }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const sections = body.sections
  if (!Array.isArray(sections)) return json({ error: 'sections must be an array' }, 400)

  for (const s of sections) {
    if (!Number.isInteger(s.order) || s.order < 1) return json({ error: `Bad section order: ${s.order}` }, 400)
    if (typeof s.content !== 'string') return json({ error: 'Bad section content' }, 400)
    try { JSON.parse(s.content) } catch { return json({ error: 'section content must be JSON' }, 400) }
    if (s.citations !== undefined) {
      if (!Array.isArray(s.citations)) return json({ error: 'Bad citations type' }, 400)
      for (const c of s.citations) {
        if (typeof c.sourceId !== 'string' || !c.sourceId) return json({ error: 'Bad citation sourceId' }, 400)
        if (typeof c.inline   !== 'boolean')                return json({ error: 'Bad citation inline' }, 400)
      }
    }
    if (s.sourcedFromId !== undefined && s.sourcedFromId !== null && typeof s.sourcedFromId !== 'string') {
      return json({ error: 'Bad sourcedFromId' }, 400)
    }
  }

  try {
    const outline = guardHeadings(sections)
    if (outline) return outline
    const links = await guardSections(env, { labels: ['Outline'], key: slug }, sections.map(s => s.content))
    if (links.blocked) return links.blocked

    return onEntity(env, 'outline', slug, async (entity) => {
      const out = await saveSections(env, env.WORKING, entity, seenEtag(request), actorOf(guard), sections)
      return 'error' in out ? out : { count: sections.length, warnings: links.warnings, etag: out.etag }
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
