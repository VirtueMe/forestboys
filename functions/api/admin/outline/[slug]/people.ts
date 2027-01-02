/**
 * PATCH /api/admin/outline/:slug/people — save the people an Outline mentions
 * ((:Outline)-[:MENTIONS]->(:Person)) to the working copy (#628, header `X-Working-Etag`). A plain link: no role or
 * date, only its place in the list, kept as `order` (#635).
 *
 * PATCH: the body `{ people }` lists person slugs. A person still in the list keeps their link; on publish new ones get
 * `state: 'verified', sourceRef: 'admin-edit'`, the rest go.
 * Until cutover the Sanity outline sync makes the mentions of Sanity's people Sanity's again (#548); mentions of others stay.
 *
 * POST `{ add }` only links, for the admin search (#556): beside what is published and what waits, nothing is removed.
 * → { added } (how many were not linked before). It waits for publish like any other edit.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { copyView } from '~/_lib/entity-working-view.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body { people?: unknown; add?: unknown }

const links = (slugs: string[]) => slugs.map(slug => ({ label: 'Person', slug }))

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)

  try {
    const slugs = await peopleOf(request, env, slug, 'people')
    if (slugs instanceof Response) return slugs

    return onEntity(env, 'outline', slug, async (outline) => {
      const out = await saveRelations(env, env.WORKING, outline, seenEtag(request), actorOf(guard), 'outlinePeople', links(slugs))
      return 'error' in out ? out : { count: slugs.length, etag: out.etag }
    })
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

    return onEntity(env, 'outline', slug, async (outline) => {
      // The search has no page of the outline: the list is the published one with what waits, and the save is made on that copy.
      const view = await copyView(env, env.WORKING, outline)
      const waiting = view.links.filter(l => l.list === 'people')
      const published = await runCypher<{ slug: string }>(env,
        `MATCH (:Outline {slug: $slug})-[r:MENTIONS]->(p:Person)
         RETURN p.slug AS slug ORDER BY coalesce(r.order, 999), p.canonicalName`, { slug }, 'Read')
      // The list is saved in its order: the waiting one when there is one, else the published.
      const have = new Set(view.order?.people ?? published.map(r => r.slug))
      for (const l of waiting) if (l.action === 'remove') have.delete(l.targetSlug); else have.add(l.targetSlug)
      const fresh = slugs.filter(s => !have.has(s))
      if (!fresh.length) return { added: 0 }

      const out = await saveRelations(env, env.WORKING, outline, view.etag, actorOf(guard), 'outlinePeople', links([...have, ...fresh]))
      return 'error' in out ? out : { added: fresh.length, etag: out.etag }
    })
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
