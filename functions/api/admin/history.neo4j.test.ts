/**
 * A page's history (#520), against the local Neo4j: the endpoints' real Cypher, a store in memory for R2, only the admin
 * check stood in for. Opt in with `npm run test:neo4j`. Refuses anything but localhost and touches only nodes whose slug
 * starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const index    = await import('./organization/[slug]/index.ts')
const sections = await import('./organization/[slug]/sections.ts')
const working  = await import('./organization/[slug]/working.ts')
const publish  = await import('./organization/[slug]/publish.ts')
const history  = await import('./[kind]/[slug]/history/index.ts')
const version  = await import('./[kind]/[slug]/history/[at].ts')
const state    = await import('./[kind]/[slug]/state.ts')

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
const call = async (handler: unknown, method: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}, bucket: unknown = WORKING) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: body === undefined ? undefined : JSON.stringify(body), headers }),
    env: { SESSION_SECRET: 's', WORKING: bucket, PROPOSALS: bucket, ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}

async function cleanup() {
  await q(`MATCH (n)-[:HAS_CONTENT]->(d:Description) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])

describe.skipIf(!ENABLED)('the history of a page, against the local Neo4j', () => {
  const slug = `${P}org`

  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (o:Organization {slug: $slug, id: $slug, canonicalName: 'Først', state: 'published',
               sanityUpdatedAt: '2026-01-02T03:04:05Z', description_sanityUpdatedAt: '2025-06-01T00:00:00Z'})
             CREATE (o)-[:HAS_CONTENT]->(:Description {id: $desc, order: 1, content: $content})`,
      { slug, desc: `desc:Organization:${slug}:1`, content: BLOCKS('gammel') })
  })
  afterAll(cleanup)

  const seen = async (of = slug) => {
    const etag = (await call(working.onRequestGet, 'GET', { slug: of })).body.etag as string | null
    return { 'X-Working-Organization': of, ...(etag ? { 'X-Working-Etag': etag } : {}) } as Record<string, string>
  }
  const save = async (name: string) => call(index.onRequestPatch, 'PATCH', { slug }, { name }, await seen())
  const text = async (t: string) => call(sections.onRequestPatch, 'PATCH', { slug }, { sections: [{ order: 1, content: BLOCKS(t) }] }, await seen())
  const published = async (bucket: unknown = WORKING) => call(publish.onRequestPost, 'POST', { slug }, {}, await seen(), bucket)
  const list = async () => (await call(history.onRequestGet, 'GET', { kind: 'organization', slug })).body.revisions as { at: string; channel: string; state: string; summary: string }[]
  const inGraph = () => q<{ name: string; texts: string[] }>(`
    MATCH (o:Organization {slug: $slug}) RETURN o.canonicalName AS name, [(o)-[:HAS_CONTENT]->(d) | d.content] AS texts`, { slug }).then(r => r[0])

  it('the first publish keeps what was there before it, and then what it made', async () => {
    expect(await list()).toEqual([])
    await save('Andre')
    await text('ny')
    expect(await list()).toEqual([])
    expect((await published()).status).toBe(200)

    const [now, before] = await list()
    // Dated as the Sanity original, not as the publish that kept it.
    expect(before).toMatchObject({ channel: 'initial', state: 'published', at: '2026-01-02T03:04:05.000Z' })
    expect(now).toMatchObject({ channel: 'editor', state: 'published', summary: 'Navn: Først → Andre · Beskrivelse endret' })
  })

  it('a version is read beside the current one, with who has unpublished edits', async () => {
    await save('Utkast')
    const before = (await list()).at(-1)!
    const out = (await call(version.onRequestGet, 'GET', { kind: 'organization', slug, at: encodeURIComponent(before.at) })).body
    expect(out).toMatchObject({
      revision: { props: { canonicalName: 'Først' }, sections: [{ content: BLOCKS('gammel') }] },
      current:  { props: { canonicalName: 'Andre' }, sections: [{ content: BLOCKS('ny') }] },
      waiting:  ['Test Editor'],
    })
  })

  it('restore writes the old content as a new revision, drops the waiting edits and leaves history as it was', async () => {
    const was = await list()
    const first = was.at(-1)!
    expect((await call(version.onRequestPost, 'POST', { kind: 'organization', slug, at: encodeURIComponent(first.at) })).body).toMatchObject({ ok: true })
    expect(await inGraph()).toEqual({ name: 'Først', texts: [BLOCKS('gammel')] })
    expect((await call(working.onRequestGet, 'GET', { slug })).body.pending).toBe(false)
    const now = await list()
    expect(now.slice(1)).toEqual(was)
    expect(now[0]).toMatchObject({ channel: 'restore' })

    expect((await call(version.onRequestPost, 'POST', { kind: 'organization', slug, at: encodeURIComponent(first.at) })).status).toBe(409)
  })

  it('a restore that is refused keeps the waiting edits', async () => {
    await save('Beholdes')
    const [, earlier] = await list()
    const key = WORKING.keys(`revisions/organization/${slug}/`).find(k => k.includes(earlier.at))!
    const kept = WORKING.store.get(key)!.body
    // The version links to a page that is gone.
    const revision = JSON.parse(kept) as { sections: { content: string }[] }
    revision.sections[0].content = JSON.stringify([{ _type: 'block', _key: 'k', markDefs: [{ _type: 'link', _key: 'm', href: '/person/00000000-0000-4000-8000-000000000000' }], children: [{ _type: 'span', _key: 's', text: 'borte', marks: ['m'] }] }])
    WORKING.store.get(key)!.body = JSON.stringify(revision)
    const out = await call(version.onRequestPost, 'POST', { kind: 'organization', slug, at: encodeURIComponent(earlier.at) })
    WORKING.store.get(key)!.body = kept
    expect([out.status, out.body.error]).toEqual([409, expect.stringContaining('ikke finnes lenger')])
    expect((await call(working.onRequestGet, 'GET', { slug })).body.pending).toBe(true)
    // And saves are let in again.
    expect((await save('Beholdes fortsatt')).status).toBe(200)
    await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())
  })

  it('unpublishing is a version of its own, and cannot be restored to', async () => {
    const before = await list()
    expect((await call(state.onRequestPut, 'PUT', { kind: 'organization', slug }, { state: 'draft' })).status).toBe(200)
    const [draft] = await list()
    expect(await list()).toHaveLength(before.length + 1)
    expect(draft).toMatchObject({ state: 'draft', summary: 'Avpublisert' })
    expect((await call(version.onRequestPost, 'POST', { kind: 'organization', slug, at: encodeURIComponent(draft.at) })).status).toBe(409)
    await call(state.onRequestPut, 'PUT', { kind: 'organization', slug }, { state: 'published' })
  })

  it('a history that cannot be written leaves the publish as it was', async () => {
    const before = await list()
    await save('Uten historikk')
    const broken = { ...WORKING, put: (key: string, value: string, opts?: never) => key.startsWith('revisions/') ? Promise.reject(new Error('R2 down')) : WORKING.put(key, value, opts) }
    expect((await published(broken)).status).toBe(200)
    expect((await inGraph()).name).toBe('Uten historikk')
    expect(await list()).toEqual(before)
  })

  it('an edit made after the Sanity sync dates the first version, not the older Sanity stamp', async () => {
    const other = `${P}edited`
    await q(`CREATE (:Organization {slug: $other, id: $other, canonicalName: 'Rettet', state: 'published', sanityUpdatedAt: '2026-01-02T03:04:05Z'})
             CREATE (:Change {id: $other, at: '2026-03-04T05:06:07.000Z', entityId: 'Organization:' + $other})`, { other })
    await call(state.onRequestPut, 'PUT', { kind: 'organization', slug: other }, { state: 'draft' })
    const rows = (await call(history.onRequestGet, 'GET', { kind: 'organization', slug: other })).body.revisions as { at: string; channel: string }[]
    expect(rows.at(-1)).toMatchObject({ channel: 'initial', at: '2026-03-04T05:06:07.000Z' })
  })
})
