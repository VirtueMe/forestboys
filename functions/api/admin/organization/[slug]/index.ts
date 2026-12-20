/**
 * PATCH /api/admin/organization/:slug — update scalar fields on an Organization.
 *
 * Body (all optional, only included fields are written):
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
 * Response: { ok: true, ...updated fields }
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, createEntity, updateEntity } from '~/_lib/entity-facade.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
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

    const made = await createEntity(env, {
      label: 'Organization', slug, actor: actorOf(guard), via: 'editor',
      props: { state: 'draft', canonicalName: body.name.trim(), formalName: norm(body.formalName), abbreviation: norm(body.abbreviation), sortingName: norm(body.sortingName), color: norm(body.color), country: norm(body.country), foundedDate: body.foundedDate ?? null, dissolvedDate: body.dissolvedDate ?? null },
    })
    if (!made) return json({ error: `Slug finnes allerede for en organisasjon: ${slug}` }, 409)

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

  const props: Record<string, unknown> = {}

  const pushField = (prop: string, value: unknown, trim = true) => {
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

  try {
    const res = await updateEntity(env, { labels: ['Organization'], slug, props, actor: actorOf(guard), via: 'editor' })
    if (res === 'missing') return json({ error: 'Organization not found' }, 404)

    const [updated] = await runCypher<{
      name: string | null; formalName: string | null; abbreviation: string | null;
      sortingName: string | null; color: string | null; country: string | null;
      foundedDate: string | null; dissolvedDate: string | null;
    }>(env, `
      MATCH (o:Organization {slug: $slug})
      RETURN o.canonicalName AS name,
             o.formalName    AS formalName,
             o.abbreviation  AS abbreviation,
             o.sortingName   AS sortingName,
             o.color         AS color,
             o.country       AS country,
             o.foundedDate   AS foundedDate,
             o.dissolvedDate AS dissolvedDate
    `, { slug }, 'Read')

    if (!updated) return json({ error: 'Organization not found' }, 404)
    return json({ ok: true, ...updated })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
