/**
 * POST /api/admin/transport/new — create a new Transport with its
 * scalar fields in one shot. Body must include { slug, canonicalName }
 * plus optional type and kind (`aircraft` | `vessel`, #458). Returns { ok, slug } so the client can navigate
 * to /transport/:slug.
 *
 * PATCH /api/admin/transport/:slug — save scalar fields to the working copy
 * (#626, header `X-Working-Etag`) of an
 * existing Transport. Body fields are all optional; only included
 * fields are written. Mirror of the Organization PATCH.
 *
 * The URL slug is always the sentinel `new` for POST; the real slug
 * comes from the body. Collision is scoped to :Transport.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { createStub } from '~/_lib/entity-stub.ts'
import { saveProps } from '~/_lib/entity-working.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'
import { parseKind } from '../../../../../src/utils/transportKind.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket }

interface CreateBody {
  slug?:          string
  canonicalName?: string
  type?:          string | null
  kind?:          string | null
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

  const kind = parseKind(body.kind)
  if ('error' in kind) return json({ error: kind.error }, 400)

  try {
    if (await aliasTaken(env, 'Transport', slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const made = await createStub(env, env.WORKING, {
      kind: 'transport', slug, actor: actorOf(guard),
      props: { canonicalName: body.canonicalName.trim(), type: norm(body.type), kind: kind.kind },
    })
    if (!made) return json({ error: `Slug finnes allerede for et fremkomstmiddel: ${slug}` }, 409)

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug, etag: made.etag })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

interface PatchBody {
  name?:    string
  type?:    string | null
  /** `aircraft` | `vessel`; null clears it (#458). */
  kind?:    string | null
  unit?:    string | null
  regser?:  string | null
  reserve?: string | null
}

function isStringOrNull(v: unknown): v is string | null {
  return v === null || typeof v === 'string'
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
  for (const f of ['type', 'unit', 'regser', 'reserve'] as const) {
    if (body[f] !== undefined && !isStringOrNull(body[f])) {
      return json({ error: `${f} must be a string or null` }, 400)
    }
  }

  let kind: { kind: string | null } | undefined
  if (body.kind !== undefined) {
    const parsed = parseKind(body.kind)
    if ('error' in parsed) return json({ error: parsed.error }, 400)
    kind = parsed
  }

  const props: Record<string, string | null> = {}

  const pushField = (prop: string, value: string | null) => {
    props[prop] = value?.trim() || null
  }

  if (body.name    !== undefined) props.canonicalName = body.name.trim()
  if (body.type    !== undefined) pushField('type', body.type)
  if (kind) props.kind = kind.kind
  if (body.unit    !== undefined) pushField('unit', body.unit)
  if (body.regser  !== undefined) pushField('regser', body.regser)
  if (body.reserve !== undefined) pushField('reserve', body.reserve)

  if (!Object.keys(props).length) return json({ ok: true, unchanged: true })

  return onEntity(env, 'transport', slug, async (transport) => {
    const out = await saveProps(env.WORKING, transport, seenEtag(request), actorOf(guard), props)
    if ('error' in out) return out
    const set = out.copy.ops.find(o => o.op === 'set-props')
    const saved = set?.op === 'set-props' ? set.props : {}
    const value = (prop: string) => prop in saved ? saved[prop].to : transport.props[prop] ?? null
    return {
      etag: out.etag,
      name: value('canonicalName') ?? transport.props.name ?? null, type: value('type'), kind: value('kind'),
      unit: value('unit'), regser: value('regser'), reserve: value('reserve'),
    }
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
