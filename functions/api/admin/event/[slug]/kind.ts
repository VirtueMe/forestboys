/**
 * PATCH /api/admin/event/:slug/kind — flip a node between Incident and Operation.
 *
 * Body: { kind: 'incident' | 'operation' }
 *
 * The rewrite is functions/_lib/event-kind.ts (one transaction). Demotion
 * refuses with the blocker list (ORCHESTRATED_BY orgs, participating units)
 * unless `force` — then those edges are stripped.
 * Refused while the event has saved edits that are not published, except for one never published, which holds its name and
 * text in the working copy only (#611): those move with the kind, as do links to it waiting in other copies.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { DEMOTE_BLOCKERS, DEMOTE_TO_INCIDENT, PROMOTE_TO_OPERATION } from '~/_lib/event-kind.ts'
import type { R2Bucket } from '@cloudflare/workers-types'
import { WAITING_COPY, findEntity, hasWaitingCopy, isStub, loadCopy, type Entity } from '~/_lib/entity-working.ts'
import { isHeld, writeWorkingCopy } from '~/_lib/working-copies.ts'
import { turnLinks } from '~/_lib/working-links.ts'
import type { BundleOp } from '~/_lib/bundle-validate.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
  WORKING: R2Bucket
}

interface Body {
  kind?:  'incident' | 'operation'
  /** Skip blocker check + auto-strip blocking edges. Demote-only. */
  force?: boolean
}

interface Blockers { orgs: { slug: string; name: string }[]; units: { slug: string; name: string }[] }

export const onRequestPatch: PagesFunction<Env> = async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const slug = String(params.slug)
  const body = await request.json<Body>().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const target = body.kind
  if (target !== 'incident' && target !== 'operation') {
    return json({ error: "kind must be 'incident' or 'operation'" }, 400)
  }

  try {
    const [current] = await runCypher<{ kind: string | null }>(env, `
      MATCH (n {slug: $slug})
      WHERE n:Incident OR n:Operation
      RETURN CASE WHEN 'Incident' IN labels(n) THEN 'incident'
                  WHEN 'Operation' IN labels(n) THEN 'operation'
                  ELSE NULL END AS kind
    `, { slug })

    if (!current?.kind) return json({ error: 'Node not found or not an Incident/Operation' }, 404)
    if (current.kind === target) return json({ ok: true, kind: target, unchanged: true })

    // Saved edits are made for the kind the event has (#584, #610): changing it would strand them.
    const entity = await findEntity(env, 'event', slug)
    const stub = entity && isStub(entity.props) ? entity : null
    // Saved edits are made for the kind the event has (#584, #610): changing it would strand them.
    if (!stub && await hasWaitingCopy(env, env.WORKING, `${current.kind === 'incident' ? 'Incident' : 'Operation'}:${slug}`)) return json({ error: WAITING_COPY }, 409)

    const slugs = [slug]
    // Also for a stub: other pages write their links to it straight to the graph.
    if (target === 'incident' && !body.force) {
      const [b] = await runCypher<Blockers>(env, DEMOTE_BLOCKERS, { slugs })
      if (b && (b.orgs.length || b.units.length)) {
        return json({
          error: "Kan ikke endre til hendelse — fjern eller bekreft først.",
          blockers: { orgs: b.orgs, units: b.units },
        }, 409)
      }
    }
    const change = () => runCypher(env, target === 'incident' ? DEMOTE_TO_INCIDENT : PROMOTE_TO_OPERATION, { slugs })
    if (stub) return await turnStub(env, stub, target, change)
    await change()
    return json({ ok: true, kind: target })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

/** What a new event's copy can take to the other kind: its name, its text and the organization it was made from. */
const turns = (op: BundleOp) =>
  op.op === 'set-props' || op.op === 'set-description' || ((op.op === 'add-edge' || op.op === 'remove-edge') && op.type === 'ORCHESTRATED_BY')

/** A stub's name and text are in its working copy only, so they move with the kind, as do the links waiting elsewhere. */
async function turnStub(env: Env, entity: Entity, target: 'incident' | 'operation', change: () => Promise<unknown>): Promise<Response> {
  const { copy, etag } = await loadCopy(env.WORKING, entity)
  if (isHeld(copy)) return json({ error: 'Siden lagres eller publiseres akkurat nå. Prøv igjen om litt.' }, 409)
  if (!copy.ops.every(turns)) return json({ error: 'Siden har koblinger som ikke er publisert. Angre dem før du bytter type.' }, 409)

  const label = target === 'incident' ? 'Incident' : 'Operation'
  const [from, to] = target === 'incident' ? ['codeName', 'title'] : ['title', 'codeName']
  const rename = <T>(record: Record<string, T>, key: string, next: string) =>
    Object.fromEntries(Object.entries(record).map(([k, v]) => [k === key ? next : k, v]))
  const self = (ref: string) => ref === `${entity.label}:${entity.id}` ? `${label}:${entity.id}` : ref
  const turned = {
    ...copy,
    ops: copy.ops.map(o => o.op === 'set-props' ? { ...o, props: rename(o.props, from, to) }
      : o.op === 'add-edge' || o.op === 'remove-edge' ? { ...o, from: self(o.from), to: self(o.to) } : o),
    ...(copy.stamps ? { stamps: rename(copy.stamps, `prop:${from}`, `prop:${to}`) } : {}),
  }
  const written = await writeWorkingCopy(env.WORKING, turned, etag)
  if (!written) return json({ error: 'Siden ble lagret akkurat nå. Prøv igjen.' }, 409)
  try {
    await change()
  } catch (e) {
    await writeWorkingCopy(env.WORKING, copy, written)
    throw e
  }
  await turnLinks(env.WORKING, entity.id, label)
  return json({ ok: true, kind: target })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}
