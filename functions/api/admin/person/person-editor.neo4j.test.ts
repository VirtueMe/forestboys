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
const rename     = await import('../[kind]/[slug]/rename.ts')
const membership = await import('./[slug]/membership-note/[unitSlug].ts')
const operation  = await import('./[slug]/operation-note/[operationSlug].ts')
const memberships = await import('./[slug]/memberships.ts')
const attendances = await import('./[slug]/attendances.ts')
const operations  = await import('./[slug]/operations.ts')
const stays       = await import('./[slug]/stays.ts')
const stayNote    = await import('../stay-note/[stayId].ts')
const { decorateNames } = await import('~/_lib/working-names.ts')
const { duplicateStub, deleteStub } = await import('~/_lib/entity-stub.ts')
const { findEntity } = await import('~/_lib/entity-working.ts')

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
const call = async (handler: unknown, method: string, params: Record<string, string>, body: unknown, etag?: string | null, person?: string) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: method === 'GET' ? undefined : JSON.stringify(body), headers: { ...(etag ? { 'X-Working-Etag': etag } : {}), ...(person ? { 'X-Working-Person': person } : {}) } }),
    env: { SESSION_SECRET: 's', WORKING, PROPOSALS: WORKING, ...env }, params, waitUntil: () => {},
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
    await q(`CREATE (:Unit {slug: $u, id: $u, canonicalName: 'Enhet', state: 'published'}), (:Operation {slug: $o, id: $o, codeName: 'Op', state: 'published'}),
                    (:Location {slug: $l, id: $l, title: 'Sted', state: 'published'}), (:Rank {slug: $r, id: $r, canonicalName: 'Fenrik', tier: 3})`,
      { u: unit, o: `${P}op`, r: `${P}rank`, l: `${P}place` })
  })
  afterAll(cleanup)

  it('create logs one Change; a second create with the slug is a 409 and logs nothing more', async () => {
    expect((await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Berit', home: 'Oslo' })).status).toBe(200)
    expect((await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Other' })).status).toBe(409)
    const log = await changes(slug)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'created', via: 'editor', actor: 'zz-test-user', actorName: 'Test Editor' })
    // The rest of these start from a draft whose fields are in the graph: published, then taken back.
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, (await call(working.onRequestGet, 'GET', { slug }, null)).body.etag as string)).status).toBe(200)
    await q(`MATCH (p:Person {slug: $s}) SET p.state = 'draft'`, { s: slug })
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

  it('a list row of a draft gets the copy\'s name and no mark: there is nothing published to differ from (#543)', async () => {
    const rows: Record<string, unknown>[] = [{ slug, name: null }]
    await decorateNames(env, WORKING as unknown as R2Bucket, rows, { slug: 'slug', name: 'name' })
    expect(rows).toEqual([{ slug, name: 'Berit' }])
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

  it('a published page with edits waiting is marked in a list (#543)', async () => {
    await save({ home: 'Voss' })
    const rows: Record<string, unknown>[] = [{ slug, name: 'Berit' }]
    await decorateNames(env, WORKING as unknown as R2Bucket, rows, { slug: 'slug', name: 'name' })
    expect(rows).toEqual([{ slug, name: 'Berit', changed: true }])
    await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())
  })

  it('a discarded name does not come back with the next save (#543)', async () => {
    await save({ canonicalName: 'Forkastet' })
    await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())
    await saveText([BLOCKS('bare tekst')])
    const rows: Record<string, unknown>[] = [{ slug, name: 'Berit' }]
    await decorateNames(env, WORKING as unknown as R2Bucket, rows, { slug: 'slug', name: 'name' })
    expect(rows).toEqual([{ slug, name: 'Berit', changed: true }])
    await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())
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

  const send = async (handler: unknown, params: Record<string, string>, body: unknown) =>
    call(handler, 'PATCH', params, body, await etag(), slug)
  const publishIt = async () => call(publish.onRequestPost, 'POST', { slug }, {}, await etag())
  const count = (cypher: string) => q<{ n: number }>(cypher, { s: slug, u: unit }).then(r => Number(r[0].n))
  const MEMBER = `MATCH (:Person {slug: $s})-[r:MEMBER_OF]->(:Unit {slug: $u}) RETURN count(r) AS n`
  const NOTES = `MATCH (:Person {slug: $s})-[:HAS_MEMBERSHIP_NOTE]->(d)-[:ABOUT_UNIT]->(:Unit {slug: $u}) RETURN count(d) AS n`
  const note = (n: number) => ({ sections: Array.from({ length: n }, (_, i) => ({ order: i + 1, content: BLOCKS('notat') })) })

  it('links and their notes wait in the copy, are shown by name, and are written by publishing', async () => {
    expect((await send(memberships.onRequestPatch, { slug }, { memberships: [{ unitSlug: unit, role: null, startDate: '1943' }] })).body).toMatchObject({ ok: true, count: 1 })
    expect((await send(operations.onRequestPatch, { slug }, { operations: [{ operationSlug: `${P}op` }] })).status).toBe(200)
    expect((await send(membership.onRequestPatch, { slug, unitSlug: unit }, note(1))).body).toMatchObject({ ok: true, count: 1 })
    expect([await count(MEMBER), await count(NOTES)]).toEqual([0, 0])

    const seen = await view()
    expect(seen.links).toMatchObject([
      { list: 'memberships', action: 'add', targetSlug: unit, targetName: 'Enhet', fields: { startDate: '1943' } },
      { list: 'operations', action: 'add', targetSlug: `${P}op`, targetName: 'Op' },
    ])
    expect(seen.notes).toMatchObject([{ list: 'memberships', key: unit }])

    expect((await publishIt()).body).toMatchObject({ ok: true })
    expect([await count(MEMBER), await count(NOTES)]).toEqual([1, 1])
    expect(await view()).toMatchObject({ pending: false, links: [], notes: [] })
  })

  it('a link saved as published is no change, and one taken off is removed with its note by publishing', async () => {
    await send(memberships.onRequestPatch, { slug }, { memberships: [{ unitSlug: unit, role: null, startDate: '1943' }] })
    await send(membership.onRequestPatch, { slug, unitSlug: unit }, note(1))
    expect(await view()).toMatchObject({ pending: false })

    await send(memberships.onRequestPatch, { slug }, { memberships: [] })
    await send(membership.onRequestPatch, { slug, unitSlug: unit }, note(0))
    expect((await view()).links).toMatchObject([{ list: 'memberships', action: 'remove', targetSlug: unit }])
    expect(await count(MEMBER)).toBe(1)
    expect((await publishIt()).body).toMatchObject({ ok: true })
    expect([await count(MEMBER), await count(NOTES)]).toEqual([0, 0])
  })

  it('a stay keeps its id from the copy into the graph, with the note written on it', async () => {
    const [id] = (await send(stays.onRequestPatch, { slug }, { stays: [{ place: `location:${P}place`, role: null }] })).body.ids as string[]
    expect((await send(stayNote.onRequestPatch, { stayId: id }, note(1))).body).toMatchObject({ ok: true, count: 1 })
    expect((await view()).links).toMatchObject([{ list: 'stays', action: 'add', edgeId: id, targetSlug: `location:${P}place`, targetName: 'Sted' }])
    expect((await send(stays.onRequestPatch, { slug }, { stays: [{ id, place: `location:${P}place`, role: null }] })).body.ids).toEqual([id])

    expect((await publishIt()).body).toMatchObject({ ok: true })
    expect(await q(`MATCH (p:Person {slug: $s})-[r:STATIONED_AT]->() MATCH (p)-[:HAS_STATIONED_NOTE]->(d {stayId: r.id}) RETURN r.id AS id, r.state AS state`, { s: slug }))
      .toEqual([{ id, state: 'verified' }])
  })

  it('the known rank makes a soldier and the history is written, both by publishing', async () => {
    expect((await send(rank.onRequestPatch, { slug }, { rankSlug: `${P}norank` })).status).toBe(404)
    expect((await send(rank.onRequestPatch, { slug }, { rankSlug: `${P}rank` })).body).toMatchObject({ ok: true })
    expect((await send(ranks.onRequestPatch, { slug }, { ranks: [{ rankSlug: `${P}rank`, from: '1944' }] })).status).toBe(200)
    const seen = await view()
    expect(seen.knownRank).toMatchObject({ rankSlug: `${P}rank`, rankName: 'Fenrik' })
    expect(seen.links).toMatchObject([{ list: 'ranks', action: 'add', fields: { startDate: '1944' } }])

    expect((await publishIt()).body).toMatchObject({ ok: true })
    expect(await q(`MATCH (p:Person {slug: $s})-[:RANK]->(:Rank) MATCH (p)-[h:HELD_RANK]->() RETURN p.type AS type, h.from AS from`, { s: slug }))
      .toEqual([{ type: 'soldier', from: '1944' }])
  })

  it('every change is named with its published value and who made it, and is undone on its own', async () => {
    type Seen = { key: string; at: string; target?: string; action: string; published: string | null; by: { name: string } | null }
    const changed = async () => (await view()).changes as Seen[]
    const undo = async (key: string) => {
      const res = await (working.onRequestDelete as unknown as Handler)({
        request: new Request(`https://x.example/?change=${encodeURIComponent(key)}`, { method: 'DELETE', headers: { 'X-Working-Etag': (await etag())! } }),
        env: { SESSION_SECRET: 's', WORKING, ...env }, params: { slug },
      } as never)
      return res.status
    }

    await save({ home: 'Voss', secretName: 'Ulv' })
    await send(memberships.onRequestPatch, { slug }, { memberships: [{ unitSlug: unit, role: null }] })
    await send(membership.onRequestPatch, { slug, unitSlug: unit }, note(1))
    await send(rank.onRequestPatch, { slug }, { rankSlug: `${P}rank` })   // the published rank: no change
    const before = await changed()
    expect(before.map(c => `${c.at} ${c.target} ${c.action}`).sort()).toEqual([
      'field home change', 'field secretName change', `memberships ${unit} add`, `memberships ${unit} add`,
    ])
    expect(before.find(c => c.target === 'secretName')).toMatchObject({ published: null, by: { name: 'Test Editor' } })
    expect(before.every(c => c.by)).toBe(true)

    expect(await undo(before.find(c => c.target === 'home')!.key)).toBe(200)
    expect((await changed()).map(c => c.target)).toEqual([unit, unit, 'secretName'])
    // A new link takes its note with it.
    expect(await undo(before.find(c => c.key.startsWith('edge:'))!.key)).toBe(200)
    expect((await changed()).map(c => c.target)).toEqual(['secretName'])
    expect(await undo(before.find(c => c.target === 'secretName')!.key)).toBe(200)
    expect(await view()).toMatchObject({ pending: false, changes: [] })
  })

  it('a note on a page that is not there is a 404, as is a person who is not', async () => {
    expect((await send(membership.onRequestPatch, { slug, unitSlug: `${P}no-unit` }, note(1))).status).toBe(404)
    expect((await call(operation.onRequestPatch, 'PATCH', { slug: `${P}nobody`, operationSlug: `${P}op` }, { sections: [] }, null, `${P}nobody`)).status).toBe(404)
    expect(await view()).toMatchObject({ pending: false })
  })

  it('«not passed» on a course is saved, and is not the same as unset', async () => {
    const course = `${P}course`
    await q(`CREATE (:Unit {slug: $c, id: $c, type: 'course', state: 'published'})`, { c: course })
    const save = (passed: boolean | null) => send(attendances.onRequestPatch, { slug }, { attendances: [{ unitSlug: course, passed }] })
    await save(null)
    await publishIt()
    await save(false)
    expect((await view()).links).toMatchObject([{ list: 'attendances', action: 'change', fields: { passed: false } }])
    await publishIt()
    expect(await q(`MATCH (:Person {slug: $s})-[a:ATTENDED]->() RETURN a.passed AS passed`, { s: slug })).toEqual([{ passed: false }])
  })

  it('a link to an event that has changed kind since is refused, not written with the old type', async () => {
    const event = `${P}turns`
    await q(`CREATE (:Operation {slug: $e, id: $e, codeName: 'Turns', state: 'published'})`, { e: event })
    await send(operations.onRequestPatch, { slug }, { operations: [{ operationSlug: `${P}op` }, { operationSlug: event }] })
    await q(`MATCH (o:Operation {slug: $e}) REMOVE o:Operation SET o:Incident`, { e: event })
    expect((await publishIt()).body).toMatchObject({ code: 'kind' })
    expect(await q(`MATCH (:Person {slug: $s})-[r:PARTICIPATED_IN]->(:Incident) RETURN r`, { s: slug })).toEqual([])
    await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())
  })

  it('a rank shows a civilian as a soldier before it is published, and undoing the rank takes it back', async () => {
    await q(`MATCH (p:Person {slug: $s}) OPTIONAL MATCH (p)-[r:RANK]->() DELETE r SET p.type = 'civilian' REMOVE p.type_sourceRef`, { s: slug })
    await send(rank.onRequestPatch, { slug }, { rankSlug: `${P}rank` })
    const seen = await view()
    expect(seen.props).toMatchObject({ type: { from: 'civilian', to: 'soldier' } })
    expect(seen.changes).toEqual(expect.arrayContaining([expect.objectContaining({ key: 'rank', at: 'field', target: 'type', published: 'Sivil' })]))
    await call(working.onRequestDelete, 'DELETE', { slug }, {}, await etag())
  })

  it('a note with links publishes when a link to a page deleted since is taken off too', async () => {
    const gone = `${P}gone`
    await q(`CREATE (:Unit {slug: $g, id: $g, state: 'published'}) WITH 1 AS x MATCH (p:Person {slug: $s}) MATCH (u:Unit {slug: $g}) CREATE (p)-[:MEMBER_OF]->(u)`, { g: gone, s: slug })
    const linked = JSON.stringify([{ _type: 'block', _key: 'k', markDefs: [{ _type: 'link', _key: 'l', href: `/district/${unit}` }], children: [{ _type: 'span', _key: 's', text: 'x', marks: ['l'] }] }])
    const put = (content: string) => send(membership.onRequestPatch, { slug, unitSlug: unit }, { sections: [{ order: 1, content }] })
    await send(memberships.onRequestPatch, { slug }, { memberships: [{ unitSlug: unit }, { unitSlug: gone }] })
    await put(linked)
    await publishIt()
    await send(memberships.onRequestPatch, { slug }, { memberships: [{ unitSlug: unit }] })
    await put(linked.replace('"x"', '"y"'))
    await q(`MATCH (u:Unit {slug: $g}) DETACH DELETE u`, { g: gone })
    expect((await publishIt()).body).toMatchObject({ ok: true })
  })

  it('a publish that fails hands the page the version the copy now has', async () => {
    await save({ home: 'Lom' })
    const real = globalThis.fetch
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) =>
      typeof init?.body === 'string' && init.body.includes('SET n += $set') ? Promise.reject(new Error('down')) : real(input, init))
    const failed = await publishIt()
    spy.mockRestore()
    expect(failed.status).toBe(502)
    expect(failed.body.etag).toBe(await etag())
    expect((await publishIt()).body).toMatchObject({ ok: true })
    expect((await inGraph()).home).toBe('Lom')
  })

  it('a new address waits in the copy, and publishing renames the page', async () => {
    const to = `${slug}-ny`
    const at = (s: string) => q(`MATCH (p:Person {slug: $s}) RETURN p.slug AS slug`, { s }).then(r => r.length)
    const res = await call(rename.onRequestPost, 'POST', { kind: 'person', slug }, { slug: to }, await etag(), slug)
    expect(res.body).toMatchObject({ ok: true, saved: true })
    expect([await at(slug), await at(to)]).toEqual([1, 0])
    expect((await view()).changes).toMatchObject([{ at: 'field', target: 'slug', label: 'Adresse', published: slug }])

    // Taken in the meantime: publishing says so and writes nothing.
    await q(`CREATE (:Person {slug: $s, id: $s, state: 'published'})`, { s: to })
    expect((await publishIt()).body).toMatchObject({ code: 'rename' })
    await q(`MATCH (p:Person {slug: $s}) DETACH DELETE p`, { s: to })

    expect((await publishIt()).body).toMatchObject({ ok: true, slug: to })
    expect([await at(slug), await at(to)]).toEqual([0, 1])
    expect(await q(`MATCH (:SlugAlias {slug: $s})-[:ALIAS_OF]->(p:Person) RETURN p.slug AS slug`, { s: slug })).toEqual([{ slug: to }])
  })
})

describe.skipIf(!ENABLED)('a new and a duplicated person are a stub and a working copy, against the local Neo4j (#542)', () => {
  const slug = `${P}ny`
  beforeAll(cleanup)
  afterAll(cleanup)

  const node = (s: string) => q<{ p: Record<string, unknown> }>(`MATCH (p:Person {slug: $s}) RETURN properties(p) AS p`, { s }).then(r => r[0]?.p)
  const view = async (of: string) => (await call(working.onRequestGet, 'GET', { slug: of }, null)).body

  it('the stub holds no name; the copy holds the rest', async () => {
    const made = await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Nina', home: 'Oslo' })
    expect(made.body).toMatchObject({ ok: true, slug })
    expect(Object.keys(await node(slug)).sort()).toEqual(['id', 'slug', 'state'])
    expect(await view(slug)).toMatchObject({ stub: true, pending: true, changes: [], etag: made.body.etag, props: { canonicalName: { to: 'Nina' }, home: { to: 'Oslo' } } })
    expect((await call(person.onRequestPost, 'POST', { slug: 'new' }, { slug, canonicalName: 'Other' })).status).toBe(409)
  })

  it('cannot be discarded, nor its name taken back', async () => {
    const etag = (await view(slug)).etag as string
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, {}, etag)).body).toMatchObject({ code: 'stub' })
    expect((await call(person.onRequestPatch, 'PATCH', { slug }, { home: null }, etag)).status).toBe(200)
  })

  it('a duplicate of a stub takes what its copy holds, with an id of its own', async () => {
    await call(sections.onRequestPatch, 'PATCH', { slug }, { sections: [{ order: 1, content: JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text: 'om Nina' }] }]) }] }, (await view(slug)).etag as string)
    const out = await duplicateStub(env, WORKING as unknown as R2Bucket, 'person', slug, { id: 'zz-test-user' }, `${slug}-kopi`)
    expect(out).toMatchObject({ ok: true, slug: `${slug}-kopi`, sections: 1 })
    expect((await node(`${slug}-kopi`)).id).not.toBe((await node(slug)).id)
    expect(await node(`${slug}-kopi`)).not.toHaveProperty('canonicalName')
    expect(await view(`${slug}-kopi`)).toMatchObject({ props: { canonicalName: { to: 'Nina (kopi)' } } })
  })

  it('the first publish writes the copy onto the stub', async () => {
    const res = await call(publish.onRequestPost, 'POST', { slug }, {}, (await view(slug)).etag as string)
    expect(res.body).toMatchObject({ ok: true })
    expect(await node(slug)).toMatchObject({ canonicalName: 'Nina', state: 'published', type: 'civilian' })
    expect(await view(slug)).toMatchObject({ stub: false, pending: false })
  })

  it('deleting a stub removes the node and its copy', async () => {
    const copy = `${slug}-kopi`
    const id = (await node(copy)).id as string
    expect(await deleteStub(env, WORKING as unknown as R2Bucket, (await findEntity(env, 'person', copy))!, { id: 'zz-test-user' })).toBe(true)
    expect(await node(copy)).toBeUndefined()
    expect(WORKING.keys(`working/person/${id}`)).toEqual([])
  })
})
