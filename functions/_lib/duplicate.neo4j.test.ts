/**
 * Duplicating an entity (#375) against the local Neo4j: the real Cypher, no mocks. Opt in with `npm run test:neo4j`. Like the
 * other neo4j tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { duplicateEntity } from './duplicate.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const BY = { actor: { id: 'zz-test-user', name: 'Test Editor' }, via: 'editor' as const }
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('duplicate, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (p:Person {slug: $p, state: 'published', canonicalName: $pn, birthYear: 1910, birthYear_sourceRef: 'sanity', birthYear_state: 'verified',
                        id: $p + '-id', sanityId: 'zz-sanity', name_sha: 'x', type: 'civilian'})
      CREATE (p)-[:HAS_CONTENT {order: 1}]->(:Description {id: $d1, order: 1, content: '[{"_type":"block"}]'})
      CREATE (p)-[:HAS_CONTENT {order: 2}]->(:Description {id: $d2, order: 2, content: '[]'})
      CREATE (p)-[:MEMBER_OF]->(:Unit {slug: $u, state: 'published', canonicalName: 'Test Unit'})
      CREATE (:Operation {slug: $o, state: 'published', codeName: $on, date: '1944-01-01', sanityId: 'zz-o'})`,
    { pn: `${P}berit`, on: `${P}op`, p: `${P}berit`, d1: `desc:person:${P}berit:1`, d2: `desc:person:${P}berit:2`, u: `${P}unit`, o: `${P}op` })
  })
  afterAll(cleanup)

  it('makes a draft with the scalars and the sections, and nothing else', async () => {
    const res = await duplicateEntity(env, 'person', `${P}berit`, BY)
    expect(res).toEqual({ ok: true, slug: `${P}berit-kopi`, sections: 2 })
    // Its first entry in the log names the original (#198).
    const [first] = await q<{ c: Record<string, unknown> }>(`MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c`, { id: `Person:${P}berit-kopi` })
    expect(first.c).toMatchObject({ action: 'created', via: 'editor', actor: 'zz-test-user' })
    expect(first.c.summary).toContain(`copy-of:Person:${P}berit`)
    const [copy] = await q<{ props: Record<string, unknown> }>(`MATCH (n:Person {slug: $s}) RETURN properties(n) AS props`, { s: (res as { slug: string }).slug })
    expect(copy.props).toEqual({
      slug: (res as { slug: string }).slug, state: 'draft', canonicalName: `${P}berit (kopi)`, birthYear: 1910, type: 'civilian',
      id: expect.stringMatching(/^[0-9a-f-]{36}$/),   // its own, not the original's (#545)
    })
    const descs = await q<{ id: string; order: number }>(
      `MATCH (:Person {slug: $s})-[:HAS_CONTENT]->(d:Description) RETURN d.id AS id, d.order AS order ORDER BY d.order`, { s: (res as { slug: string }).slug })
    expect(descs).toEqual([
      { id: `desc:person:${(res as { slug: string }).slug}:1`, order: 1 },
      { id: `desc:person:${(res as { slug: string }).slug}:2`, order: 2 },
    ])
    const rels = await q<{ c: number }>(`MATCH (:Person {slug: $s})-[r]->(x) WHERE type(r) <> 'HAS_CONTENT' RETURN count(r) AS c`, { s: (res as { slug: string }).slug })
    expect(Number(rels[0].c)).toBe(0)
  })

  it('leaves the original as it was', async () => {
    const [orig] = await q<{ state: string; d: number; r: number }>(
      `MATCH (n:Person {slug: $s}) RETURN n.state AS state, size([(n)-[:HAS_CONTENT]->(d) | d]) AS d, size([(n)-[:MEMBER_OF]->(u) | u]) AS r`, { s: `${P}berit` })
    expect(orig).toMatchObject({ state: 'published', d: 2, r: 1 })
  })

  it('a second copy gets the next free slug', async () => {
    const res = await duplicateEntity(env, 'person', `${P}berit`, BY)
    expect(res).toMatchObject({ ok: true, slug: `${P}berit-kopi-2` })
  })

  it('an event keeps its label and its code name carries the suffix', async () => {
    const res = await duplicateEntity(env, 'event', `${P}op`, BY)
    expect(res.ok).toBe(true)
    const [copy] = await q<{ labels: string[]; codeName: string; state: string; date: string }>(
      `MATCH (n {slug: $s}) RETURN labels(n) AS labels, n.codeName AS codeName, n.state AS state, n.date AS date`, { s: (res as { slug: string }).slug })
    expect(copy).toEqual({ labels: ['Operation'], codeName: `${P}op (kopi)`, state: 'draft', date: '1944-01-01' })
  })

  it('refuses a taken slug, an unknown entity and an unknown kind', async () => {
    expect(await duplicateEntity(env, 'person', `${P}berit`, BY, `${P}berit`)).toMatchObject({ ok: false, status: 409 })
    expect(await duplicateEntity(env, 'person', `${P}nobody`, BY)).toMatchObject({ ok: false, status: 404 })
    expect(await duplicateEntity(env, 'person', `${P}unit`, BY)).toMatchObject({ ok: false, status: 404 })
    expect(await duplicateEntity(env, 'source', `${P}berit`, BY)).toMatchObject({ ok: false, status: 400 })
  })
})
