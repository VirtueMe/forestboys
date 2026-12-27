/**
 * Event crew against a real Neo4j (the local one). Opt in with `npm run test:neo4j`. Refuses anything but localhost and
 * touches only nodes whose slug or key starts with `zz-test-`; the cleanup under test removes only stray assignments.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { memoryR2 } from './memory-r2.ts'
import { findEntity, publishCopy } from './entity-working.ts'
import { saveCrew } from './working-crew.ts'
import type { EventCrewInput } from './event-crew.ts'
import { DROP_STRAY_CREW } from './event-crew-cypher.ts'
import { saveEdgeSet } from './edge-set.ts'
import { QUERIES } from '../_queries/registry.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const ACTOR = { id: 'zz-test-user' }
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const op = `${P}op`, boat = `${P}boat`, plane = `${P}plane`, ola = `${P}ola`, kari = `${P}kari`, role = `${P}skipper`

async function cleanup() {
  await runCypher(env, `
    MATCH (a:CrewAssignment)-[:ON_EVENT]->(e) WHERE e.slug STARTS WITH $p DETACH DELETE a`, { p: P })
  await runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH $p OR n.key STARTS WITH $p DETACH DELETE n`, { p: P })
}

const crew = (transport = boat) => runCypher<{ id: string; person: string; role: string | null }>(env, `
  MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ON_EVENT]->({slug: $op}), (a)-[:ABOARD]->({slug: $transport})
  RETURN a.id AS id, p.slug AS person, a.role AS role ORDER BY person
`, { op, transport })

const participants = () => runCypher<{ person: string }>(env,
  `MATCH (p:Person)-[:PARTICIPATED_IN]->({slug: $op}) RETURN p.slug AS person ORDER BY person`, { op })

/** As an editor does it: the crew of one transport saved to the event's working copy, and published. */
async function setCrew(event: string, transport: string, rows: EventCrewInput[]) {
  const bucket = memoryR2() as never
  const entity = (await findEntity(env, 'event', event))!
  const saved = await saveCrew(env, bucket, entity, null, ACTOR, transport, rows)
  if ('error' in saved) return saved
  // Nothing changed is nothing to publish.
  if (saved.etag) {
    const published = await publishCopy(env, bucket, entity, saved.etag, ACTOR)
    if ('error' in published) return published
  }
  return { ids: saved.ids }
}

const ids = (out: Awaited<ReturnType<typeof setCrew>>): string[] => {
  if ('error' in out) throw new Error(out.error)
  return out.ids
}

describe.skipIf(!ENABLED)('event crew, against the local Neo4j', () => {
  beforeAll(() => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
  })
  beforeEach(async () => {
    await cleanup()
    await runCypher(env, `
      CREATE (e:Operation {slug: $op, id: $op}), (b:Transport {slug: $boat, id: $boat}), (f:Transport {slug: $plane, id: $plane}),
             (e)-[:USED]->(b), (e)-[:USED]->(f),
             (:Person {slug: $ola, id: $ola}), (:Person {slug: $kari, id: $kari}), (:Role {key: $role, scopes: ['crew']})
    `, { op, boat, plane, ola, kari, role })
  })
  afterAll(cleanup)

  it('lists a transport the crews of its events, also after the slug is renamed', async () => {
    ids(await setCrew(op, boat, [{ personSlug: ola, role }]))
    ids(await setCrew(op, plane, [{ personSlug: kari }]))
    const of = (slug: string) => runCypher<{ eventSlug: string; personSlug: string; role: string | null }>(env, QUERIES.get('transport.eventCrew')!.cypher, { slug, drafts: true }, 'Read')
    expect((await of(boat)).map(r => [r.eventSlug, r.personSlug, r.role])).toEqual([[op, ola, role]])

    await runCypher(env, `MATCH (t:Transport {slug: $boat}) SET t.slug = $to`, { boat, to: `${boat}-ny` })
    expect((await of(`${boat}-ny`)).map(r => r.personSlug)).toEqual([ola])
  })

  it('assigns per transport and adds the person to the event once', async () => {
    ids(await setCrew(op, boat, [{ personSlug: ola, role }]))
    ids(await setCrew(op, plane, [{ personSlug: ola }]))
    expect((await crew()).map(c => [c.person, c.role])).toEqual([[ola, role]])
    expect((await crew(plane)).map(c => [c.person, c.role])).toEqual([[ola, null]])
    expect((await participants()).map(p => p.person)).toEqual([ola])
  })

  it('keeps ids on a re-save, and leaves a removed crew member in the event', async () => {
    const [a, b] = ids(await setCrew(op, boat, [{ personSlug: ola }, { personSlug: kari }]))
    expect(ids(await setCrew(op, boat, [{ id: a, personSlug: ola, role }]))).toEqual([a])
    expect(await crew()).toEqual([{ id: a, person: ola, role }])
    expect(b).not.toBe(a)
    expect((await participants()).map(p => p.person)).toEqual([kari, ola])
  })

  it('keeps the order the list was saved in', async () => {
    const order = () => runCypher<{ person: string }>(env, `
      MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ON_EVENT]->({slug: $op}) RETURN p.slug AS person ORDER BY a.order
    `, { op })
    const [a, b] = ids(await setCrew(op, boat, [{ personSlug: ola }, { personSlug: kari }]))
    expect((await order()).map(c => c.person)).toEqual([ola, kari])
    ids(await setCrew(op, boat, [{ id: b, personSlug: kari }, { id: a, personSlug: ola }]))
    expect((await order()).map(c => c.person)).toEqual([kari, ola])
  })

  it('rejects an unknown role, a doubled row and a transport the event did not use', async () => {
    expect(await setCrew(op, boat, [{ personSlug: ola, role: `${P}nope` }])).toMatchObject({ status: 400 })
    expect(await setCrew(op, boat, [{ personSlug: ola }, { personSlug: ola }])).toMatchObject({ status: 400 })
    expect(await setCrew(op, `${P}other`, [])).toMatchObject({ status: 404 })
    expect(await crew()).toEqual([])
  })

  it('drops the assignments of a person taken off the event, and of a transport taken off it', async () => {
    ids(await setCrew(op, boat, [{ personSlug: ola }, { personSlug: kari }]))
    ids(await setCrew(op, plane, [{ personSlug: ola }]))
    await saveEdgeSet(env, {
      actor: ACTOR, via: 'editor',
      anchor: { label: 'Operation', slug: op }, rel: 'PARTICIPATED_IN', direction: 'in', targetLabel: 'Person',
      items: [{ slug: ola }],
    })
    expect((await crew()).map(c => c.person)).toEqual([ola])

    await runCypher(env, `MATCH ({slug: $op})-[r:USED]->({slug: $plane}) DELETE r`, { op, plane })
    await runCypher(env, DROP_STRAY_CREW)
    expect(await crew(plane)).toEqual([])
    expect((await crew()).map(c => c.person)).toEqual([ola])
  })

  it('drops the assignments of a deleted person', async () => {
    ids(await setCrew(op, boat, [{ personSlug: ola }]))
    await runCypher(env, `MATCH (p:Person {slug: $ola}) DETACH DELETE p`, { ola })
    await runCypher(env, DROP_STRAY_CREW)
    const left = await runCypher<{ n: number }>(env, `MATCH (a:CrewAssignment)-[:ON_EVENT]->({slug: $op}) RETURN count(a) AS n`, { op })
    expect(Number(left[0].n)).toBe(0)
  })
})
