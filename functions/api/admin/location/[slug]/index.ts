/**
 * POST /api/admin/location/new — create a new Location with its scalar
 * fields in one shot. Body must include { slug, canonicalName } plus
 * optional coordinates. Returns { ok, slug } so the client can navigate
 * to /location/:slug.
 *
 * PATCH /api/admin/location/:slug — save scalar fields of an existing
 * Location to its working copy (#585, header `X-Working-Etag`); nothing is
 * written to the graph until it is published. Body fields are all optional.
 *
 * The URL slug is always the sentinel `new` for POST; the real slug
 * comes from the body. Collision is scoped to :Location.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket }

interface CreateBody {
  slug?:          string
  canonicalName?: string
  lat?:           number | null
  lng?:           number | null
}

function coord(v: unknown): number | null {
  if (v === null || v === undefined) return null
  if (typeof v !== 'number' || !Number.isFinite(v)) return NaN
  return v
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

  const lat = coord(body.lat)
  const lng = coord(body.lng)
  if (Number.isNaN(lat) || Number.isNaN(lng)) return json({ error: 'lat/lng must be numbers or null' }, 400)

  try {
    if (await aliasTaken(env, 'Location', slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const made = await createStub(env, env.WORKING, {
      kind: 'location', slug, actor: actorOf(guard),
      props: { canonicalName: body.canonicalName.trim(), lat, lng },
    })
    if (!made) return json({ error: `Slug finnes allerede for et sted: ${slug}` }, 409)

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

interface PatchBody {
  name?: string
  lat?:  number | null
  lng?:  number | null
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<PatchBody>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
    return json({ error: 'name must be a non-empty string' }, 400)
  }
  for (const f of ['lat', 'lng'] as const) {
    const v = body[f]
    if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v))) {
      return json({ error: `${f} must be a number or null` }, 400)
    }
  }

  const props: Record<string, string | number | null> = {}

  if (body.name !== undefined) props.canonicalName = body.name.trim()
  if (body.lat  !== undefined) props.lat = body.lat
  if (body.lng  !== undefined) props.lng = body.lng

  if (!Object.keys(props).length) return json({ ok: true, unchanged: true })

  return onEntity(env, 'location', slug, async (place) => {
    const out = await saveProps(env.WORKING, place, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return out
    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (prop: string) => prop in saved ? saved[prop].to : place.props[prop] ?? null
    return { etag: out.etag, canonicalName: value('canonicalName') ?? place.props.title ?? null, lat: value('lat'), lng: value('lng') }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
