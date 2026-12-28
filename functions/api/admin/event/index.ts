/**
 * POST /api/admin/event — create an Incident or Operation.
 *
 * Body: { kind: 'incident' | 'operation', slug, name, date?, forPerson?, forOrg? }
 *
 * The event is a stub and a working copy (#611); nothing but the bare page is written to the graph. The first link, when
 * the editor came from a person or an organization, waits in a working copy too: in the person's, so it shows on that page,
 * and for an organization, which has none, in the event's.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { actorOf } from '~/_lib/entity-facade.ts'
import { addLink, createStub, deleteStub } from '~/_lib/entity-stub.ts'
import { findEntity, selfRef } from '~/_lib/entity-working.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { aliasTaken, aliasTakenMessage } from '~/_lib/slug-alias.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface Body {
  kind?:      'incident' | 'operation'
  slug?:      string
  name?:      string
  date?:      string | null
  forPerson?: string | null
  forOrg?:    string | null
}

function isDateOrNull(v: unknown): v is string | null {
  if (v === null || v === undefined) return true
  return typeof v === 'string' && /^\d{4}(-\d{2}(-\d{2})?)?$/.test(v)
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)

  const { kind, slug, name, date, forPerson, forOrg } = body
  if (kind !== 'incident' && kind !== 'operation') return json({ error: "kind must be 'incident' or 'operation'" }, 400)
  if (typeof slug !== 'string' || !/^[a-z0-9-]+$/.test(slug)) return json({ error: 'slug must be lowercase kebab-case' }, 400)
  if (typeof name !== 'string' || !name.trim()) return json({ error: 'name must be a non-empty string' }, 400)
  if (!isDateOrNull(date)) return json({ error: `Bad date: ${String(date)}` }, 400)
  if (forPerson !== undefined && forPerson !== null && (typeof forPerson !== 'string' || !forPerson)) {
    return json({ error: 'Bad forPerson' }, 400)
  }
  if (forOrg !== undefined && forOrg !== null && (typeof forOrg !== 'string' || !forOrg)) {
    return json({ error: 'Bad forOrg' }, 400)
  }

  const label    = kind === 'operation' ? 'Operation' : 'Incident'
  const nameProp = kind === 'operation' ? 'codeName' : 'title'
  const personEdge = kind === 'operation' ? 'PARTICIPATED_IN' : 'INVOLVED_IN'

  try {
    const [collision] = await runCypher<{ exists: boolean }>(env, `
      OPTIONAL MATCH (n {slug: $slug})
      RETURN n IS NOT NULL AS exists
    `, { slug })
    if (collision?.exists) return json({ error: `Slug already in use: ${slug}` }, 409)
    if (await aliasTaken(env, label, slug)) return json({ error: aliasTakenMessage(slug) }, 409)

    const person = forPerson ? await findEntity(env, 'person', forPerson) : null
    if (forPerson && !person) return json({ error: `Finnes ikke: person ${forPerson}` }, 404)
    const [org] = forOrg
      ? await runCypher<{ id: string }>(env, `MATCH (o:Organization {slug: $forOrg}) RETURN o.id AS id`, { forOrg }, 'Read')
      : []
    if (forOrg && !org?.id) return json({ error: `Finnes ikke: organization ${forOrg}` }, 404)

    const actor = actorOf(guard)
    const made = await createStub(env, env.WORKING, {
      kind: 'event', label, slug, actor, props: { [nameProp]: name.trim(), date: date ?? null },
    })
    if (!made) return json({ error: `Slug already in use: ${slug}` }, 409)

    // An event without the link it was made for is not what was asked for.
    try {
      if (org) await addLink(env.WORKING, made.entity, actor, { type: 'ORCHESTRATED_BY', from: selfRef(made.entity), to: `Organization:${org.id}`, props: {} })
      if (person) await addLink(env.WORKING, person, actor, { type: personEdge, from: selfRef(person), to: selfRef(made.entity), props: { state: 'verified', sourceRef: 'admin-edit' } })
    } catch (e) {
      await deleteStub(env, env.WORKING, made.entity, actor)
      throw e
    }

    waitUntil(invalidateSitemap(env))

    return json({ ok: true, slug, kind })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
