/**
 * The person editor's writes go through the entity facade (#198), against the local Neo4j: the endpoints' real Cypher, only the
 * admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other neo4j tests it refuses anything but localhost and
 * touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const person     = await import('./[slug].ts')
const sections   = await import('./[slug]/sections.ts')
const rank       = await import('./[slug]/rank.ts')
const ranks      = await import('./[slug]/ranks.ts')
const membership = await import('./[slug]/membership-note/[unitSlug].ts')
const operation  = await import('./[slug]/operation-note/[operationSlug].ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(c: string, p: Record<string, unknown> = {}) => runCypher<T>(env, c, p)

type Handler = (c: never) => Promise<Response>
const call = async (handler: unknown, method: string, params: Record<string, string>, body: unknown) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: JSON.stringify(body) }),
    env: { SESSION_SECRET: 's', ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}
const changes = (slug: string) => q<{ c: Record<string, unknown> }>(
  `MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id: `Person:${slug}` }).then(r => r.map(x => x.c))

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('the person editor writes through the entity facade, against the local Neo4j', () => {
  const slug = `${P}berit`
  const unit = `${P}unit`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Unit {slug: $u, state: 'published'}), (:Operation {slug: $o, state: 'published'}), (:Rank {slug: $r})`, { u: unit, o: `${P}op`, r: `${P}rank` })
  })
  afterAll(cleanup)

  it('create logs one Change; a second create with the slug is a 409 and logs nothing more', async () => {
    expect((await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Berit', home: 'Oslo' })).status).toBe(200)
    expect((await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Other' })).status).toBe(409)
    const log = await changes(slug)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'created', via: 'editor', actor: 'zz-test-user', actorName: 'Test Editor' })
  })

  it('a basic-fields save returns the person, logs what changed, and logs nothing when nothing changed', async () => {
    const res = await call(person.onRequestPatch, 'PATCH', { slug }, { canonicalName: 'Berit', home: 'Bergen' })
    expect(res.body).toMatchObject({ ok: true, slug, canonicalName: 'Berit', home: 'Bergen' })
    expect((await changes(slug)).pop()).toMatchObject({ action: 'edited', summary: ['home'] })
    await call(person.onRequestPatch, 'PATCH', { slug }, { canonicalName: 'Berit', home: 'Bergen' })
    expect(await changes(slug)).toHaveLength(2)
    expect((await call(person.onRequestPatch, 'PATCH', { slug: `${P}nobody` }, { home: 'x' })).status).toBe(404)
  })

  it('sections: replaced in one transaction, one edit logged, a missing person is a 404 that writes nothing', async () => {
    const body = (n: number) => ({ sections: Array.from({ length: n }, (_, i) => ({ order: i + 1, content: '[]' })) })
    expect((await call(sections.onRequestPatch, 'PATCH', { slug }, body(2))).body).toMatchObject({ ok: true, count: 2 })
    expect((await call(sections.onRequestPatch, 'PATCH', { slug }, body(1))).body).toMatchObject({ ok: true, count: 1 })
    const [d] = await q<{ n: number }>(`MATCH (:Person {slug: $s})-[:HAS_CONTENT]->(d:Description) RETURN count(d) AS n`, { s: slug })
    expect(Number(d.n)).toBe(1)
    expect((await changes(slug)).slice(-2).map(c => c.summary)).toEqual([['sections'], ['sections']])
    const gone = `${P}nobody`
    expect((await call(sections.onRequestPatch, 'PATCH', { slug: gone }, body(1))).status).toBe(404)
    const [stray] = await q<{ n: number }>(`MATCH (d:Description {id: $id}) RETURN count(d) AS n`, { id: `desc:person:${gone}:1` })
    expect(Number(stray.n)).toBe(0)
  })

  it('the notes: written, replaced and cleared, each logged as an edit of the person', async () => {
    const put = (n: number) => call(membership.onRequestPatch, 'PATCH', { slug, unitSlug: unit }, { sections: Array.from({ length: n }, (_, i) => ({ order: i + 1, content: '[]' })) })
    expect((await put(2)).body).toMatchObject({ ok: true, count: 2 })
    expect((await put(1)).body).toMatchObject({ ok: true, count: 1 })
    const note = () => q<{ n: number }>(`MATCH (:Person {slug: $s})-[:HAS_MEMBERSHIP_NOTE]->(d)-[:ABOUT_UNIT]->(:Unit {slug: $u}) RETURN count(d) AS n`, { s: slug, u: unit })
    expect(Number((await note())[0].n)).toBe(1)
    expect((await put(0)).body).toMatchObject({ ok: true, count: 0 })
    expect(Number((await note())[0].n)).toBe(0)
    expect((await changes(slug)).pop()).toMatchObject({ action: 'edited', summary: ['note:HAS_MEMBERSHIP_NOTE'] })
    expect((await call(operation.onRequestPatch, 'PATCH', { slug: `${P}nobody`, operationSlug: `${P}op` }, { sections: [] })).status).toBe(404)

    // A target that is not there: 404, the old note stays and nothing is logged.
    expect((await put(1)).status).toBe(200)
    const logged = (await changes(slug)).length
    const toGone = await call(membership.onRequestPatch, 'PATCH', { slug, unitSlug: `${P}no-unit` }, { sections: [{ order: 1, content: '[]' }] })
    expect(toGone.status).toBe(404)
    expect(await changes(slug)).toHaveLength(logged)
    expect(Number((await note())[0].n)).toBe(1)
  })

  it('the known rank and the rank history: a missing rank is a 404, a good one is one logged edit', async () => {
    const before = (await changes(slug)).length
    expect((await call(rank.onRequestPatch, 'PATCH', { slug }, { rankSlug: `${P}norank` })).status).toBe(404)
    expect(await changes(slug)).toHaveLength(before)
    expect((await call(rank.onRequestPatch, 'PATCH', { slug }, { rankSlug: `${P}rank` })).body).toEqual({ ok: true })
    expect(await changes(slug)).toHaveLength(before + 1)
    const [t] = await q<{ type: string }>(`MATCH (p:Person {slug: $s})-[:RANK]->(:Rank) RETURN p.type AS type`, { s: slug })
    expect(t.type).toBe('soldier')

    const res = await call(ranks.onRequestPatch, 'PATCH', { slug }, { ranks: [{ rankSlug: `${P}rank`, from: '1944' }] })
    expect(res.status).toBe(200)
    expect((await changes(slug)).pop()).toMatchObject({ summary: ['ranks'] })
    expect((await call(ranks.onRequestPatch, 'PATCH', { slug: `${P}nobody` }, { ranks: [] })).status).toBe(404)
  })
})
