/**
 * Publish or unpublish one entity, for every kind with an edit header (#373, state model #372).
 *
 * PUT /api/admin/<kind>/<slug>/state   — { state: 'published' | 'draft' }  →  { ok, state }
 *
 * An unpublished entity leaves the public view and keeps its edits (no separate copy). The current
 * state is read through the named query `admin.entityState`, which an editor may call.
 * Publishing or unpublishing rebuilds the list of pages (`_lib/sitemap.ts`), so a draft's address answers 404.
 * Editors and admins.
 */

import { requireEditor } from '~/_lib/require-editor.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf, updateEntity } from '~/_lib/entity-facade.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { isEntityState, STATE_KIND_NAMES } from '~/_lib/entity-state.ts'

import { withHistory } from '~/_lib/revisions.ts'
import { KINDS, findEntity, hasWaitingCopy, isStub } from '~/_lib/entity-working.ts'
import type { WorkingKind } from '../../../../../src/utils/workingCopy.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  WORKING?:       R2Bucket
}

const SLUG_RE = /^[a-z0-9-]+$/

export const onRequestPut: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard

  const kind = String(params.kind)
  const slug = String(params.slug)
  const labels = Object.hasOwn(STATE_KIND_NAMES, kind) ? STATE_KIND_NAMES[kind] : undefined
  if (!labels)             return json({ error: `Unknown kind: ${kind}` }, 400)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)

  const body = await request.json<{ state?: unknown }>().catch(() => null)
  if (!body || !isEntityState(body.state)) return json({ error: "state must be 'draft' or 'published'" }, 400)

  try {
    // Publishing the page alone would leave the saved edits behind (#540): they are published first.
    if (body.state === 'published' && Object.hasOwn(KINDS, kind) && await hasWaitingCopy(env, env.WORKING, `${labels[0]}:${slug}`)) {
      return json({ error: 'Publiser endringene først.' }, 409)
    }
    // A stub whose copy is gone must not be published as it is, with no name (#542, #611).
    if (body.state === 'published' && Object.hasOwn(KINDS, kind) && isStub((await findEntity(env, kind as WorkingKind, slug))?.props ?? {})) {
      return json({ error: 'Siden har ikke noe navn ennå og kan ikke publiseres.' }, 409)
    }
    // A change of state is an edit of its own in the log (#198): who unpublished this?
    const write = () => updateEntity(env, { labels, slug, props: { state: body.state as string }, actor: actorOf(guard), via: 'editor' })
    const res = Object.hasOwn(KINDS, kind)
      ? await withHistory(env, env.WORKING, `${(await findEntity(env, kind as WorkingKind, slug))?.label ?? labels[0]}:${slug}`, { actor: actorOf(guard), channel: 'editor' }, write)
      : await write()
    if (res === 'missing') return json({ error: 'Not found' }, 404)
    // The page is in the list of pages when it is published and not otherwise (#374).
    waitUntil(invalidateSitemap(env))
    return json({ ok: true, state: body.state })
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
