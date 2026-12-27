/**
 * PATCH /api/admin/event/:slug/sections — replace the description sections of
 * an Operation or Incident (HAS_CONTENT → Description), each with optional
 * CITES and SOURCED_FROM edges. Same payload as the person and page editors:
 *
 *   { sections: [{ order, content, citations?: [{inline, sourceId}], sourcedFromId? }] }
 *
 * The node that holds a section's slot is updated in place, so the text
 * imported from Sanity keeps the id the nightly sync tracks
 * (functions/_lib/event-sections.ts).
 *
 * An Operation's sections are saved to its working copy (#584); what follows is how an Incident's are written.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type CypherStatement, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'
import { guardSections } from '~/_lib/link-guard.ts'
import { guardHeadings } from '~/_lib/heading-guard.ts'
import { planSections, validateSections } from '~/_lib/event-sections.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { isOperation } from '~/_lib/event-save.ts'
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

    if (await isOperation(env, slug)) return await onEntity(env, 'event', slug, async (event) => {
      const out = await saveSections(env, env.WORKING, event, seenEtag(request), actorOf(guard), checked.sections)
      return 'error' in out ? out : { count: checked.sections.length, warnings: links.warnings, etag: out.etag }
    })

    const existing = await runCypher<{ id: string; order: number }>(env, `
      MATCH ${EVENT}
      MATCH (e)-[:HAS_CONTENT]->(d:Description)
      RETURN d.id AS id, coalesce(d.order, 1) AS order
    `, { slug })
    const plan = planSections(slug, existing, checked.sections)

    const all = [...plan.update, ...plan.create]
    // Every step is a statement of the one transaction that logs the edit (#198).
    const extra: CypherStatement[] = []
    if (plan.deleteIds.length) extra.push({ statement: `MATCH (d:Description) WHERE d.id IN $ids DETACH DELETE d`, parameters: { ids: plan.deleteIds } })
    if (plan.update.length) extra.push({
      statement: `
        UNWIND $sections AS s
        MATCH (d:Description {id: s.id})
        SET d.content = s.content, d.order = s.order
        WITH d
        OPTIONAL MATCH (d)-[r:CITES|SOURCED_FROM]->()
        DELETE r
      `,
      parameters: { sections: plan.update },
    })
    if (plan.create.length) extra.push({
      statement: `
        MATCH ${EVENT}
        UNWIND $sections AS s
        CREATE (e)-[:HAS_CONTENT {order: s.order}]->(:Description { id: s.id, order: s.order, content: s.content })
      `,
      parameters: { slug, sections: plan.create },
    })
    if (all.length) extra.push({
      statement: `
        UNWIND $sections AS s
        MATCH (d:Description {id: s.id})
        OPTIONAL MATCH (fromSrc:Source {id: s.sourcedFromId})
        FOREACH (_ IN CASE WHEN s.sourcedFromId IS NOT NULL AND fromSrc IS NOT NULL THEN [1] ELSE [] END |
          CREATE (d)-[:SOURCED_FROM]->(fromSrc)
        )
        WITH d, s
        UNWIND (CASE WHEN size(s.citations) > 0 THEN s.citations ELSE [null] END) AS cite
        OPTIONAL MATCH (citeSrc:Source {id: cite.sourceId})
        FOREACH (_ IN CASE WHEN cite IS NOT NULL AND citeSrc IS NOT NULL THEN [1] ELSE [] END |
          CREATE (d)-[:CITES {inline: cite.inline}]->(citeSrc)
        )
      `,
      parameters: { sections: all },
    })
    // A save that changes nothing has no step to run, and logs nothing.
    if (extra.length) {
      const res = await updateEntity(env, { labels: ['Operation', 'Incident'], slug, actor: actorOf(guard), via: 'editor', summary: ['sections'], extra })
      if (res === 'missing') return json({ error: `Fant ikke hendelsen ${slug}.` }, 404)
    }
    return json({ ok: true, count: all.length, warnings: links.warnings })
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
