/**
 * PATCH /api/admin/person/:slug — save Grunnleggende (basic) fields to the Person's working copy (#539). Nothing is
 * written to the graph until it is published. Header `X-Working-Etag`: the copy the page was looking at.
 *
 * Body: { canonicalName?, secretName?, birthYear?, home?, type? }
 * Accepts any subset of the keys. null clears a nullable field.
 *
 * Returns the person as it would be published, and the new `etag`.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'
import { findEntity, saveProps } from '~/_lib/entity-working.ts'
import { failed, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface UpdateBody {
  canonicalName?: unknown
  secretName?:    unknown
  birthYear?:     unknown
  home?:          unknown
  type?:          unknown
}

const PERSON_TYPES = new Set(['civilian', 'soldier'])

/**
 * POST /api/admin/person/new — create a new Person with all scalar fields
 * in one shot. Body must include { slug, canonicalName } plus any optional
 * fields. The graph gets a nameless draft stub, the fields go to its working
 * copy (#542). Returns { ok, slug, etag }.
 *
 * The URL slug is always the sentinel `new`; the real slug comes from
 * the body. Collision is scoped to :Person.
 */
interface CreateBody {
  slug?:          unknown
  canonicalName?: unknown
  secretName?:    unknown
  birthYear?:     unknown
  home?:          unknown
  type?:          unknown
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  if (String(params.slug) !== 'new') return json({ error: 'POST requires URL slug "new"' }, 400)

  const body = await request.json<CreateBody>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const slug = body.slug
  if (typeof slug !== 'string' || !/^[a-z0-9-]+$/.test(slug)) return json({ error: 'slug må være små bokstaver, tall og bindestrek' }, 400)
  if (slug === 'new') return json({ error: 'slug "new" er reservert' }, 400)
  if (typeof body.canonicalName !== 'string' || !body.canonicalName.trim()) return json({ error: 'canonicalName må være en tekst' }, 400)

  const type = typeof body.type === 'string' && PERSON_TYPES.has(body.type) ? body.type : 'civilian'

  let birthYear: number | null = null
  if (body.birthYear !== null && body.birthYear !== undefined) {
    if (typeof body.birthYear !== 'number' || !Number.isInteger(body.birthYear)) {
      return json({ error: 'birthYear must be an integer or null' }, 400)
    }
    birthYear = body.birthYear
  }

  const secretName = typeof body.secretName === 'string' && body.secretName.trim() ? body.secretName.trim() : null
  const home       = typeof body.home       === 'string' && body.home.trim()       ? body.home.trim()       : null

  try {
    if (await aliasTaken(env, 'Person', slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const made = await createStub(env, env.WORKING, { kind: 'person',
      slug, actor: actorOf(guard),
      // The default type is not the editor's choice, so a rank may still make a soldier of them.
      props: { canonicalName: body.canonicalName.trim(), secretName, home, birthYear, ...(type === 'civilian' ? {} : { type }) },
    })
    if (!made) return json({ error: `Slug finnes allerede for en person: ${slug}` }, 409)

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug, etag: made.etag })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<UpdateBody>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const props: Record<string, string | number | null> = {}

  if ('canonicalName' in body) {
    if (typeof body.canonicalName !== 'string' || !body.canonicalName.trim()) {
      return json({ error: 'canonicalName must be a non-empty string' }, 400)
    }
    props.canonicalName = body.canonicalName.trim()
  }
  if ('secretName' in body) {
    props.secretName = typeof body.secretName === 'string' && body.secretName.trim() ? body.secretName.trim() : null
  }
  if ('birthYear' in body) {
    if (body.birthYear === null) props.birthYear = null
    else if (typeof body.birthYear !== 'number' || !Number.isInteger(body.birthYear)) {
      return json({ error: 'birthYear must be an integer or null' }, 400)
    }
    else props.birthYear = body.birthYear
  }
  if ('home' in body) {
    props.home = typeof body.home === 'string' && body.home.trim() ? body.home.trim() : null
  }
  if ('type' in body) {
    if (typeof body.type !== 'string' || !PERSON_TYPES.has(body.type)) {
      return json({ error: 'type must be "civilian" or "soldier"' }, 400)
    }
    props.type = body.type
  }

  if (!Object.keys(props).length) return json({ error: 'No fields to update' }, 400)

  try {
    const person = await findEntity(env, 'person', slug)
    if (!person) return json({ error: 'Person not found' }, 404)
    const out = await saveProps(env.WORKING, person, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return failed(out)

    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (name: string) => name in saved ? saved[name].to : person.props[name] ?? null
    return json({
      ok: true, slug, etag: out.etag,
      canonicalName: value('canonicalName'), secretName: value('secretName'), birthYear: value('birthYear'), home: value('home'), type: value('type'),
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
