/**
 * The location and station editors write the working copy and publishing writes the graph (#585), against the local
 * Neo4j: the endpoints' real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with
 * `npm run test:neo4j`. Refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const station  = await import('./station/[slug]/index.ts')
const location = await import('./location/[slug]/index.ts')
const working  = await import('./station/[slug]/working.ts')
const publish  = await import('./station/[slug]/publish.ts')
const sections = await import('./station/[slug]/sections.ts')
const stays    = await import('./station/[slug]/stays.ts')
const names    = await import('./station/[slug]/names.ts')
const locWork  = await import('./location/[slug]/working.ts')
const locPub   = await import('./location/[slug]/publish.ts')
const locStays = await import('./location/[slug]/stays.ts')
const note     = await import('./stay-note/[stayId].ts')
const { decorateNames } = await import('~/_lib/working-names.ts')
const { pickerQueries } = await import('~/_queries/picker.ts')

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
  await q(`MATCH (p:Person)-[:HAS_STATIONED_NOTE]->(d:Description) WHERE p.slug STARTS WITH 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (s:Station)-[:HAS_NAME]->(n:Name) WHERE s.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('the place editors, against the local Neo4j', () => {
  const slug = `${P}station`, place = `${P}location`, ada = `${P}ada`, bo = `${P}bo`, one = `${P}stay-1`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (s:Station {slug: $slug, id: $slug, canonicalName: 'Stasjon', type: 'skole', state: 'published'})
      CREATE (:Location {slug: $place, id: $place, canonicalName: 'Sted', lat: 1.5, lng: 2.5, state: 'published'})
      CREATE (:Person {slug: $ada, id: $ada, canonicalName: 'Ada', state: 'published'})-[:STATIONED_AT {id: $one, state: 'candidate', sourceRef: 'old'}]->(s)
      CREATE (:Person {slug: $bo, id: $bo, canonicalName: 'Bo', state: 'published'})`, { slug, place, ada, bo, one })
  })
  afterAll(cleanup)

  const view = async (handler: unknown = working.onRequestGet, of = slug) => (await call(handler, 'GET', { slug: of })).body
  const seen = async (handler: unknown = working.onRequestGet, of = slug) => {
    const etag = (await view(handler, of)).etag as string | null
    return (etag ? { 'X-Working-Etag': etag } : {}) as Record<string, string>
  }
  const save = async (handler: unknown, body: unknown) => call(handler, 'PATCH', { slug }, body, await seen())
  const changes = async () => ((await view()).changes as { key: string; at: string; action: string; target?: string; published: string | null }[])
  const inGraph = () => q(`
    MATCH (s:Station {slug: $slug})
    OPTIONAL MATCH (p:Person)-[r:STATIONED_AT]->(s)
    WITH s, p, r ORDER BY p.slug
    WITH s, collect([p.slug, r.role, r.startDate, r.state, r.sourceRef]) AS stays
    RETURN s.type AS type, stays,
           [(s)-[:HAS_NAME]->(n:Name) | n.value] AS names,
           [(s)-[:HAS_CONTENT]->(d:Description) | d.content] AS texts,
           [(:Person)-[:HAS_STATIONED_NOTE]->(n:Description)-[:ABOUT_PLACE]->(s) | n.content] AS notes`, { slug }).then(r => r[0])
  const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])
  const listed = () => ({ stays: [{ id: one, personSlug: ada, startDate: '1943' }, { personSlug: bo }] })

  it('saving what is there changes nothing', async () => {
    expect((await save(station.onRequestPatch, { type: 'skole', sourceRefs: [] })).status).toBe(200)
    expect((await save(stays.onRequestPatch, { stays: [{ id: one, personSlug: ada }] })).status).toBe(200)
    expect((await save(names.onRequestPatch, { names: [] })).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  let added = ''
  it('a save leaves the graph as it was, and the editor sees each change marked', async () => {
    const before = await inGraph()
    expect((await save(station.onRequestPatch, { type: 'base' })).body).toMatchObject({ ok: true, name: 'Stasjon', type: 'base' })
    expect((await save(sections.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('utkast') }] })).status).toBe(200)
    const out = await save(stays.onRequestPatch, listed())
    expect(out.status).toBe(200)
    added = (out.body.ids as string[])[1]
    expect((await save(names.onRequestPatch, { names: [{ value: 'STS 0', type: 'alias' }] })).status).toBe(200)
    for (const id of [one, added]) {
      const saved = await call(note.onRequestPatch, 'PATCH', { stayId: id }, { sections: [{ order: 1, content: BLOCKS(`notat ${id}`) }] },
        { ...await seen(), 'X-Working-Station': slug })
      expect(saved.status).toBe(200)
    }
    expect(await inGraph()).toEqual(before)

    expect((await changes()).map(c => [c.at, c.action]).sort()).toEqual([
      ['description', 'add'], ['field', 'change'], ['names', 'change'], ['stays', 'add'], ['stays', 'add'], ['stays', 'add'], ['stays', 'change'],
    ])
    const v = await view()
    expect(v.names).toMatchObject([{ value: 'STS 0' }])
    expect((v.links as { list: string; targetSlug: string }[]).map(l => [l.list, l.targetSlug])).toEqual([['stays', ada], ['stays', bo]])
    expect((v.notes as { list: string; key: string }[]).map(n => n.key).sort()).toEqual([one, added].sort())
  })

  it('one note is undone on its own, the other stays', async () => {
    const key = (await changes()).find(c => c.target === one && c.key.startsWith('note:'))!.key
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen(), `https://x.example/?change=${encodeURIComponent(key)}`)).status).toBe(200)
    expect(((await view()).notes as { key: string }[]).map(n => n.key)).toEqual([added])
  })

  it('publish gives the graph the fields, the text, the names, the stays and the note', async () => {
    const out = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect(out.body).toMatchObject({ ok: true })
    expect(await inGraph()).toEqual({
      type: 'base',
      stays: [[ada, null, '1943', 'verified', 'old'], [bo, null, null, 'verified', null]],
      names: ['STS 0'],
      texts: [BLOCKS('utkast')],
      notes: [BLOCKS(`notat ${added}`)],
    })
    expect((await view()).pending).toBe(false)
  })

  it('publish refuses when the names have changed under the copy', async () => {
    expect((await save(names.onRequestPatch, { names: [] })).status).toBe(200)
    await q(`MATCH (:Station {slug: $slug})-[:HAS_NAME]->(n:Name) SET n.value = 'STS 1'`, { slug })
    const refused = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
  })

  const noted = async (stayId: string, text: string) => (await call(note.onRequestPatch, 'PATCH', { stayId },
    { sections: text ? [{ order: 1, content: BLOCKS(text) }] : [] }, { ...await seen(), 'X-Working-Station': slug })).status
  const published = [{ id: one, personSlug: ada, startDate: '1943' }]

  it('a stay that was never published is taken off with its note', async () => {
    const out = await save(stays.onRequestPatch, { stays: [...published, { id: added, personSlug: bo }, { personSlug: bo, startDate: '1944' }] })
    const extra = (out.body.ids as string[])[2]
    expect(await noted(extra, 'kort')).toBe(200)
    expect((await save(stays.onRequestPatch, { stays: [...published, { id: added, personSlug: bo }] })).status).toBe(200)
    // The page then saves the removed row's note as empty.
    expect(await noted(extra, '')).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('a stay moved to another person takes its unpublished note along', async () => {
    expect(await noted(added, 'ny tekst')).toBe(200)
    expect((await save(stays.onRequestPatch, { stays: [...published, { id: added, personSlug: ada }] })).status).toBe(200)
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).status).toBe(200)
    expect(await q(`MATCH (p:Person)-[:HAS_STATIONED_NOTE]->(d:Description {stayId: $added}) RETURN p.slug AS slug, d.content AS content`, { added }))
      .toEqual([{ slug: ada, content: BLOCKS('ny tekst') }])
  })

  it('a changed category and source list are marked with the names the editor knows', async () => {
    const source = `${P}source`
    await q(`CREATE (:Source {slug: $source, id: $source, title: 'Arkivboks'})`, { source })
    await q(`MATCH (s:Station {slug: $slug}) SET s.category = 'base', s.sourceRefs = [$ref]`, { slug, ref: `${source}#page:A1` })
    expect((await save(station.onRequestPatch, { category: 'airfield', sourceRefs: [] })).status).toBe(200)
    expect((await changes()).map(c => [c.target, c.published]).sort()).toEqual([['category', 'Base'], ['sourceRefs', 'Arkivboks#page:A1']])
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
  })

  it('the places picker sorts a renamed location by its new name', async () => {
    expect((await call(location.onRequestPatch, 'PATCH', { slug: place }, { name: 'Østby' }, await seen(locWork.onRequestGet, place))).status).toBe(200)
    const rows: Record<string, unknown>[] = [{ slug: `location:${place}`, name: 'Arendal' }, { slug: 'location:other', name: 'Bergen' }]
    // As the endpoint does it: each of the query's decorations in turn. No station has a copy here but the ones above, emptied.
    for (const names of [pickerQueries['picker.places'].workingNames!].flat()) await decorateNames(env, WORKING as never, rows, names)
    expect(rows.map(r => r.name)).toEqual(['Bergen', 'Østby'])
    expect((await call(locWork.onRequestDelete, 'DELETE', { slug: place }, undefined, await seen(locWork.onRequestGet, place))).status).toBe(200)
  })

  it('a location saves coordinates and stays the same way, and its list row is named by the copy', async () => {
    const get = locWork.onRequestGet
    expect((await call(location.onRequestPatch, 'PATCH', { slug: place }, { name: 'Nytt sted', lat: 3.5 }, await seen(get, place))).status).toBe(200)
    expect((await call(locStays.onRequestPatch, 'PATCH', { slug: place }, { stays: [{ personSlug: bo }] }, await seen(get, place))).status).toBe(200)
    expect(await q(`MATCH (l:Location {slug: $place}) RETURN l.lat AS lat, size([(p)-[:STATIONED_AT]->(l) | p]) AS n`, { place })).toEqual([{ lat: 1.5, n: 0 }])
    const rows: Record<string, unknown>[] = [{ slug: place, name: 'Sted' }]
    await decorateNames(env, WORKING as never, rows, { kind: 'location', slug: 'slug', name: 'name' })
    expect(rows).toEqual([{ slug: place, name: 'Nytt sted', changed: true }])
    // In a list of both kinds a place is `<kind>:<slug>`.
    const both: Record<string, unknown>[] = [{ targetSlug: `location:${place}`, targetName: 'Sted' }, { targetSlug: `station:${place}`, targetName: 'Annet' }]
    await decorateNames(env, WORKING as never, both, { kind: 'location', slug: 'targetSlug', name: 'targetName', prefix: 'location:' })
    expect(both.map(r => r.targetName)).toEqual(['Nytt sted', 'Annet'])
    expect((await call(locPub.onRequestPost, 'POST', { slug: place }, {}, await seen(get, place))).status).toBe(200)
    expect(await q(`MATCH (l:Location {slug: $place}) RETURN l.lat AS lat, l.canonicalName AS name, size([(p)-[:STATIONED_AT]->(l) | p]) AS n`, { place }))
      .toEqual([{ lat: 3.5, name: 'Nytt sted', n: 1 }])
  })
})
