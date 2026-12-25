/**
 * PATCH /api/admin/person/:slug/ranks — save the person's rank history to the working copy (#539)
 * (docs/PERSON-RANKS.md R2): `(Person)-[:HELD_RANK {id, from, to, acting, state}]->(Rank)`.
 *
 * Body: { ranks: [{ id?, rankSlug, from?, to?, acting?, sourceRefs? }] }
 * Returns: { ok, ids } — entry ids in input order (new entries get fresh ids).
 *
 * - `from` / `to` are partial dates (YYYY, YYYY-MM, YYYY-MM-DD); empty `to`
 *   means open.
 * - Kept entries keep their id, so their notes (HAS_RANK_NOTE, keyed by
 *   rankEntryId) stay attached; notes of removed entries are deleted.
 * - `sourceRefs` — what proves the entry (a document, a page): SourceRef
 *   strings, checked against existing Sources (functions/_lib/source-refs.ts).
 *   The note's own citations are separate.
 * - Editor-entered entries are `verified`.
 * - The known rank (RANK) is separate — see ./rank.ts.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { saveRelations } from '~/_lib/entity-working-relations.ts'
import { onEntity, seenEtag } from '~/_lib/working-request.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { actorOf } from '~/_lib/entity-facade.ts'
import { periodError } from '~/_lib/period.ts'
import { parseSourceRefs, unknownSources } from '~/_lib/source-refs.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING:        R2Bucket
}

interface RankInput {
  id?:       unknown
  rankSlug?: unknown
  from?:     unknown
  to?:       unknown
  acting?:   unknown
  sourceRefs?: unknown
}

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<{ ranks?: RankInput[] }>().catch(() => null)
  if (!body || !Array.isArray(body.ranks)) return json({ error: 'ranks must be an array' }, 400)

  const refsPerEntry: string[][] = []
  for (const r of body.ranks) {
    if (typeof r.rankSlug !== 'string' || !r.rankSlug) return json({ error: 'Bad rankSlug' }, 400)
    const refs = parseSourceRefs(r.sourceRefs)
    if ('error' in refs) return json({ error: refs.error }, 400)
    refsPerEntry.push(refs.refs)
    const period = periodError(r.from, r.to)
    if (period) return json({ error: period }, 400)
    if (r.id !== undefined && r.id !== null && (typeof r.id !== 'string' || !r.id)) return json({ error: 'Ugyldig id' }, 400)
    if (r.acting !== undefined && r.acting !== null && typeof r.acting !== 'boolean') return json({ error: 'Bad acting' }, 400)
  }

  const ranks = body.ranks.map((r, i) => ({
    label: 'Rank', slug: r.rankSlug as string, edgeId: typeof r.id === 'string' ? r.id : undefined,
    props: {
      from: typeof r.from === 'string' ? r.from : null, to: typeof r.to === 'string' ? r.to : null,
      acting: r.acting === true, sourceRefs: refsPerEntry[i],
    },
  }))

  return onEntity(env, 'person', slug, async (person) => {
    const known = await runCypher<{ slug: string }>(env, `MATCH (rk:Rank) WHERE rk.slug IN $wanted RETURN rk.slug AS slug`,
      { wanted: ranks.map(r => r.slug) }, 'Read')
    const unknown = ranks.map(r => r.slug).filter(s => !known.some(k => k.slug === s))
    if (unknown.length) return json({ error: `Ukjent grad: ${[...new Set(unknown)].join(', ')}` }, 400)
    const missingSources = await unknownSources(env, refsPerEntry.flat())
    if (missingSources.length) return json({ error: `Kilden finnes ikke: ${missingSources.join(', ')}` }, 400)
    return saveRelations(env, env.WORKING, person, seenEtag(request), actorOf(guard), 'ranks', ranks)
  })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
