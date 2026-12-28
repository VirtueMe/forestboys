/**
 * Delete an entity into the trash (#519), for every kind with an edit header.
 *
 * GET  /api/admin/<kind>/<slug>/delete   →  the plan: what goes with the entity, and what stops the delete
 * POST /api/admin/<kind>/<slug>/delete   →  { ok, trash }: the snapshot is written first, then the graph is cleared
 *
 * A published entity has to be unpublished first, and an open bundle that touches it decided. Admins only.
 * Restore and delete for good are under /api/admin/deleted. docs/TRASH.md.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { type Neo4jEnv } from '~/_lib/neo4j.ts'
import { invalidateSitemap, type SitemapBinding } from '~/_lib/sitemap.ts'
import { deleteToTrash, failure, planDelete, type DeletePlan } from '~/_lib/trash.ts'
import { SLUG_RE } from '~/_lib/slug-alias.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { KINDS, findEntity, isStub } from '~/_lib/entity-working.ts'
import { deleteStub, stubName } from '~/_lib/entity-stub.ts'
import type { WorkingKind } from '../../../../../src/utils/workingCopy.ts'

interface Env extends Neo4jEnv, SitemapBinding {
  SESSION_SECRET: string
  PROPOSALS?:     R2Bucket
  WORKING:        R2Bucket
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  const slug = String(params.slug)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)
  try {
    const plan = await planDelete(env, String(params.kind), slug)
    const stub = bare(plan) ? await stubAt(env, plan.kind, slug) : null
    return json({ ok: true, plan: stub ? { ...plan, name: await stubName(env.WORKING, stub), neverPublished: true } : plan })
  } catch (e) {
    return failure(e)
  }
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env, params, waitUntil }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard
  const slug = String(params.slug)
  if (!SLUG_RE.test(slug)) return json({ error: 'slug must match /^[a-z0-9-]+$/' }, 400)
  try {
    // A page that was never published has nothing to keep (#542, #611). What stops a delete stops this one too.
    const stub = await stubAt(env, String(params.kind), slug)
    const plan = stub ? await planDelete(env, String(params.kind), slug) : null
    if (stub && plan && bare(plan) && !plan.blockers.length) {
      if (!await deleteStub(env, env.WORKING, stub, actorOf(guard))) return json({ error: 'Siden ble lagret akkurat nå. Prøv igjen.' }, 409)
      waitUntil(invalidateSitemap(env))
      return json({ ok: true, trash: null })
    }
    const trash = await deleteToTrash(env, String(params.kind), slug, { id: guard.id, name: guard.name })
    waitUntil(invalidateSitemap(env))
    return json({ ok: true, trash })
  } catch (e) {
    return failure(e)
  }
}

/** Nothing in the graph but the page itself. Photos and links other pages have written are kept, in the trash. */
const bare = (plan: DeletePlan) => !plan.images && !plan.crew && !Object.keys(plan.relations ?? {}).length

/** The page, when it is of a kind with working copies and has never been published. */
async function stubAt(env: Env, kind: string, slug: string) {
  if (!Object.hasOwn(KINDS, kind)) return null
  const entity = await findEntity(env, kind as WorkingKind, slug)
  return entity && isStub(entity.props) ? entity : null
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
