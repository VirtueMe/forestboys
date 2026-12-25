/**
 * The endpoints every kind with a working copy has (#539, #540, #583).
 *
 * GET    /api/admin/<kind>/:slug/working  → { etag, pending, editors, stamps, props, sections, links, notes, changes }
 * DELETE /api/admin/<kind>/:slug/working  → { ok, etag }   discard them (header `X-Working-Etag`)
 *        …/working?change=<key>           → { ok, etag }   undo one of them
 * POST   /api/admin/<kind>/:slug/publish  → { ok, etag, slug, applied }
 *
 * Publish takes the ETag of the copy the editor was looking at, so only what has been seen is published. 409 when someone
 * has saved since, or the graph has changed underneath (`drifted`); nothing is written then. Editors and admins.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireEditor } from './require-editor.ts'
import type { Neo4jEnv } from './neo4j.ts'
import { actorOf } from './entity-facade.ts'
import { invalidateSitemap, type SitemapBinding } from './sitemap.ts'
import { discardCopy, publishCopy, undoChange } from './entity-working.ts'
import { copyView } from './entity-working-view.ts'
import { failed, json, onEntity, seenEtag } from './working-request.ts'
import type { WorkingKind } from '../../src/utils/workingCopy.ts'

interface Env extends Neo4jEnv { SESSION_SECRET: string; WORKING: R2Bucket }
interface PublishEnv extends Env, SitemapBinding { PROPOSALS?: R2Bucket }

export const workingGet = (kind: WorkingKind): PagesFunction<Env> => async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  return onEntity(env, kind, String(params.slug), async entity => json(await copyView(env, env.WORKING, entity)))
}

export const workingDelete = (kind: WorkingKind): PagesFunction<Env> => async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  return onEntity(env, kind, String(params.slug), async (entity) => {
    const change = new URL(request.url).searchParams.get('change')
    const out = change
      ? await undoChange(env.WORKING, entity, seenEtag(request), actorOf(guard), change)
      : await discardCopy(env.WORKING, entity, seenEtag(request))
    return 'error' in out ? out : { etag: out.etag }
  })
}

export const workingPublish = (kind: WorkingKind): PagesFunction<PublishEnv> => async ({ request, env, params, waitUntil }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  return onEntity(env, kind, String(params.slug), async (entity) => {
    const out = await publishCopy(env, env.WORKING, entity, seenEtag(request), actorOf(guard), env.PROPOSALS)
    if ('error' in out) return failed(out)
    waitUntil(invalidateSitemap(env))
    return out
  })
}
