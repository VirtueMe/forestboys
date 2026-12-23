/**
 * PATCH /api/admin/outline/:slug/people — replace the people an Outline mentions
 * ((:Outline)-[:MENTIONS]->(:Person)). A plain link: no role, date or order.
 *
 * PATCH: the body `{ people }` lists person slugs. The save is a difference (`saveEdgeSet`): a person still
 * in the list keeps their edge, new ones get `state: 'verified', sourceRef: 'admin-edit'`,
 * the rest go.
 * Until cutover the Sanity outline sync makes the mentions of Sanity's people Sanity's again (#548); mentions of others stay.
 *
 * POST `{ add }` only links, for the admin search (#556): the people already mentioned stay as they are and nothing
 * is removed. → { added } (how many were not linked before).
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { ADMIN_EDGE, saveEdgeSet } from '~/_lib/edge-set.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

interface Body { people?: unknown; add?: unknown }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  try {
    const slugs = await peopleOf(request, env, slug, 'people')
    if (slugs instanceof Response) return slugs

    const res = await saveEdgeSet(env, {
      actor: actorOf(guard), via: 'editor',
      anchor: { label: 'Outline', slug }, rel: 'MENTIONS', direction: 'out', targetLabel: 'Person',
      items: slugs.map(s => ({ slug: s })),
    })
    if (res === 'missing') return json({ error: 'Finnes ikke: outline ' + slug }, 404)

    return json({ ok: true, count: slugs.length })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  try {
    const slugs = await peopleOf(request, env, slug, 'add')
    if (slugs instanceof Response) return slugs

    const linked = await runCypher<{ slug: string }>(env,
      'MATCH (:Outline {slug: $slug})-[:MENTIONS]->(p:Person) RETURN p.slug AS slug', { slug }, 'Read')
    const had = new Set(linked.map(r => r.slug))
    const fresh = slugs.filter(s => !had.has(s))
    if (!fresh.length) return json({ ok: true, added: 0 })

    const res = await updateEntity(env, {
      labels: ['Outline'], slug, actor: actorOf(guard), via: 'editor', summary: ['edge:MENTIONS'],
      extra: [{
        statement: `
          MATCH (o:Outline {slug: $anchor})
          UNWIND $slugs AS s
          MATCH (p:Person {slug: s})
          MERGE (o)-[r:MENTIONS]->(p)
            ON CREATE SET r = $created`,
        parameters: { anchor: slug, slugs: fresh, created: ADMIN_EDGE },
      }],
    })
    if (res === 'missing') return json({ error: 'Finnes ikke: outline ' + slug }, 404)

    return json({ ok: true, added: fresh.length })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

/** The person slugs under `key` in the body, once each; a Response when the outline or one of them is not there. */
async function peopleOf(request: Request, env: Env, slug: string, key: keyof Body): Promise<string[] | Response> {
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const people = body[key]
  if (!Array.isArray(people)) return json({ error: `${key} must be an array` }, 400)
  for (const p of people) {
    if (typeof p !== 'string' || !p) return json({ error: 'Bad person slug' }, 400)
  }
  const slugs = [...new Set(people as string[])]

  const [row] = await runCypher<{ found: boolean; known: string[] }>(env, `
    OPTIONAL MATCH (o:Outline {slug: $slug})
    WITH o
    OPTIONAL MATCH (p:Person) WHERE p.slug IN $slugs
    RETURN o IS NOT NULL AS found, collect(DISTINCT p.slug) AS known`,
    { slug, slugs }, 'Read')
  if (!row?.found) return json({ error: 'Outline not found' }, 404)
  const unknown = slugs.filter(s => !row.known.includes(s))
  if (unknown.length) return json({ error: `Ukjent person: ${unknown.join(', ')}` }, 400)
  return slugs
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
