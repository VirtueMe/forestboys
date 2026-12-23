/**
 * GET /api/admin/quality/links — descriptions with a link that leads nowhere.
 *
 * Reads every Description that has a link in it, checks each link against the
 * slugs that exist (src/utils/linkCheck.ts) and returns the ones that are not
 * fine. Computed on every call: a row disappears when the link is fixed.
 *
 * → { rows: AuditRow[], scanned, checked }   (see functions/_lib/link-audit.ts)
 *
 * POST /api/admin/quality/links — remove one link from words that carry two (#557).
 *   { label, slug, descId, blockKey, markKey, markKeys, target } → { ok: true }
 * 409 when the words no longer carry that address.
 * Until the cutover the Sanity sync overwrites what this writes (#548).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'
import { removeLink } from '../../../../src/utils/linkCheck.ts'
import { auditDescriptions, type DescriptionRow } from '~/_lib/link-audit.ts'
import { ALIAS_ROWS } from '~/_lib/slug-alias.ts'
import { KIND_ROUTES } from '../../../../src/utils/slugResolver.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

const OWNS = 'HAS_CONTENT|HAS_INCIDENT_NOTE|HAS_OPERATION_NOTE'

const KINDS = Object.keys(KIND_ROUTES).map(l => `n:${l}`).join(' OR ')

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  try {
    const slugs = await runCypher<{ label: string; slug: string }>(env, `
      MATCH (n) WHERE n.slug IS NOT NULL AND (${KINDS})
      RETURN labels(n)[0] AS label, n.slug AS slug
    `, {}, 'Read')

    // Only descriptions that can hold a link: the rest is not worth sending.
    const descriptions = await runCypher<DescriptionRow>(env, `
      MATCH (n)-[:${OWNS}]->(d:Description)
      WHERE d.content CONTAINS '"href"' OR d.content CONTAINS '"person"'
      OPTIONAL MATCH (p:Page)-[:HAS_CARD]->(n)
      RETURN labels(n)[0] AS label, n.slug AS slug,
             coalesce(n.name, n.title, n.codeName, n.slug) AS name,
             d.id AS descId, d.order AS order, d.content AS content,
             p.slug AS pageSlug, CASE WHEN p IS NULL THEN null ELSE n.id END AS cardId
    `, {}, 'Read')

    // A former slug leads to the page it now belongs to: its links are fixable, with the new slug as the suggestion.
    const aliases = await runCypher<{ label: string; slug: string; target: string }>(env, ALIAS_ROWS, {}, 'Read')

    return json(auditDescriptions([...slugs, ...aliases], descriptions))
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<Record<string, unknown>>().catch(() => null)
  const [label, slug, descId, blockKey, markKey] = ['label', 'slug', 'descId', 'blockKey', 'markKey']
    .map(k => typeof body?.[k] === 'string' ? body[k] : '')
  const target   = body?.target
  const markKeys = Array.isArray(body?.markKeys) ? body.markKeys.filter((k): k is string => typeof k === 'string') : []
  if (!Object.hasOwn(KIND_ROUTES, label) || !slug || !descId || !blockKey || !markKeys.includes(markKey) || typeof target !== 'string') {
    return json({ error: 'label, slug, descId, blockKey, markKey, markKeys og target kreves.' }, 400)
  }

  const changed = () => json({ error: 'Teksten er endret siden listen ble laget. Last siden på nytt.' }, 409)
  try {
    const found = await runCypher<{ content: string | null }>(env, `
      MATCH (n:\`${label}\` {slug: $slug})-[:${OWNS}]->(d:Description {id: $descId})
      RETURN d.content AS content
    `, { slug, descId }, 'Read')
    const before = found[0]?.content
    if (!before) return changed()
    const after = removeLink(before, { blockKey, markKey, target, markKeys })
    if (after === before) return changed()

    // Guarded on the text read above: a save made in between is not overwritten.
    const res = await updateEntity(env, {
      labels: [label], slug, actor: actorOf(guard), via: 'editor', summary: ['sections'],
      extra: [{
        statement: `MATCH (d:Description {id: $descId}) WHERE d.content = $before SET d.content = $after RETURN count(d) AS n`,
        guard: true,
        parameters: { descId, before, after },
      }],
    })
    return res === 'missing' ? changed() : json({ ok: true })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}
