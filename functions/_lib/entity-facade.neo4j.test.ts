/**
 * The entity facade (#198) against the local Neo4j: the real Cypher, no mocks. Opt in with `npm run test:neo4j`. Like the other
 * neo4j tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { changeStatement, createEntity, deleteEntity, updateEntity } from './entity-facade.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const actor = { id: `${P}user`, name: 'Test Editor' }
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)
const changes = (slug: string) => q<Record<string, unknown>>(
  `MATCH (c:Change) WHERE c.entityId ENDS WITH $slug RETURN properties(c) AS c ORDER BY c.at`, { slug }).then(r => r.map(x => x.c as Record<string, unknown>))

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('entity facade, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  afterAll(cleanup)

  it('creates the node and exactly one Change, with names and no values', async () => {
    const slug = `${P}a`
    expect(await createEntity(env, { label: 'Person', slug, props: { state: 'draft', canonicalName: 'Berit', home: null }, actor, via: 'editor' })).toBe(true)
    const [n] = await q<{ p: Record<string, unknown> }>(`MATCH (p:Person {slug: $slug}) RETURN properties(p) AS p`, { slug })
    expect(n.p).toEqual({ slug, state: 'draft', canonicalName: 'Berit', id: expect.stringMatching(/^[0-9a-f-]{36}$/) })
    const log = await changes(slug)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ entityId: `Person:${slug}`, kind: 'Person', action: 'created', actor: actor.id, actorName: 'Test Editor', via: 'editor' })
    expect(log[0].summary).toEqual(['state', 'canonicalName', 'home'])
    expect(JSON.stringify(log[0])).not.toContain('Berit')
  })

  it('refuses a second node with the slug, and logs nothing for it', async () => {
    const slug = `${P}a`
    expect(await createEntity(env, { label: 'Person', slug, props: { canonicalName: 'Other' }, actor, via: 'editor' })).toBe(false)
    expect(await changes(slug)).toHaveLength(1)
    const [n] = await q<{ name: string }>(`MATCH (p:Person {slug: $slug}) RETURN p.canonicalName AS name`, { slug })
    expect(n.name).toBe('Berit')
  })

  it('updates properties, marks a changed claim only, and logs one edit', async () => {
    const slug = `${P}a`
    expect(await updateEntity(env, {
      labels: ['Person'], slug, props: { canonicalName: 'Berit', home: 'Oslo' }, claims: ['canonicalName', 'home'], actor, via: 'editor',
    })).toBe('edited')
    const [n] = await q<{ p: Record<string, unknown> }>(`MATCH (p:Person {slug: $slug}) RETURN properties(p) AS p`, { slug })
    expect(n.p).toMatchObject({ home: 'Oslo', home_sourceRef: 'admin-edit', home_state: 'verified' })
    expect(n.p).not.toHaveProperty('canonicalName_sourceRef')   // the value did not change
    const log = await changes(slug)
    expect(log).toHaveLength(2)
    expect(log[1]).toMatchObject({ action: 'edited', via: 'editor' })
    expect(log[1].summary).toEqual(['home'])   // canonicalName was sent but did not change
  })

  it('a save that changes nothing logs nothing', async () => {
    const slug = `${P}a`
    const before = (await changes(slug)).length
    expect(await updateEntity(env, { labels: ['Person'], slug, props: { canonicalName: 'Berit', home: 'Oslo', secretName: null }, claims: ['home'], actor, via: 'editor' })).toBe('unchanged')
    expect(await changes(slug)).toHaveLength(before)
  })

  it('clearing a value is a change, and so is setting one that was empty', async () => {
    const slug = `${P}c`
    await createEntity(env, { label: 'Person', slug, props: { canonicalName: 'C', home: 'Oslo' }, actor, via: 'editor' })
    expect(await updateEntity(env, { labels: ['Person'], slug, props: { home: null, secretName: 'X' }, actor, via: 'editor' })).toBe('edited')
    expect([...((await changes(slug)).pop()?.summary as string[])].sort()).toEqual(['home', 'secretName'])
  })

  it('runs the extra statements in the same transaction and names them in the summary', async () => {
    const slug = `${P}a`
    const ok = await updateEntity(env, {
      labels: ['Person'], slug, actor, via: 'bundle', summary: ['sections'],
      extra: [{ statement: `MATCH (p:Person {slug: $slug}) CREATE (p)-[:HAS_CONTENT {order: 1}]->(:Description {id: $id, order: 1, content: '[]'})`, parameters: { slug, id: `desc:person:${slug}:1` } }],
    })
    expect(ok).toBe('edited')
    const [d] = await q<{ n: number }>(`MATCH (:Person {slug: $slug})-[:HAS_CONTENT]->(d) RETURN count(d) AS n`, { slug })
    expect(Number(d.n)).toBe(1)
    const log = await changes(slug)
    expect(log[2]).toMatchObject({ action: 'edited', via: 'bundle', summary: ['sections'] })
  })

  it('an entity that is not there is not found, and nothing is logged', async () => {
    const slug = `${P}missing`
    expect(await updateEntity(env, { labels: ['Person'], slug, props: { home: 'x' }, actor, via: 'editor' })).toBe('missing')
    expect(await deleteEntity(env, { label: 'Person', slug, actor, via: 'editor' })).toBe(false)
    expect(await changes(slug)).toHaveLength(0)
  })

  it('a missing entity or a taken slug stops the extra statements too', async () => {
    const extra = (slug: string) => ({ statement: `CREATE (:Description {id: $id, order: 1, content: '[]'})`, parameters: { id: `desc:person:${slug}:stray` } })
    const stray = (slug: string) => q<{ n: number }>(`MATCH (d:Description {id: $id}) RETURN count(d) AS n`, { id: `desc:person:${slug}:stray` })
    const gone = `${P}gone`
    expect(await updateEntity(env, { labels: ['Person'], slug: gone, actor, via: 'editor', summary: ['sections'], extra: [extra(gone)] })).toBe('missing')
    expect(await stray(gone)).toEqual([{ n: 0 }])
    const taken = `${P}c`
    expect(await createEntity(env, { label: 'Person', slug: taken, props: {}, actor, via: 'editor', extra: [extra(taken)] })).toBe(false)
    expect(await stray(taken)).toEqual([{ n: 0 }])
  })

  it('a guard among the extra statements that finds nothing rolls the whole write back, the log too', async () => {
    const slug = `${P}c`
    const before = (await changes(slug)).length
    const res = await updateEntity(env, {
      labels: ['Person'], slug, props: { home: 'Stavanger' }, actor, via: 'editor', summary: ['edge:MEMBER_OF'],
      extra: [{ statement: `MATCH (p:Person {slug: $slug}) MATCH (u:Unit {slug: $none}) CREATE (p)-[:MEMBER_OF]->(u) RETURN count(u) AS n`, guard: true, parameters: { slug, none: `${P}no-unit` } }],
    })
    expect(res).toBe('missing')
    expect(await changes(slug)).toHaveLength(before)
    const [n] = await q<{ home: string | null }>(`MATCH (p:Person {slug: $slug}) RETURN p.home AS home`, { slug })
    expect(n.home).toBeNull()
  })

  it('refuses extra statements that are not named', async () => {
    await expect(updateEntity(env, { labels: ['Person'], slug: `${P}a`, actor, via: 'editor', extra: [{ statement: 'RETURN 1' }] })).rejects.toThrow('must name')
  })

  it('a failed write leaves no Change and none of the write', async () => {
    const slug = `${P}a`
    const before = (await changes(slug)).length
    await expect(updateEntity(env, {
      labels: ['Person'], slug, props: { home: 'Bergen' }, actor, via: 'editor',
      extra: [{ statement: `THIS IS NOT CYPHER` }],
    })).rejects.toThrow()
    expect(await changes(slug)).toHaveLength(before)
    const [n] = await q<{ home: string }>(`MATCH (p:Person {slug: $slug}) RETURN p.home AS home`, { slug })
    expect(n.home).toBe('Oslo')
  })

  it('finds an event under either of its labels', async () => {
    const slug = `${P}op`
    await q(`CREATE (:Operation {slug: $slug, state: 'draft'})`, { slug })
    expect(await updateEntity(env, { labels: ['Operation', 'Incident'], slug, props: { date: '1944-01-01' }, actor, via: 'editor' })).toBe('edited')
    expect((await changes(slug))[0]).toMatchObject({ entityId: `Operation:${slug}`, kind: 'Operation' })
  })

  it('deletes the node with what it owns, and logs the delete', async () => {
    const slug = `${P}a`
    expect(await deleteEntity(env, { label: 'Person', slug, actor, via: 'editor' })).toBe(true)
    const [g] = await q<{ n: number; d: number }>(
      `OPTIONAL MATCH (p:Person {slug: $slug}) OPTIONAL MATCH (d:Description {id: $id}) RETURN count(DISTINCT p) AS n, count(DISTINCT d) AS d`, { slug, id: `desc:person:${slug}:1` })
    expect(Number(g.n)).toBe(0)
    expect(Number(g.d)).toBe(0)
    const log = await changes(slug)
    expect(log[log.length - 1]).toMatchObject({ action: 'deleted', kind: 'Person', entityId: `Person:${slug}` })
  })

  it('changeStatement fits a transaction built by hand', async () => {
    const slug = `${P}b`
    await q(`CREATE (:Unit {slug: $slug, state: 'draft'})`, { slug })
    const s = changeStatement(['Unit'], slug, { action: 'edited', actor, via: 'bundle', summary: ['edge:MEMBER_OF'] })
    const [r] = await q<{ n: number }>(s.statement, s.parameters)
    expect(Number(r.n)).toBe(1)
    expect((await changes(slug))[0]).toMatchObject({ kind: 'Unit', summary: ['edge:MEMBER_OF'] })
  })
})
