/**
 * The crew of an event's transports in a working copy (#584): one `set-crew` op per transport, holding its whole list, as
 * the editor sends it. Publishing writes it with `crewStatements` (event-crew.ts).
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { runCypher, type CypherStatement, type Neo4jEnv } from './neo4j.ts'
import { crewSha } from './working-crew-ops.ts'
import { checkRoles, crewShapeError, crewStatements, type EventCrewInput } from './event-crew.ts'
import { loadCopy, savedKind, saveOps, selfRef, type Entity, type Seen, type WorkingFailure } from './entity-working.ts'
import { ADMIN_EDGE } from './edge-set.ts'
import type { Actor } from './entity-facade.ts'
import type { BundleOp, SetCrewOp } from './bundle-validate.ts'

interface LiveCrew {
  id:         string
  /** `Person:<id>`. */
  person:     string
  personSlug: string
  personName: string | null
  role:       string | null
}

const slugOf = (ref: string) => ref.slice(ref.indexOf(':') + 1)

/** The link from a person to an event of this label. */
const personEdge = (label: string) => label === 'Incident' ? 'INVOLVED_IN' : 'PARTICIPATED_IN'

export function readCrew(env: Neo4jEnv, eventSlug: string, transportSlug: string): Promise<LiveCrew[]> {
  return runCypher<LiveCrew>(env, `
    MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ON_EVENT]->(:Operation|Incident {slug: $event}),
          (a)-[:ABOARD]->(:Transport {slug: $transport})
    RETURN a.id AS id, 'Person:' + p.id AS person, p.slug AS personSlug, p.canonicalName AS personName, a.role AS role
    ORDER BY coalesce(a.order, 999), personName`, { event: eventSlug, transport: transportSlug }, 'Read')
}

/** `op` with the slugs the pages have now, as publishing hands it to the apply. */
export async function crewOpStatements(env: Neo4jEnv, kind: string, slug: string, op: SetCrewOp): Promise<CypherStatement[]> {
  if (kind !== 'Operation' && kind !== 'Incident') throw new Error(`set-crew: ${kind}:${slug} is not an event`)
  const transport = slugOf(op.transport)
  const live = new Map((await readCrew(env, slug, transport)).map(c => [c.id, c.personSlug]))
  const items = op.crew.map((c, i) => ({
    kept: live.get(c.id) === slugOf(c.person), id: c.id, personSlug: slugOf(c.person), role: c.role, order: i + 1,
  }))
  return crewStatements({ event: slug, transport }, items, personEdge(kind))
}

/** The changed lists as the page shows them, by the transport's slug. */
export async function crewView(env: Neo4jEnv, ops: readonly BundleOp[]) {
  const crews = ops.filter((o): o is SetCrewOp => o.op === 'set-crew')
  if (!crews.length) return null
  const names = new Map((await runCypher<{ slug: string; name: string | null }>(env,
    `MATCH (p:Person) WHERE p.slug IN $slugs RETURN p.slug AS slug, p.canonicalName AS name`,
    { slugs: crews.flatMap(o => o.crew.map(c => slugOf(c.person))) }, 'Read')).map(r => [r.slug, r.name]))
  return Object.fromEntries(crews.map(o => [slugOf(o.transport), o.crew.map(c => {
    const personSlug = slugOf(c.person)
    return { id: c.id, personSlug, personName: names.get(personSlug) ?? personSlug, role: c.role }
  })]))
}

/** The published crew in one line. */
export async function crewText(env: Neo4jEnv, eventSlug: string, transportSlug: string): Promise<string | null> {
  const crew = await readCrew(env, eventSlug, transportSlug)
  return crew.map(c => c.personName ?? c.personSlug).join(', ') || null
}

/**
 * Save the crew of one transport to the event's working copy. Someone who is not among the event's people is added to
 * them, as a direct save adds them. Returns the assignment ids in the order sent.
 */
export async function saveCrew(
  env: Neo4jEnv, bucket: R2Bucket, entity: Entity, etag: Seen, actor: Actor, transportSlug: string, crew: EventCrewInput[],
): Promise<{ etag: string; ids: string[] } | WorkingFailure> {
  const bad = crewShapeError(crew) ?? await checkRoles(env, transportSlug, crew, await savedKind(env, bucket, transportSlug))
  if (bad) return { error: bad, status: 400 }

  const [transport] = await runCypher<{ id: string; used: boolean }>(env, `
    MATCH (t:Transport {slug: $transport})
    RETURN t.id AS id, EXISTS { (:Operation|Incident {slug: $event})-[:USED]->(t) } AS used`,
    { event: entity.slug, transport: transportSlug }, 'Read')
  const slugs = [...new Set(crew.map(c => c.personSlug!))]
  const people = await runCypher<{ slug: string; id: string; on: boolean }>(env, `
    MATCH (p:Person) WHERE p.slug IN $slugs
    RETURN p.slug AS slug, p.id AS id, EXISTS { (p)-[:PARTICIPATED_IN|INVOLVED_IN]->(:Operation|Incident {slug: $event}) } AS on`,
    { event: entity.slug, slugs }, 'Read')
  const person = new Map(people.map(p => [p.slug, p]))
  const missing = slugs.filter(s => !person.has(s))
  if (missing.length) return { error: `Finnes ikke: ${missing.map(m => `person:${m}`).join(', ')}`, status: 400 }

  const { copy } = await loadCopy(bucket, entity)
  const self = selfRef(entity)
  const ref = `Transport:${transport?.id}`
  const linked = !!transport && !copy.ops.some(o => o.op === 'remove-edge' && o.type === 'USED' && o.to === ref)
    && (transport.used || copy.ops.some(o => o.op === 'add-edge' && o.type === 'USED' && o.to === ref))
  if (!linked) return { error: `Transportmiddelet ${transportSlug} er ikke knyttet til ${entity.slug}`, status: 404 }

  const live = await readCrew(env, entity.slug, transportSlug)
  let ids: string[] = []
  const out = await saveOps(bucket, entity, etag, actor, async (before) => {
    const held = before.ops.find((o): o is SetCrewOp => o.op === 'set-crew' && o.transport === ref)
    const own = new Map([...live, ...held?.crew ?? []].map(c => [c.id, c.person]))
    // Taken off the event and not published yet: the page still sends the places they have in the published crew, which
    // go with them. Only a new place puts them back.
    const removed = new Set(before.ops.flatMap(o => o.op === 'remove-edge' && o.type === personEdge(entity.label) && o.to === self ? [o.from] : []))
    const rows = crew.map((c) => {
      const who = `Person:${person.get(c.personSlug!)!.id}`
      const kept = !!c.id && own.get(c.id) === who
      return { kept, row: { id: kept ? c.id! : crypto.randomUUID(), person: who, role: c.role || null } }
    })
    ids = rows.map(r => r.row.id)
    const next = rows.filter(r => !(r.kept && removed.has(r.row.person))).map(r => r.row)

    let ops = before.ops.filter(o => o !== held)
    if (await crewSha(next) !== await crewSha(live.filter(c => !removed.has(c.person)))) {
      ops.push({ op: 'set-crew', transport: ref, crew: next, expectedSha: held?.expectedSha ?? await crewSha(live) })
    }

    for (const p of people) {
      const from = `Person:${p.id}`
      const link = (o: BundleOp) => (o.op === 'add-edge' || o.op === 'remove-edge') && o.type === personEdge(entity.label) && o.from === from
      if (!next.some(c => c.person === from) || ops.some(o => o.op === 'add-edge' && link(o))) continue
      // Taken off and put back as crew: they stay.
      if (p.on) ops = ops.filter(o => !link(o))
      else ops.push({ op: 'add-edge', type: personEdge(entity.label), from, to: self, props: { ...ADMIN_EDGE }, was: null })
    }
    return { ops }
  })
  return 'error' in out ? out : { etag: out.etag, ids }
}
