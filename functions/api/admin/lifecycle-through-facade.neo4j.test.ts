/**
 * State changes and photos write through the entity facade (#198), against the local Neo4j: the endpoints' real Cypher, only the
 * editor check is stood in for. (The trash, the copy and the rename have their tests next to their code: `_lib/trash.neo4j.test.ts`,
 * `duplicate.neo4j.test.ts`, `slug-rename.neo4j.test.ts`.) Opt in with `npm run test:neo4j`. Like the other neo4j tests it refuses
 * anything but localhost and touches only nodes whose slug or id starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'editor' })) }))
const state  = await import('./[kind]/[slug]/state.ts')
const images = await import('./[kind]/[slug]/images.ts')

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
const changes = (id: string) => q<{ c: Record<string, unknown> }>(`MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id }).then(r => r.map(x => x.c))

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' OR n.id STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('state changes and photos write through the entity facade, against the local Neo4j', () => {
  const slug = `${P}ola`, p1 = `${P}photo-1`, p2 = `${P}photo-2`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (p:Person {slug: $s, state: 'published'}),
                    (p)-[:HAS_IMAGE {order: 1, isHero: true}]->(:Source {id: $p1, url: 'u1'}),
                    (p)-[:HAS_IMAGE {order: 2, isHero: false}]->(:Source {id: $p2, url: 'u2'})`, { s: slug, p1, p2 })
  })
  afterAll(cleanup)

  it('unpublishing is an edit of the state in the log, and the same state again logs nothing', async () => {
    expect((await call(state.onRequestPut, 'PUT', { kind: 'person', slug }, { state: 'draft' })).body).toEqual({ ok: true, state: 'draft' })
    expect(await changes(`Person:${slug}`)).toMatchObject([{ action: 'edited', via: 'editor', actor: 'zz-test-user', summary: ['state'] }])
    expect((await call(state.onRequestPut, 'PUT', { kind: 'person', slug }, { state: 'draft' })).status).toBe(200)
    expect(await changes(`Person:${slug}`)).toHaveLength(1)
    await call(state.onRequestPut, 'PUT', { kind: 'person', slug }, { state: 'published' })
    expect(await changes(`Person:${slug}`)).toHaveLength(2)
    expect((await call(state.onRequestPut, 'PUT', { kind: 'person', slug: `${P}nobody` }, { state: 'draft' })).status).toBe(404)
  })

  it('photos: the hero and the order are edits of the entity, a removal too, and a photo that is not its own is a 404 that logs nothing', async () => {
    const before = (await changes(`Person:${slug}`)).length
    expect((await call(images.onRequestPatch, 'PATCH', { kind: 'person', slug }, { hero: p2 })).status).toBe(200)
    expect((await call(images.onRequestPatch, 'PATCH', { kind: 'person', slug }, { order: [p2, p1] })).status).toBe(200)
    const log = await changes(`Person:${slug}`)
    expect(log.slice(before).map(c => c.summary)).toEqual([['images:hero'], ['images:order']])

    expect((await call(images.onRequestDelete, 'DELETE', { kind: 'person', slug }, { id: p1 })).status).toBe(200)
    expect((await changes(`Person:${slug}`)).pop()).toMatchObject({ summary: ['images:remove'] })
    const n = (await changes(`Person:${slug}`)).length
    expect((await call(images.onRequestDelete, 'DELETE', { kind: 'person', slug }, { id: `${P}not-mine` })).status).toBe(404)
    expect((await call(images.onRequestPatch, 'PATCH', { kind: 'person', slug }, { hero: `${P}not-mine` })).status).toBe(400)
    expect(await changes(`Person:${slug}`)).toHaveLength(n)
    const [e] = await q<{ n: number }>(`MATCH (:Person {slug: $s})-[h:HAS_IMAGE]->(:Source) RETURN count(h) AS n`, { s: slug })
    expect(Number(e.n)).toBe(1)
  })
})
