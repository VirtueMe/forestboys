/**
 * POST /api/admin/unit/new — create a new Unit with all scalar fields in
 * one shot. Body must include { slug, canonicalName } plus any optional
 * fields. Returns { ok, slug } so the client can navigate to
 * /district/:slug.
 *
 * PATCH /api/admin/unit/:slug — save scalar fields of an existing Unit to
 * its working copy (#583, header `X-Working-Etag`); nothing is written to
 * the graph until it is published. Body fields are all optional.
 *
 * The URL slug is always the sentinel `new` for POST; the real slug comes
 * from the body. Collision is scoped to :Unit.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket }

interface Body {
  name?:           string
  formalName?:     string | null
  color?:          string | null
  country?:        string | null
  foundedDate?:    string | null
  dissolvedDate?:  string | null
}

interface CreateBody {
  slug?:           string
  canonicalName?:  string
  formalName?:     string | null
  color?:          string | null
  country?:        string | null
  foundedDate?:    string | null
  dissolvedDate?:  string | null
}

function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
}

function isDateOrNull(v: unknown): v is string | null {
  if (v === null || v === undefined) return true
  return typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)
}

function norm(s: unknown): string | null {
  return typeof s === 'string' && s.trim() ? s.trim() : null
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

  for (const f of ['foundedDate', 'dissolvedDate'] as const) {
    if (body[f] !== undefined && !isDateOrNull(body[f])) return json({ error: `${f} must be YYYY, YYYY-MM, YYYY-MM-DD, or null` }, 400)
  }

  try {

    const made = await createStub(env, env.WORKING, {
      kind: 'unit', slug, actor: actorOf(guard),
      props: { canonicalName: body.canonicalName.trim(), formalName: norm(body.formalName), color: norm(body.color), country: norm(body.country), foundedDate: body.foundedDate ?? null, dissolvedDate: body.dissolvedDate ?? null },
    })
    if (!made) return json({ error: `Slug finnes allerede for en avdeling: ${slug}` }, 409)

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug })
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
  for (const f of ['formalName', 'color', 'country'] as const) {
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

  const pushField = (prop: string, value: string | null | undefined) => {
    props[prop] = typeof value === 'string' ? (value.trim() || null) : null
  }

  if (body.name          !== undefined) props.canonicalName = body.name.trim()
  if (body.formalName    !== undefined) pushField('formalName', body.formalName)
  if (body.color         !== undefined) pushField('color', body.color)
  if (body.country       !== undefined) pushField('country', body.country)
  if (body.foundedDate   !== undefined) pushField('foundedDate', body.foundedDate)
  if (body.dissolvedDate !== undefined) pushField('dissolvedDate', body.dissolvedDate)

  if (!Object.keys(props).length) return json({ ok: true, unchanged: true })

  return onEntity(env, 'unit', slug, async (unit) => {
    const out = await saveProps(env.WORKING, unit, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return out
    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (prop: string) => prop in saved ? saved[prop].to : unit.props[prop] ?? null
    return {
      etag: out.etag,
      name: value('canonicalName'), formalName: value('formalName'), color: value('color'), country: value('country'),
      foundedDate: value('foundedDate'), dissolvedDate: value('dissolvedDate'),
    }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
