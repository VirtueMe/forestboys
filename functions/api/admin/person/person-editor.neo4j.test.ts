/**
 * The person editor's writes go through the entity facade (#198), against the local Neo4j: the endpoints' real Cypher, only the
 * admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other neo4j tests it refuses anything but localhost and
 * touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const person     = await import('./[slug].ts')
const working    = await import('./[slug]/working.ts')
const publish    = await import('./[slug]/publish.ts')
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

const WORKING = memoryR2()
type Handler = (c: never) => Promise<Response>
const call = async (handler: unknown, method: string, params: Record<string, string>, body: unknown, etag?: string | null) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: method === 'GET' ? undefined : JSON.stringify(body), headers: etag ? { 'X-Working-Etag': etag } : {} }),
    env: { SESSION_SECRET: 's', WORKING, ...env }, params, waitUntil: () => {},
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

  const view = async (of = slug) => (await call(working.onRequestGet, 'GET', { slug: of }, null)).body
  const etag = async () => (await view()).etag as string | null
  const save = async (props: Record<string, unknown>) => call(person.onRequestPatch, 'PATCH', { slug }, props, await etag())
  const saveText = async (texts: string[]) => call(sections.onRequestPatch, 'PATCH', { slug },
    { sections: texts.map((content, i) => ({ order: i + 1, content })) }, await etag())
  const inGraph = () => q<{ home: string | null; ref: string | null; state: string; texts: string[] }>(`
    MATCH (p:Person {slug: $s}) OPTIONAL MATCH (p)-[:HAS_CONTENT]->(d:Description)
    RETURN p.home AS home, p.home_sourceRef AS ref, p.state AS state, collect(d.content) AS texts`, { s: slug }).then(r => r[0])
  const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])

  it('a save goes to the working copy and leaves the graph as it was', async () => {
    const before = await inGraph()
    const logged = (await changes(slug)).length
    expect((await save({ home: 'Bergen' })).body).toMatchObject({ ok: true, slug, canonicalName: 'Berit', home: 'Bergen' })
    expect((await saveText([BLOCKS('utkast')])).body).toMatchObject({ ok: true, count: 1 })
    expect(await inGraph()).toEqual(before)
    expect(await changes(slug)).toHaveLength(logged)

    const seen = await view()
    expect(seen).toMatchObject({ pending: true, props: { home: { from: 'Oslo', to: 'Bergen' } } })
    expect((seen.sections as { content: string }[])[0].content).toContain('utkast')
    expect(Object.keys(seen.stamps as object).sort()).toEqual(['prop:home', 'section:1'])
    expect((await call(person.onRequestPatch, 'PATCH', { slug: `${P}nobody` }, { home: 'x' })).status).toBe(404)
  })

  it('a save made from an older copy is refused and changes nothing', async () => {
    const res = await call(person.onRequestPatch, 'PATCH', { slug }, { home: 'Stale' }, '0')
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ code: 'conflict' })
    expect((await view()).props).toMatchObject({ home: { to: 'Bergen' } })
  })

  it('publish gives the graph the copy, marks the claim, and publishes a draft', async () => {
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, '0')).status).toBe(409)
    const res = await call(publish.onRequestPost, 'POST', { slug }, {}, await etag())
    expect(res.body).toMatchObject({ ok: true, slug })
    const after = await inGraph()
    expect(after).toMatchObject({ home: 'Bergen', ref: 'admin-edit', state: 'published' })
    expect(after.texts).toEqual([BLOCKS('utkast')])
    expect(await view()).toMatchObject({ pending: false, sections: null })
  })

  it('a value set back to the published one leaves nothing to publish', async () => {
    await save({ home: 'Voss' })
    await save({ home: 'Bergen' })
    expect(await view()).toMatchObject({ pending: false, props: {} })
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await etag())).status).toBe(409)
  })

  it('a graph changed underneath is reported and not overwritten; discard leaves it so', async () => {
    await save({ home: 'Voss' })
    await q(`MATCH (p:Person {slug: $s}) SET p.home = 'Sync'`, { s: slug })
    const res = await call(publish.onRequestPost, 'POST', { slug }, {}, await etag())
    expect(res.status).toBe(409)
    expect(res.body).toMatchObject({ code: 'drift', drifted: [{ prop: 'home', expected: 'Bergen', actual: 'Sync' }] })
    expect((await inGraph()).home).toBe('Sync')

    expect((await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())).body).toMatchObject({ ok: true })
    expect(await view()).toMatchObject({ pending: false })
    expect((await inGraph()).home).toBe('Sync')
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
