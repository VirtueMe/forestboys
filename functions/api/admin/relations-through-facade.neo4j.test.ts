/**
 * The relation endpoints of operations, incidents and organizations write through the entity facade (#198), against the local
 * Neo4j: the endpoints' real Cypher, only the admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other neo4j
 * tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const opFromLocation = await import('./operation/[slug]/from-location.ts')
const opToStation    = await import('./operation/[slug]/to-station.ts')
const opIncidents    = await import('./operation/[slug]/incidents.ts')
const opOrgs         = await import('./operation/[slug]/organizations.ts')
const opChildren     = await import('./operation/[slug]/sub-operations.ts')
const opUnits        = await import('./operation/[slug]/units.ts')
const opPersons      = await import('./operation/[slug]/persons.ts')
const incAtLocation  = await import('./incident/[slug]/at-location.ts')
const incInOperation = await import('./incident/[slug]/in-operation.ts')
const incChildren    = await import('./incident/[slug]/sub-incidents.ts')
const orgIncidents   = await import('./organization/[slug]/incidents.ts')
const orgOperations  = await import('./organization/[slug]/operations.ts')
const orgUnits       = await import('./organization/[slug]/units.ts')
const orgNote        = await import('./organization/[slug]/member-unit-note/[unitSlug].ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(c: string, p: Record<string, unknown> = {}) => runCypher<T>(env, c, p)

type Handler = (c: never) => Promise<Response>
const call = async (handler: unknown, params: Record<string, string>, body: unknown) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method: 'PATCH', body: JSON.stringify(body) }),
    env: { SESSION_SECRET: 's', ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}
const changes = (id: string) => q<{ c: Record<string, unknown> }>(`MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id }).then(r => r.map(x => x.c))

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('the relation endpoints write through the entity facade, against the local Neo4j', () => {
  const op = `${P}op`, op2 = `${P}op2`, inc = `${P}inc`, inc2 = `${P}inc2`, org = `${P}org`, unit = `${P}unit`
  const loc = `${P}loc`, stn = `${P}stn`, person = `${P}person`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Operation {slug: $op, state: 'published'}), (:Operation {slug: $op2, state: 'published'}),
                    (:Incident {slug: $inc, state: 'published'}), (:Incident {slug: $inc2, state: 'published'}),
                    (:Organization {slug: $org, state: 'published'}), (:Unit {slug: $unit, state: 'published'}),
                    (:Location {slug: $loc, state: 'published'}), (:Station {slug: $stn, state: 'published'}),
                    (:Person {slug: $person, state: 'published'})`, { op, op2, inc, inc2, org, unit, loc, stn, person })
  })
  afterAll(cleanup)

  // [name, handler, label, anchor slug, body, the logged edge, a check that the edge is there]
  const CASES: [string, unknown, string, string, unknown, string, string][] = [
    ['operation from-location', opFromLocation.onRequestPatch, 'Operation', op,  { locationSlug: loc },                       'edge:FROM',            `MATCH (:Operation {slug: '${op}'})-[r:FROM]->(:Location {slug: '${loc}'}) RETURN count(r) AS n`],
    ['operation to-station',    opToStation.onRequestPatch,    'Operation', op,  { stationSlug: stn },                        'edge:TO_STATION',      `MATCH (:Operation {slug: '${op}'})-[r:TO_STATION]->(:Station {slug: '${stn}'}) RETURN count(r) AS n`],
    ['operation incidents',     opIncidents.onRequestPatch,    'Operation', op,  { incidents: [{ incidentSlug: inc }] },      'edge:RELATED_TO',      `MATCH (:Operation {slug: '${op}'})-[r:RELATED_TO]->(:Incident {slug: '${inc}'}) RETURN count(r) AS n`],
    ['operation organizations', opOrgs.onRequestPatch,         'Operation', op,  { organizations: [{ organizationSlug: org }] }, 'edge:ORCHESTRATED_BY', `MATCH (:Operation {slug: '${op}'})-[r:ORCHESTRATED_BY]->(:Organization {slug: '${org}'}) RETURN count(r) AS n`],
    ['operation sub-operations', opChildren.onRequestPatch,    'Operation', op,  { children: [{ operationSlug: op2 }] },      'edge:RELATED_TO',      `MATCH (:Operation {slug: '${op}'})-[r:RELATED_TO]->(:Operation {slug: '${op2}'}) RETURN count(r) AS n`],
    ['operation units',         opUnits.onRequestPatch,        'Operation', op,  { units: [{ unitSlug: unit }] },             'edge:PARTICIPATED_IN', `MATCH (:Unit {slug: '${unit}'})-[r:PARTICIPATED_IN]->(:Operation {slug: '${op}'}) RETURN count(r) AS n`],
    ['operation persons',       opPersons.onRequestPatch,      'Operation', op,  { persons: [{ personSlug: person }] },       'edge:PARTICIPATED_IN', `MATCH (:Person {slug: '${person}'})-[r:PARTICIPATED_IN]->(:Operation {slug: '${op}'}) RETURN count(r) AS n`],
    ['incident at-location',    incAtLocation.onRequestPatch,  'Incident',  inc, { locationSlug: loc },                       'edge:AT',              `MATCH (:Incident {slug: '${inc}'})-[r:AT]->(:Location {slug: '${loc}'}) RETURN count(r) AS n`],
    ['incident in-operation',   incInOperation.onRequestPatch, 'Incident',  inc, { operationSlug: op2 },                      'edge:RELATED_TO',      `MATCH (:Operation {slug: '${op2}'})-[r:RELATED_TO]->(:Incident {slug: '${inc}'}) RETURN count(r) AS n`],
    ['incident sub-incidents',  incChildren.onRequestPatch,    'Incident',  inc, { children: [{ incidentSlug: inc2 }] },      'edge:RELATED_TO',      `MATCH (:Incident {slug: '${inc}'})-[r:RELATED_TO]->(:Incident {slug: '${inc2}'}) RETURN count(r) AS n`],
    ['organization incidents',  orgIncidents.onRequestPatch,   'Organization', org, { incidents: [{ incidentSlug: inc }] },    'edge:ORCHESTRATED_BY', `MATCH (:Incident {slug: '${inc}'})-[r:ORCHESTRATED_BY]->(:Organization {slug: '${org}'}) RETURN count(r) AS n`],
    ['organization operations', orgOperations.onRequestPatch,  'Organization', org, { operations: [{ operationSlug: op2 }] },  'edge:ORCHESTRATED_BY', `MATCH (:Operation {slug: '${op2}'})-[r:ORCHESTRATED_BY]->(:Organization {slug: '${org}'}) RETURN count(r) AS n`],
    ['organization units',      orgUnits.onRequestPatch,       'Organization', org, { units: [{ unitSlug: unit }] },          'edge:PART_OF',         `MATCH (:Unit {slug: '${unit}'})-[r:PART_OF]->(:Organization {slug: '${org}'}) RETURN count(r) AS n`],
  ]

  for (const [name, handler, label, slug, body, edge, check] of CASES) {
    it(`${name}: saved, logged as one edit of the ${label.toLowerCase()}, and a missing ${label.toLowerCase()} is a 404 that writes nothing`, async () => {
      const before = (await changes(`${label}:${slug}`)).length
      const res = await call(handler, { slug }, body)
      expect(res.status, JSON.stringify(res.body)).toBe(200)
      expect(Number((await q<{ n: number }>(check))[0].n)).toBe(1)
      const log = await changes(`${label}:${slug}`)
      expect(log).toHaveLength(before + 1)
      expect(log[before]).toMatchObject({ action: 'edited', via: 'editor', kind: label, summary: [edge] })

      const gone = `${P}nothing-${name.replace(/\W/g, '')}`
      expect((await call(handler, { slug: gone }, body)).status).toBe(404)
      expect(await changes(`${label}:${gone}`)).toHaveLength(0)
    })
  }

  it('the note about a member unit is an edit of the organization; a missing unit is a 404 that keeps the old note', async () => {
    const put = (u: string, n: number) => call(orgNote.onRequestPatch, { slug: org, unitSlug: u }, { sections: Array.from({ length: n }, (_, i) => ({ order: i + 1, content: '[]' })) })
    expect((await put(unit, 1)).body).toMatchObject({ ok: true, count: 1 })
    const note = () => q<{ n: number }>(`MATCH (:Organization {slug: $o})-[:HAS_MEMBER_UNIT_NOTE]->(d)-[:ABOUT_UNIT]->(:Unit {slug: $u}) RETURN count(d) AS n`, { o: org, u: unit }).then(r => Number(r[0].n))
    expect(await note()).toBe(1)
    expect((await changes(`Organization:${org}`)).pop()).toMatchObject({ summary: ['note:HAS_MEMBER_UNIT_NOTE'] })
    const logged = (await changes(`Organization:${org}`)).length
    expect((await put(`${P}no-unit`, 1)).status).toBe(404)
    expect(await note()).toBe(1)
    expect(await changes(`Organization:${org}`)).toHaveLength(logged)
  })
})
