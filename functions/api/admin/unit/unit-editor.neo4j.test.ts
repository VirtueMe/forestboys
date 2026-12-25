/**
 * The unit editors write the working copy and publishing writes the graph (#583), against the local Neo4j: the endpoints'
 * real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with `npm run test:neo4j`. Refuses
 * anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const unit       = await import('./[slug]/index.ts')
const working    = await import('./[slug]/working.ts')
const publish    = await import('./[slug]/publish.ts')
const sections   = await import('./[slug]/sections.ts')
const members    = await import('./[slug]/members.ts')
const attendees  = await import('./[slug]/attendees.ts')
const rename     = await import('../[kind]/[slug]/rename.ts')
const membership = await import('../person/[slug]/membership-note/[unitSlug].ts')
const { decorateNames } = await import('~/_lib/working-names.ts')
const { hasWaitingCopy } = await import('~/_lib/entity-working.ts')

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
const call = async (handler: unknown, method: string, params: Record<string, string>, body?: unknown, headers: Record<string, string> = {}, url = 'https://x.example/') => {
  const res = await (handler as Handler)({
    request: new Request(url, { method, body: body === undefined ? undefined : JSON.stringify(body), headers }),
    env: { SESSION_SECRET: 's', WORKING, PROPOSALS: WORKING, ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('the unit editors, against the local Neo4j', () => {
  const slug = `${P}unit`, ada = `${P}ada`, bo = `${P}bo`, cid = `${P}cid`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (u:Unit {slug: $slug, id: $slug, canonicalName: 'Enhet', country: 'Norge', state: 'published'})
      CREATE (:Person {slug: $ada, id: $ada, canonicalName: 'Ada', state: 'published'})-[:MEMBER_OF {order: 1, role: 'member'}]->(u)
      CREATE (:Person {slug: $bo, id: $bo, canonicalName: 'Bo', state: 'published'})-[:MEMBER_OF {order: 2}]->(u)
      CREATE (:Person {slug: $cid, id: $cid, canonicalName: 'Cid', state: 'published'})`, { slug, ada, bo, cid })
  })
  afterAll(cleanup)

  const view = async () => (await call(working.onRequestGet, 'GET', { slug })).body
  const seen = async () => {
    const etag = (await view()).etag as string | null
    return (etag ? { 'X-Working-Etag': etag } : {}) as Record<string, string>
  }
  const save = async (handler: unknown, body: unknown, of: Record<string, string> = { slug }, more: Record<string, string> = {}) =>
    call(handler, 'PATCH', of, body, { ...await seen(), ...more })
  const changes = async () => ((await view()).changes as { key: string; at: string; action: string; target?: string; published: string | null }[])
  const inGraph = () => q(`
    MATCH (u:Unit {slug: $slug})
    OPTIONAL MATCH (p:Person)-[m:MEMBER_OF]->(u)
    WITH u, p, m ORDER BY m.order, p.slug
    WITH u, collect([p.slug, m.order, m.role]) AS members
    OPTIONAL MATCH (u)-[:HAS_CONTENT]->(d:Description)
    WITH u, members, collect(d.content) AS texts
    OPTIONAL MATCH (:Person)-[:HAS_MEMBERSHIP_NOTE]->(n:Description)-[:ABOUT_UNIT]->(u)
    RETURN u.country AS country, members, texts, collect(n.content) AS notes`, { slug }).then(r => r[0])
  const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])
  const listed = (people: string[]) => ({ members: people.map(personSlug => ({ personSlug, role: personSlug === ada ? 'member' : null })) })

  it('saving the list as it is changes nothing', async () => {
    expect((await save(members.onRequestPatch, listed([ada, bo]))).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('a save leaves the graph as it was, and the editor sees each change marked', async () => {
    const before = await inGraph()
    expect((await save(unit.onRequestPatch, { country: 'England' })).body).toMatchObject({ ok: true, name: 'Enhet', country: 'England' })
    expect((await save(sections.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('utkast') }] })).status).toBe(200)
    expect((await save(members.onRequestPatch, listed([ada, bo, cid]))).status).toBe(200)
    expect((await save(membership.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('notat') }] },
      { slug: ada, unitSlug: slug }, { 'X-Working-Unit': slug })).status).toBe(200)
    expect(await inGraph()).toEqual(before)

    expect((await view()).editors).toMatchObject([{ name: 'Test Editor' }])
    expect((await changes()).map(c => [c.at, c.action, c.target]).sort()).toEqual([
      ['description', 'add', undefined], ['field', 'change', 'country'], ['members', 'add', ada], ['members', 'add', cid],
    ])
    expect((await view()).order).toEqual({ members: [ada, bo, cid] })
    expect(await hasWaitingCopy(env, WORKING as never, `Unit:${slug}`)).toBe(true)
  })

  it('one change is undone on its own', async () => {
    const note = (await changes()).find(c => c.at === 'members' && c.target === ada)!
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen(), `https://x.example/?change=${encodeURIComponent(note.key)}`)).status).toBe(200)
    expect((await changes()).map(c => c.target)).not.toContain(ada)
    expect((await changes())).toHaveLength(3)
    expect((await save(membership.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('notat') }] },
      { slug: ada, unitSlug: slug }, { 'X-Working-Unit': slug })).status).toBe(200)
  })

  it('a list in a new order is marked with the place each had', async () => {
    expect((await save(members.onRequestPatch, listed([bo, ada, cid]))).status).toBe(200)
    expect((await view()).order).toEqual({ members: [bo, ada, cid] })
    expect((await changes()).find(c => c.at === 'members' && c.target === bo)).toMatchObject({ action: 'change', published: 'plass 2' })
  })

  it('publish gives the graph the fields, the text, the members in their order and the note', async () => {
    const out = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect(out.status).toBe(200)
    const [log] = await q<{ summary: string[] }>(`MATCH (c:Change {entityId: $id}) RETURN c.summary AS summary ORDER BY c.at DESC LIMIT 1`, { id: `Unit:${slug}` })
    expect(log.summary).toContain('edge:MEMBER_OF')
    expect(await inGraph()).toEqual({
      country: 'England',
      members: [[bo, 1, null], [ada, 2, 'member'], [cid, 3, null]],
      texts: [BLOCKS('utkast')],
      notes: [BLOCKS('notat')],
    })
    expect((await view()).pending).toBe(false)
  })

  it('publish refuses when the graph has changed under the copy, and discard drops it', async () => {
    expect((await save(members.onRequestPatch, listed([ada, cid]))).status).toBe(200)
    await q(`MATCH (:Person {slug: $bo})-[m:MEMBER_OF]->(:Unit {slug: $slug}) SET m.role = 'leader'`, { bo, slug })
    const refused = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('a save made from an older copy is refused', async () => {
    expect((await save(unit.onRequestPatch, { country: 'Skottland' })).status).toBe(200)
    const stale = await call(unit.onRequestPatch, 'PATCH', { slug }, { country: 'Wales' }, { 'X-Working-Etag': 'old' })
    expect([stale.status, stale.body.code]).toEqual([409, 'conflict'])
  })

  it('a list names the unit by its copy and marks it, and a new address waits for publishing', async () => {
    expect((await save(unit.onRequestPatch, { name: 'Ny enhet' })).status).toBe(200)
    const rows: Record<string, unknown>[] = [{ slug, name: 'Enhet' }]
    await decorateNames(env, WORKING as never, rows, { kind: 'unit', slug: 'slug', name: 'name' })
    expect(rows).toEqual([{ slug, name: 'Ny enhet', changed: true }])

    const renamed = await call(rename.onRequestPost, 'POST', { kind: 'unit', slug }, { slug: `${slug}-ny` }, { ...await seen(), 'X-Working-Unit': slug })
    expect(renamed.body).toMatchObject({ saved: true })
    expect(await q(`MATCH (u:Unit {slug: $slug}) RETURN u.slug AS slug`, { slug })).toHaveLength(1)
    const out = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect(out.body).toMatchObject({ slug: `${slug}-ny` })
  })

  it('a course saves its attendees the same way', async () => {
    const course = `${P}course`
    await q(`CREATE (:Unit {slug: $course, id: $course, canonicalName: 'Kurs', type: 'course', state: 'published'})`, { course })
    const of = { slug: course }
    expect((await call(attendees.onRequestPatch, 'PATCH', of, { attendees: [{ personSlug: ada, passed: false }] })).status).toBe(200)
    expect(await q(`MATCH (:Person)-[a:ATTENDED]->(:Unit {slug: $course}) RETURN a`, { course })).toHaveLength(0)
    const etag = (await call(working.onRequestGet, 'GET', of)).body.etag as string
    expect((await call(publish.onRequestPost, 'POST', of, {}, { 'X-Working-Etag': etag })).status).toBe(200)
    expect(await q(`MATCH (:Person)-[a:ATTENDED]->(:Unit {slug: $course}) RETURN a.passed AS passed, a.order AS order`, { course })).toEqual([{ passed: false, order: null }])
  })
})
