/**
 * POST /api/admin/station/new — create a new Station with its scalar
 * fields in one shot. Body must include { slug, canonicalName } plus
 * optional type, category, sourceRefs and coordinates. Returns { ok, slug } so the client
 * can navigate to /station/:slug.
 *
 * PATCH /api/admin/station/:slug — save scalar fields of an existing
 * Station to its working copy (#585, header `X-Working-Etag`); nothing is
 * written to the graph until it is published. Body fields are all optional.
 *
 * The URL slug is always the sentinel `new` for POST; the real slug
 * comes from the body. Collision is scoped to :Station.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { STATION_CATEGORIES, isStationCategory } from '~/_lib/station-category.ts'
import { parseSourceRefs, unknownSources } from '~/_lib/source-refs.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket }

interface CreateBody {
  slug?:          string
  canonicalName?: string
  type?:          string | null
  category?:      string | null
  sourceRefs?:    unknown
  lat?:           number | null
  lng?:           number | null
}

function norm(s: unknown): string | null {
  return typeof s === 'string' && s.trim() ? s.trim() : null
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
  if (body.category !== undefined && body.category !== null && !isStationCategory(body.category)) {
    return json({ error: `category må være ${STATION_CATEGORIES.join(', ')} eller null` }, 400)
  }
  const refs = await checkSourceRefs(env, body.sourceRefs)
  if ('error' in refs) return json({ error: refs.error }, 400)

  try {
    if (await aliasTaken(env, 'Station', slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const made = await createStub(env, env.WORKING, {
      kind: 'station', slug, actor: actorOf(guard),
      props: { canonicalName: body.canonicalName.trim(), type: norm(body.type), category: body.category ?? null, sourceRefs: refs.refs, lat, lng },
    })
    if (!made) return json({ error: `Slug finnes allerede for en stasjon: ${slug}` }, 409)

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

interface PatchBody {
  name?:       string
  type?:       string | null
  category?:   string | null
  sourceRefs?: unknown
  lat?:        number | null
  lng?:        number | null
  activeFrom?: string | null
  activeTo?:   string | null
}

function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
}

function isDateOrNull(v: unknown): v is string | null {
  if (v === null) return true
  return typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)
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
  if (body.type !== undefined && !isStringOrNull(body.type)) {
    return json({ error: 'type must be a string or null' }, 400)
  }
  if (body.category !== undefined && body.category !== null && !isStationCategory(body.category)) {
    return json({ error: `category må være ${STATION_CATEGORIES.join(', ')} eller null` }, 400)
  }
  let sourceRefs: string[] | undefined
  if (body.sourceRefs !== undefined) {
    const refs = await checkSourceRefs(env, body.sourceRefs)
    if ('error' in refs) return json({ error: refs.error }, 400)
    sourceRefs = refs.refs
  }
  for (const f of ['lat', 'lng'] as const) {
    const v = body[f]
    if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v))) {
      return json({ error: `${f} must be a number or null` }, 400)
    }
  }
  for (const f of ['activeFrom', 'activeTo'] as const) {
    if (body[f] !== undefined && !isDateOrNull(body[f])) {
      return json({ error: `${f} must be YYYY, YYYY-MM, YYYY-MM-DD, or null` }, 400)
    }
  }

  const props: Record<string, string | number | string[] | null> = {}

  if (body.name       !== undefined) props.canonicalName = body.name.trim()
  if (body.type       !== undefined) props.type = typeof body.type === 'string' ? (body.type.trim() || null) : body.type
  if (body.category   !== undefined) props.category = body.category
  if (sourceRefs      !== undefined) props.sourceRefs = sourceRefs
  if (body.lat        !== undefined) props.lat = body.lat
  if (body.lng        !== undefined) props.lng = body.lng
  if (body.activeFrom !== undefined) props.activeFrom = body.activeFrom
  if (body.activeTo   !== undefined) props.activeTo = body.activeTo

  if (!Object.keys(props).length) return json({ ok: true, unchanged: true })

  return onEntity(env, 'station', slug, async (station) => {
    const out = await saveProps(env.WORKING, station, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return out
    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (prop: string) => prop in saved ? saved[prop].to : station.props[prop] ?? null
    return {
      etag: out.etag,
      name: value('canonicalName') ?? station.props.title ?? null, type: value('type'), category: value('category'),
      sourceRefs: value('sourceRefs') ?? [], lat: value('lat'), lng: value('lng'),
      activeFrom: value('activeFrom'), activeTo: value('activeTo'),
    }
  })
}

const MAX_SOURCE_REFS = 50

/** The Station's sources: well-formed refs, each naming a Source that exists. */
async function checkSourceRefs(env: Neo4jEnv, v: unknown): Promise<{ refs: string[] } | { error: string }> {
  if (v === undefined || v === null) return { refs: [] }
  const parsed = parseSourceRefs(v)
  if ('error' in parsed) return parsed
  if (parsed.refs.length > MAX_SOURCE_REFS) return { error: `For mange kilder (maks ${MAX_SOURCE_REFS})` }
  const missing = await unknownSources(env, parsed.refs)
  if (missing.length) return { error: `Kilden finnes ikke: ${missing.join(', ')}` }
  return parsed
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
