/**
 * Duplicate an entity, for every kind with an edit header (#375).
 *
 * POST /api/admin/<kind>/<slug>/duplicate   — { slug?: string }  →  { ok, slug, sections }
 *
 * The copy is a new `draft` of the same kind with the original's scalar properties and description sections; relations,
 * images and source links stay behind (`_lib/duplicate.ts`). Its name gets « (kopi)» and its slug follows from that name,
 * unless the body names one. Admins, like the other create endpoints.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { duplicateEntity } from '~/_lib/duplicate.ts'
import { duplicateStub } from '~/_lib/entity-stub.ts'
import { KINDS } from '~/_lib/entity-working.ts'
import type { WorkingKind } from '../../../../../src/utils/workingCopy.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { SLUG_RE } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const kind = String(params.kind)
  const slug = String(params.slug)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)

  const empty: { slug?: unknown } = {}
  const body = await request.json<{ slug?: unknown }>().catch(() => empty)
  if (body.slug !== undefined && typeof body.slug !== 'string') return json({ error: 'slug må være en tekst' }, 400)

  try {
    // A kind with working copies is duplicated as a stub and a working copy (#542, #611); the others into the graph.
    const res = Object.hasOwn(KINDS, kind)
      ? await duplicateStub(env, env.WORKING, kind as WorkingKind, slug, actorOf(guard), body.slug)
      : await duplicateEntity(env, kind, slug, { actor: actorOf(guard), via: 'editor' }, body.slug)
    if (!res.ok) return json({ error: res.error }, res.status)
    waitUntil(invalidateSitemap(env))   // like the create endpoints: the list of pages is rebuilt per audience (#374)
    return json({ ok: true, slug: res.slug, sections: res.sections })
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
