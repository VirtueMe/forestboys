/**
 * Crew role against transport kind (#458), against a real Neo4j (the local one). Opt in with `npm run test:neo4j`.
 * Refuses anything but localhost and touches only nodes whose slug or key starts with `zz-test-`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { replaceCrew } from './crew.ts'
import { replaceEventCrew } from './event-crew.ts'
import { findMisfitRole } from './crew-kind.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const BY = { actor: { id: 'zz-test-user' }, via: 'editor' as const }
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const op = `${P}op`, boat = `${P}boat`, plane = `${P}plane`, loose = `${P}loose`, ola = `${P}ola`
const skipper = `${P}skipper`, pilot = `${P}pilot`, passenger = `${P}passenger`

async function cleanup() {
  await runCypher(env, `
    MATCH (a:CrewAssignment)-[:ON_EVENT]->(e) WHERE e.slug STARTS WITH $p DETACH DELETE a`, { p: P })
  await runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH $p OR n.key STARTS WITH $p DETACH DELETE n`, { p: P })
}

describe.skipIf(!ENABLED)('crew role against transport kind, against the local Neo4j', () => {
  beforeAll(() => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
  })
  beforeEach(async () => {
    await cleanup()
    await runCypher(env, `
      CREATE (e:Operation {slug: $op}),
             (b:Transport {slug: $boat,  kind: 'vessel'}),
             (f:Transport {slug: $plane, kind: 'aircraft'}),
             (:Transport {slug: $loose}),
             (e)-[:USED]->(b), (e)-[:USED]->(f),
             (:Person {slug: $ola}),
             (:Role {key: $skipper,   name: 'skipper',   scopes: ['crew'], kinds: ['vessel']}),
             (:Role {key: $pilot,     name: 'pilot',     scopes: ['crew'], kinds: ['aircraft']}),
             (:Role {key: $passenger, name: 'passenger', scopes: ['crew']})
    `, { op, boat, plane, loose, ola, skipper, pilot, passenger })
  })
  afterAll(cleanup)

  it('tells which role does not fit', async () => {
    expect(await findMisfitRole(env, boat, [skipper, passenger])).toBeNull()
    expect(await findMisfitRole(env, boat, [pilot])).toBe('Rollen «pilot» passer ikke for fartøy')
    expect(await findMisfitRole(env, plane, [skipper])).toBe('Rollen «skipper» passer ikke for fly')
    expect(await findMisfitRole(env, plane, [null, undefined, '', passenger])).toBeNull()
  })

  it('does not restrict a transport without a kind', async () => {
    expect(await findMisfitRole(env, loose, [pilot, skipper])).toBeNull()
    expect(await findMisfitRole(env, `${P}missing`, [pilot])).toBeNull()
  })

  it('rejects a misfit role on the regular crew, and saves nothing', async () => {
    const bad = await replaceCrew(env, plane, [{ personSlug: ola, role: skipper }], BY)
    expect(bad).toEqual({ error: 'Rollen «skipper» passer ikke for fly', status: 400 })
    const none = await runCypher<{ n: number }>(env, `MATCH (:Person)-[r:CREW_OF]->(:Transport {slug: $plane}) RETURN count(r) AS n`, { plane })
    expect(none[0].n).toBe(0)

    expect('ids' in await replaceCrew(env, plane, [{ personSlug: ola, role: pilot }], BY)).toBe(true)
  })

  it('rejects a misfit role on an event crew', async () => {
    const bad = await replaceEventCrew(env, op, boat, [{ personSlug: ola, role: pilot }], BY)
    expect(bad).toEqual({ error: 'Rollen «pilot» passer ikke for fartøy', status: 400 })
    expect('ids' in await replaceEventCrew(env, op, boat, [{ personSlug: ola, role: skipper }], BY)).toBe(true)
  })
})
