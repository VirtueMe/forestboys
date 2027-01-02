/**
 * The outline editors write the working copy and publishing writes the graph (#628), against the local Neo4j: the
 * endpoints' real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with `npm run test:neo4j`.
 * Refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const index     = await import('./outline/[slug]/index.ts')
const sections  = await import('./outline/[slug]/sections.ts')
const people    = await import('./outline/[slug]/people.ts')
const working   = await import('./outline/[slug]/working.ts')
const publish   = await import('./outline/[slug]/publish.ts')
const duplicate = await import('./[kind]/[slug]/duplicate.ts')
const { decorateNames }      = await import('~/_lib/working-names.ts')
const { registreQueries }    = await import('~/_queries/registre.ts')
const { readOutlineVersion } = await import('~/_lib/outline-version.ts')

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
const call = async (handler: unknown, method: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: body === undefined ? undefined : JSON.stringify(body), headers }),
    env: { SESSION_SECRET: 's', WORKING, PROPOSALS: WORKING, ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}

async function cleanup() {
  await q(`MATCH (n)-[:HAS_CONTENT]->(d:Description) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])
const SECTIONS = (text: string) => ({ sections: [{ order: 1, content: BLOCKS(text) }] })

describe.skipIf(!ENABLED)('the outline editors, against the local Neo4j', () => {
  const slug = `${P}outline`, a = `${P}a`, b = `${P}b`, c = `${P}c`

  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (o:Outline {slug: $slug, id: $slug, canonicalName: 'Medlemmer', state: 'published'})
      CREATE (o)-[:HAS_CONTENT]->(:Description {id: $desc, order: 1, content: $content})
      CREATE (x:Person {slug: $a, id: $a, canonicalName: 'Aa', state: 'published'}),
             (y:Person {slug: $b, id: $b, canonicalName: 'Bb', state: 'published'}),
             (:Person {slug: $c, id: $c, canonicalName: 'Cc', state: 'published'})
      CREATE (o)-[:MENTIONS]->(x), (o)-[:MENTIONS {state: 'imported', sourceRef: 'sanity'}]->(y)`,
    { slug, a, b, c, desc: `desc:Outline:${slug}:1`, content: BLOCKS('gammel') })
  })
  afterAll(cleanup)

  const view = async (of = slug) => (await call(working.onRequestGet, 'GET', { slug: of })).body
  const seen = async (of = slug) => {
    const etag = (await view(of)).etag as string | null
    return { 'X-Working-Outline': of, ...(etag ? { 'X-Working-Etag': etag } : {}) } as Record<string, string>
  }
  const published = async (of = slug) => call(publish.onRequestPost, 'POST', { slug: of }, {}, await seen(of))
  const save = async (list: string[]) => call(people.onRequestPatch, 'PATCH', { slug }, { people: list }, await seen())
  // As the admin search sends it: no page, so no header.
  const add = (list: string[]) => call(people.onRequestPost, 'POST', { slug }, { add: list })
  const mentions = async () => Object.fromEntries((await q<{ slug: string; r: Record<string, unknown> }>(
    `MATCH (:Outline {slug: $slug})-[r:MENTIONS]->(p:Person) RETURN p.slug AS slug, r`, { slug })).map(x => [x.slug.slice(P.length), x.r]))
  const text = () => q<{ content: string }>(`MATCH (:Outline {slug: $slug})-[:HAS_CONTENT]->(d) RETURN d.content AS content`, { slug })
    .then(r => r.map(x => x.content))

  it('a save leaves the graph and the version the analysis reads as they were', async () => {
    const before = await readOutlineVersion(env, slug)
    expect((await call(sections.onRequestPatch, 'PATCH', { slug }, SECTIONS('ny'), await seen())).status).toBe(200)
    expect((await save([a, c])).body).toMatchObject({ ok: true, count: 2 })
    expect(Object.keys(await mentions()).sort()).toEqual(['a', 'b'])
    expect(await text()).toEqual([BLOCKS('gammel')])
    expect((await readOutlineVersion(env, slug))?.contentSha).toBe(before?.contentSha)
    expect(((await view()).links as { action: string; targetSlug: string }[]).map(l => `${l.action} ${l.targetSlug}`).sort())
      // The list had no numbers, so adding to it numbers the people who stay (#635).
      .toEqual([`add ${c}`, `change ${a}`, `remove ${b}`])
  })

  it('publish gives the graph the text and the people, and a new version', async () => {
    const before = await readOutlineVersion(env, slug)
    expect((await published()).body).toMatchObject({ ok: true })
    expect(await text()).toEqual([BLOCKS('ny')])
    const after = await mentions()
    expect(Object.keys(after).sort()).toEqual(['a', 'c'])
    expect(after.c).toMatchObject({ state: 'verified', sourceRef: 'admin-edit' })
    expect((await readOutlineVersion(env, slug))?.contentSha).not.toBe(before?.contentSha)
  })

  it('the search only adds, beside what waits, and nothing is published by it', async () => {
    expect((await save([c])).status).toBe(200)
    expect((await add([a, b, c])).body).toMatchObject({ ok: true, added: 2 })
    expect((await add([b])).body).toEqual({ ok: true, added: 0 })
    expect(Object.keys(await mentions()).sort()).toEqual(['a', 'c'])
    expect((await published()).status).toBe(200)
    expect(Object.keys(await mentions()).sort()).toEqual(['a', 'b', 'c'])
  })

  it('keeps the order of the list through save and publish, and the search adds last (#635)', async () => {
    const places = async () => Object.entries(await mentions()).sort((x, y) => Number(x[1].order) - Number(y[1].order)).map(x => x[0])
    const waiting = async () => (await view()).order as { people?: string[] }
    expect((await save([c, b, a])).status).toBe(200)
    expect((await waiting()).people).toEqual([c, b, a])
    expect((await published()).status).toBe(200)
    expect(await places()).toEqual(['c', 'b', 'a'])
    expect((await save([b, c])).status).toBe(200)
    expect((await add([a])).body).toMatchObject({ added: 1 })
    expect((await waiting()).people).toEqual([b, c, a])
    expect((await published()).status).toBe(200)
    expect(await places()).toEqual(['b', 'c', 'a'])
  })

  it('an unknown person and a missing outline save nothing', async () => {
    expect((await save([a, `${P}ghost`])).status).toBe(400)
    expect((await add([`${P}ghost`])).status).toBe(400)
    expect((await call(people.onRequestPost, 'POST', { slug: `${P}nothing` }, { add: [a] })).status).toBe(404)
    expect((await view()).pending).toBe(false)
  })

  it('publish refuses when the text has changed under the copy', async () => {
    expect((await call(sections.onRequestPatch, 'PATCH', { slug }, SECTIONS('mitt'), await seen())).status).toBe(200)
    await q(`MATCH (:Outline {slug: $slug})-[:HAS_CONTENT]->(d) SET d.content = $content`, { slug, content: BLOCKS('annet') })
    const refused = await published()
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
  })

  it('a new page is a stub until published, and so is its duplicate', async () => {
    const made = `${slug}-ny`
    expect((await call(index.onRequestPost, 'POST', { slug: 'new' }, { slug: made, canonicalName: 'Ny side' })).status).toBe(200)
    const rows: Record<string, unknown>[] = [{ slug: made, name: null }]
    for (const names of [registreQueries['registre.outlines'].workingNames!].flat()) await decorateNames(env, WORKING as never, rows, names)
    expect(rows[0].name).toBe('Ny side')
    expect(await view(made)).toMatchObject({ pending: true, stub: true, props: { canonicalName: { to: 'Ny side' } } })
    expect((await published(made)).status).toBe(200)

    const copy = await call(duplicate.onRequestPost, 'POST', { kind: 'outline', slug: made }, { slug: `${made}-kopi` })
    expect(copy.body).toMatchObject({ ok: true })
    expect(await view(`${made}-kopi`)).toMatchObject({ stub: true, props: { canonicalName: { to: 'Ny side (kopi)' } } })
  })
})
