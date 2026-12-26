/**
 * The edge notes that write straight to the graph go through the entity facade (#198), against the
 * local Neo4j: the endpoints' real Cypher, only the admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other
 * neo4j tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const stayNote     = await import('./stay-note/[stayId].ts')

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
const count = (cypher: string, p: Record<string, unknown>) => q<{ n: number }>(cypher, p).then(r => Number(r[0].n))

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' OR d.stayId CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('lists, stays, names and notes write through the entity facade, against the local Neo4j', () => {
  const person = `${P}ola`, unit = `${P}unit`, op = `${P}op`, inc = `${P}inc`, place = `${P}place`, station = `${P}station`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Person {slug: $p, state: 'published'}), (:Unit {slug: $u, state: 'published'}), (:Operation {slug: $o, state: 'published'}),
                    (:Incident {slug: $i, state: 'published'}), (:Location {slug: $l, state: 'published'}), (:Station {slug: $s, state: 'published', canonicalName: 'Test'})`,
      { p: person, u: unit, o: op, i: inc, l: place, s: station })
  })
  afterAll(cleanup)

  // A page's own save goes to its working copy (#539, #585); without the page's header the note is written at once.
  it('a note on a stay is written to the graph and logged on the person', async () => {
    const id = `${P}stay`
    await q(`MATCH (p:Person {slug: $p}), (l:Location {slug: $l}) CREATE (p)-[:STATIONED_AT {id: $id}]->(l)`, { p: person, l: place, id })

    expect((await call(stayNote.onRequestPatch, { stayId: id }, { sections: [{ order: 1, content: '[]' }] })).body).toMatchObject({ ok: true, count: 1 })
    expect(await count(`MATCH (:Person {slug: $p})-[:HAS_STATIONED_NOTE]->(d:Description {stayId: $id}) RETURN count(d) AS n`, { p: person, id })).toBe(1)
    expect((await changes(`Person:${person}`)).pop()).toMatchObject({ summary: ['note:HAS_STATIONED_NOTE'] })
    // A stay that is not there: 404, nothing logged.
    const logged = (await changes(`Person:${person}`)).length
    expect((await call(stayNote.onRequestPatch, { stayId: `${P}no-stay` }, { sections: [{ order: 1, content: '[]' }] })).status).toBe(404)
    expect(await changes(`Person:${person}`)).toHaveLength(logged)
    // Cleared again, the note goes.
    expect((await call(stayNote.onRequestPatch, { stayId: id }, { sections: [] })).body).toMatchObject({ ok: true, count: 0 })
    expect(await count(`MATCH (d:Description {stayId: $id}) RETURN count(d) AS n`, { id })).toBe(0)
  })
})
