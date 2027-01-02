/**
 * One version of a page (#520). Editors and admins.
 *
 * GET  /api/admin/<kind>/:slug/history/:at  → { revision, current, waiting }   links by the slugs the pages have now;
 *      `waiting`: who has unpublished edits, which a restore drops.
 * POST /api/admin/<kind>/:slug/history/:at  → { ok, applied }                  restore it: written to the graph at once.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { requireEditor } from '~/_lib/require-editor.ts'
import type { Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { loadCopy } from '~/_lib/entity-working.ts'
import { readContent, readRevision } from '~/_lib/revisions.ts'
import { restoreRevision } from '~/_lib/revision-restore.ts'
import { loadPageIndex } from '~/_lib/working-refs.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { failed, json, onEntity } from '~/_lib/working-request.ts'
import { isWorkingKind, hasChanges } from '../../../../../../src/utils/workingCopy.ts'
import { referredKeys, toSlugs } from '../../../../../../src/utils/workingRefs.ts'
import type { RevisionContent } from '../../../../../../src/utils/revisions.ts'

interface Env extends Neo4jEnv, SitemapBinding { SESSION_SECRET: string; WORKING: R2Bucket }

/** The content with its page links as the pages are addressed now. */
async function addressed(env: Env, c: RevisionContent): Promise<RevisionContent> {
  const ops = c.sections.map(s => ({ op: 'set-description' as const, order: s.order, content: s.content, expectedSha: '' }))
  const out = toSlugs(ops, await loadPageIndex(env, referredKeys(ops))).value
  return { ...c, sections: c.sections.map((s, i) => ({ ...s, content: (out[i] as { content: string }).content })) }
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  const kind = String(params.kind)
  if (!isWorkingKind(kind)) return json({ error: `Unknown kind: ${kind}` }, 404)
  return onEntity(env, kind, String(params.slug), async (entity) => {
    const revision = await readRevision(env.WORKING, kind, entity.id, decodeURIComponent(String(params.at)))
    if (!revision) return json({ error: 'Finnes ikke: versjonen' }, 404)
    const { copy } = await loadCopy(env.WORKING, entity)
    return {
      revision: { ...revision, ...await addressed(env, revision) },
      current:  await addressed(env, await readContent(env, entity)),
      waiting:  hasChanges(copy) ? copy.editors.map(e => e.name) : [],
    }
  })
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireEditor(request, env)
  if (guard instanceof Response) return guard
  const kind = String(params.kind)
  if (!isWorkingKind(kind)) return json({ error: `Unknown kind: ${kind}` }, 404)
  return onEntity(env, kind, String(params.slug), async (entity) => {
    const out = await restoreRevision(env, env.WORKING, entity, decodeURIComponent(String(params.at)), actorOf(guard))
    if ('error' in out) return failed(out)
    waitUntil(invalidateSitemap(env))
    return out
  })
}
