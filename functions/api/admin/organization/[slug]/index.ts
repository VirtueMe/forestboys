/**
 * PATCH /api/admin/organization/:slug — save scalar fields to the working copy (#627, header `X-Working-Etag`).
 *
 * Body (all optional, only included fields are saved):
 *   {
 *     name?:          string             // → canonicalName (non-empty)
 *     formalName?:    string | null
 *     abbreviation?:  string | null
 *     sortingName?:   string | null
 *     color?:         string | null
 *     foundedDate?:   string | null      // YYYY | YYYY-MM | YYYY-MM-DD
 *     dissolvedDate?: string | null
 *     country?:       string | null
 *   }
 *
 * Response: { ok: true, etag, ...the fields as they are saved }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body {
  name?:          string
  formalName?:    string | null
  abbreviation?:  string | null
  sortingName?:   string | null
  color?:         string | null
  foundedDate?:   string | null
  dissolvedDate?: string | null
  country?:       string | null
}

function isDateOrNull(v: unknown): v is string | null {
  if (v === null) return true
  return typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)
}
function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
}

/**
 * POST /api/admin/organization/new — create a new Organization with all
 * scalar fields in one shot. Body must include { slug, name } plus any
 * optional fields. Returns { ok, slug } so the client can navigate to
 * /organization/:slug.
 *
 * The URL slug is always the sentinel `new`; the real slug comes from
 * the body. Collision is scoped to :Organization.
 */
interface CreateBody extends Body { slug?: string }

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  if (String(params.slug) !== 'new') return json({ error: 'POST requires URL slug "new"' }, 400)

  const body = await request.json<CreateBody>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const slug = body.slug
  if (typeof slug !== 'string' || !/^[a-z0-9-]+$/.test(slug)) return json({ error: 'slug må være små bokstaver, tall og bindestrek' }, 400)
  if (slug === 'new') return json({ error: 'slug "new" er reservert' }, 400)
  if (typeof body.name !== 'string' || !body.name.trim()) return json({ error: 'name må være en tekst' }, 400)

  for (const f of ['formalName', 'abbreviation', 'sortingName', 'color', 'country'] as const) {
    if (body[f] !== undefined && !isStringOrNull(body[f])) return json({ error: `${f} must be a string or null` }, 400)
  }
  for (const f of ['foundedDate', 'dissolvedDate'] as const) {
    if (body[f] !== undefined && !isDateOrNull(body[f])) return json({ error: `${f} must be YYYY, YYYY-MM, YYYY-MM-DD, or null` }, 400)
  }

  try {
    if (await aliasTaken(env, 'Organization', slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const norm = (s: string | null | undefined): string | null =>
      typeof s === 'string' && s.trim() ? s.trim() : null

    const made = await createStub(env, env.WORKING, {
      kind: 'organization', slug, actor: actorOf(guard),
      props: { canonicalName: body.name.trim(), formalName: norm(body.formalName), abbreviation: norm(body.abbreviation), sortingName: norm(body.sortingName), color: norm(body.color), country: norm(body.country), foundedDate: body.foundedDate ?? null, dissolvedDate: body.dissolvedDate ?? null },
    })
    if (!made) return json({ error: `Slug finnes allerede for en organisasjon: ${slug}` }, 409)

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
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  if (body.name !== undefined && (typeof body.name !== 'string' || !body.name.trim())) {
    return json({ error: 'name must be a non-empty string' }, 400)
  }
  for (const f of ['formalName', 'abbreviation', 'sortingName', 'color', 'country'] as const) {
    if (body[f] !== undefined && !isStringOrNull(body[f])) {
      return json({ error: `${f} must be a string or null` }, 400)
    }
  }
  for (const f of ['foundedDate', 'dissolvedDate'] as const) {
    if (body[f] !== undefined && !isDateOrNull(body[f])) {
      return json({ error: `${f} must be YYYY, YYYY-MM, YYYY-MM-DD, or null` }, 400)
    }
  }

  const props: Record<string, string | null> = {}

  const pushField = (prop: string, value: string | null, trim = true) => {
    props[prop] = typeof value === 'string' && trim ? (value.trim() || null) : value
  }

  if (body.name          !== undefined) props.canonicalName = body.name.trim()
  if (body.formalName    !== undefined) pushField('formalName', body.formalName)
  if (body.abbreviation  !== undefined) pushField('abbreviation', body.abbreviation)
  if (body.sortingName   !== undefined) pushField('sortingName', body.sortingName)
  if (body.color         !== undefined) pushField('color', body.color)
  if (body.country       !== undefined) pushField('country', body.country)
  if (body.foundedDate   !== undefined) pushField('foundedDate', body.foundedDate,   false)
  if (body.dissolvedDate !== undefined) pushField('dissolvedDate', body.dissolvedDate, false)

  if (!Object.keys(props).length) return json({ ok: true, unchanged: true })

  return onEntity(env, 'organization', slug, async (organization) => {
    const out = await saveProps(env.WORKING, organization, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return out
    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (prop: string) => prop in saved ? saved[prop].to : organization.props[prop] ?? null
    return {
      etag: out.etag,
      name: value('canonicalName'), formalName: value('formalName'), abbreviation: value('abbreviation'),
      sortingName: value('sortingName'), color: value('color'), country: value('country'),
      foundedDate: value('foundedDate'), dissolvedDate: value('dissolvedDate'),
    }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
