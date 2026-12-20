/**
 * PATCH /api/admin/person/:slug/sections — replace the Person's Description
 * sections (HAS_CONTENT → Description), each with optional CITES and
 * SOURCED_FROM edges. Same payload shape as pages/:slug/cards sections so
 * the frontend editor can be shared.
 *
 * Body: {
 *   sections: [
 *     { order, content, citations?: [{inline, sourceId}], sourcedFromId? },
 *     ...
 *   ]
 * }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'
import { replaceSectionsStatements } from '~/_lib/section-statements.ts'
import { guardSections } from '~/_lib/link-guard.ts'
import { guardHeadings } from '~/_lib/heading-guard.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

interface CitationInput {
  inline:   boolean
  sourceId: string
}

interface SectionInput {
  order:          number
  content:        string
  citations?:     CitationInput[]
  sourcedFromId?: string | null
}

interface Body {
  sections?: SectionInput[]
}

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
    const links = await guardSections(env, { labels: ['Person'], key: slug }, sections.map(s => s.content))
    if (links.blocked) return links.blocked

    // The old sections go and the new ones are written in the one transaction that logs the edit (#198).
    const res = await updateEntity(env, {
      labels: ['Person'], slug, actor: actorOf(guard), via: 'editor', summary: ['sections'],
      extra: replaceSectionsStatements('Person', slug, `desc:person:${slug}`, sections),
    })
    if (res === 'missing') return json({ error: 'Person not found' }, 404)

    return json({ ok: true, count: sections.length, warnings: links.warnings })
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
