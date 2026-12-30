/**
 * The organization editors write the working copy and publishing writes the graph (#627), against the local Neo4j: the
 * endpoints' real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with `npm run test:neo4j`.
 * Refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const index      = await import('./organization/[slug]/index.ts')
const sections   = await import('./organization/[slug]/sections.ts')
const units      = await import('./organization/[slug]/units.ts')
const unitNote   = await import('./organization/[slug]/member-unit-note/[unitSlug].ts')
const operations = await import('./organization/[slug]/operations.ts')
const incidents  = await import('./organization/[slug]/incidents.ts')
const working    = await import('./organization/[slug]/working.ts')
const publish    = await import('./organization/[slug]/publish.ts')
const { decorateNames }   = await import('~/_lib/working-names.ts')
const { pickerQueries }   = await import('~/_queries/picker.ts')
const { registreQueries } = await import('~/_queries/registre.ts')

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
  await q(`MATCH (n)-[:HAS_CONTENT|HAS_MEMBER_UNIT_NOTE]->(d:Description) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])
const SECTIONS = (text: string) => ({ sections: [{ order: 1, content: BLOCKS(text) }] })

describe.skipIf(!ENABLED)('the organization editors, against the local Neo4j', () => {
  const slug = `${P}org`, first = `${P}first`, second = `${P}second`, op = `${P}op`, inc = `${P}inc`

  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (:Organization {slug: $slug, id: $slug, canonicalName: 'Gammelt', state: 'published'})
      CREATE (:Unit {slug: $first, id: $first, canonicalName: 'Første', state: 'published'})
      CREATE (:Unit {slug: $second, id: $second, canonicalName: 'Andre', state: 'published'})
      CREATE (:Operation {slug: $op, id: $op, codeName: 'Op', state: 'published'})
      CREATE (:Incident {slug: $inc, id: $inc, title: 'Inc', state: 'published'})`, { slug, first, second, op, inc })
  })
  afterAll(cleanup)

  const view = async (of = slug) => (await call(working.onRequestGet, 'GET', { slug: of })).body
  const seen = async (of = slug) => {
    const etag = (await view(of)).etag as string | null
    return { 'X-Working-Organization': of, ...(etag ? { 'X-Working-Etag': etag } : {}) } as Record<string, string>
  }
  const published = async (of = slug) => call(publish.onRequestPost, 'POST', { slug: of }, {}, await seen(of))
  const discard = async () => call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())
  const saveUnits = async (list: { unitSlug: string; role?: string }[]) => call(units.onRequestPatch, 'PATCH', { slug }, { units: list }, await seen())
  const saveNote = async (unit: string, text: string | null) =>
    call(unitNote.onRequestPatch, 'PATCH', { slug, unitSlug: unit }, text === null ? { sections: [] } : SECTIONS(text), await seen())
  const links = () => q<{ type: string; other: string; order: number | null }>(`
    MATCH (other)-[r:PART_OF|ORCHESTRATED_BY]->(:Organization {slug: $slug})
    RETURN type(r) AS type, other.slug AS other, r.order AS order ORDER BY type, order, other`, { slug })
  const notes = () => q<{ unit: string; content: string }>(`
    MATCH (:Organization {slug: $slug})-[:HAS_MEMBER_UNIT_NOTE]->(d:Description)-[:ABOUT_UNIT]->(u)
    RETURN u.slug AS unit, d.content AS content`, { slug })
  const inGraph = (of = slug) => q<{ canonicalName: string | null; country: string | null; state: string; texts: string[] }>(`
    MATCH (n:Organization {slug: $of})
    RETURN n.canonicalName AS canonicalName, n.country AS country, n.state AS state,
           [(n)-[:HAS_CONTENT]->(d:Description) | d.content] AS texts`, { of }).then(r => r[0])

  it('a save of everything leaves the graph as it was, and the editor sees each change', async () => {
    const before = await inGraph()
    const out = await call(index.onRequestPatch, 'PATCH', { slug }, { name: 'Nytt navn', country: 'NO' }, await seen())
    expect(out.body).toMatchObject({ ok: true, name: 'Nytt navn', country: 'NO' })
    expect((await call(sections.onRequestPatch, 'PATCH', { slug }, SECTIONS('utkast'), await seen())).status).toBe(200)
    expect((await saveUnits([{ unitSlug: second }, { unitSlug: first }])).status).toBe(200)
    expect((await saveNote(first, 'om første')).status).toBe(200)
    expect((await call(operations.onRequestPatch, 'PATCH', { slug }, { operations: [{ operationSlug: op }] }, await seen())).status).toBe(200)
    expect((await call(incidents.onRequestPatch, 'PATCH', { slug }, { incidents: [{ incidentSlug: inc }] }, await seen())).status).toBe(200)

    expect(await inGraph()).toEqual(before)
    expect(await links()).toEqual([])
    expect(await notes()).toEqual([])
    const after = await view()
    expect((after.links as { list: string; targetSlug: string }[]).map(l => `${l.list} ${l.targetSlug}`).sort())
      .toEqual([`incidents ${inc}`, `operations ${op}`, `units ${first}`, `units ${second}`])
    expect(after.order).toEqual({ units: [second, first] })
    expect(after.notes).toMatchObject([{ list: 'units', key: first }])
  })

  it('publish gives the graph the fields, the text, the links and the note', async () => {
    expect((await published()).body).toMatchObject({ ok: true })
    expect(await inGraph()).toEqual({ canonicalName: 'Nytt navn', country: 'NO', state: 'published', texts: [BLOCKS('utkast')] })
    expect(await links()).toEqual([
      { type: 'ORCHESTRATED_BY', other: inc, order: null },
      { type: 'ORCHESTRATED_BY', other: op, order: null },
      { type: 'PART_OF', other: second, order: 1 },
      { type: 'PART_OF', other: first, order: 2 },
    ])
    expect(await notes()).toEqual([{ unit: first, content: BLOCKS('om første') }])
    expect((await view()).pending).toBe(false)
  })

  it('a changed order of the units is numbered on publish', async () => {
    expect((await saveUnits([{ unitSlug: first }, { unitSlug: second }])).status).toBe(200)
    expect((await published()).body).toMatchObject({ ok: true })
    expect((await links()).filter(l => l.type === 'PART_OF').map(l => [l.other, l.order])).toEqual([[first, 1], [second, 2]])
  })

  it('a missing organization and a missing unit are a 404 that saves nothing', async () => {
    const gone = `${P}nothing`
    expect((await call(units.onRequestPatch, 'PATCH', { slug: gone }, { units: [{ unitSlug: first }] })).status).toBe(404)
    expect((await saveNote(`${P}no-unit`, 'ingen')).status).toBe(404)
    expect((await view()).pending).toBe(false)
  })

  it('links and a note are taken off on publish', async () => {
    expect((await saveNote(first, null)).status).toBe(200)
    expect((await saveUnits([{ unitSlug: first }])).status).toBe(200)
    expect((await call(operations.onRequestPatch, 'PATCH', { slug }, { operations: [] }, await seen())).status).toBe(200)
    expect((await published()).status).toBe(200)
    expect((await links()).map(l => l.other)).toEqual([inc, first])
    expect(await notes()).toEqual([])
  })

  it('a unit added and taken back takes its note with it', async () => {
    expect((await saveUnits([{ unitSlug: first }, { unitSlug: second }])).status).toBe(200)
    expect((await saveNote(second, 'om andre')).status).toBe(200)
    const change = encodeURIComponent(`edge:PART_OF:Unit:${second}`)
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen(), `https://x.example/?change=${change}`)).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('publish refuses when the note has changed under the copy', async () => {
    expect((await saveNote(first, 'mitt')).status).toBe(200)
    await q(`MATCH (o:Organization {slug: $slug}), (u:Unit {slug: $first})
             CREATE (o)-[:HAS_MEMBER_UNIT_NOTE]->(:Description {id: $id, order: 1, content: $content})-[:ABOUT_UNIT]->(u)`,
    { slug, first, id: `desc:member-unit:${slug}:${first}:1`, content: BLOCKS('annet') })
    const refused = await published()
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect((await discard()).status).toBe(200)
  })

  it('a page loaded before there were working copies does not save over one', async () => {
    expect((await call(index.onRequestPatch, 'PATCH', { slug }, { country: 'SE' }, await seen())).status).toBe(200)
    expect((await call(index.onRequestPatch, 'PATCH', { slug }, { country: 'DK' })).body).toMatchObject({ code: 'outdated' })
    expect((await discard()).status).toBe(200)
  })

  it('a new page is a draft with no name in the graph until it is published', async () => {
    const made = `${slug}-ny`
    const created = await call(index.onRequestPost, 'POST', { slug: 'new' }, { slug: made, name: 'Ny side' })
    expect(created.status).toBe(200)
    // The page saves the description right after, on the version the create answered with.
    const text = await call(sections.onRequestPatch, 'PATCH', { slug: made }, SECTIONS('ny'), { 'X-Working-Etag': created.body.etag as string })
    expect(text.status).toBe(200)

    for (const query of [pickerQueries['picker.organizations'], registreQueries['registre.organizations']]) {
      const rows: Record<string, unknown>[] = [{ slug: made, name: null }]
      for (const names of [query.workingNames!].flat()) await decorateNames(env, WORKING as never, rows, names)
      expect(rows[0].name).toBe('Ny side')
    }
    expect(await inGraph(made)).toMatchObject({ canonicalName: null, state: 'draft' })
    expect(await view(made)).toMatchObject({ pending: true, stub: true, props: { canonicalName: { to: 'Ny side' } } })
    expect((await published(made)).status).toBe(200)
    expect(await inGraph(made)).toMatchObject({ canonicalName: 'Ny side', state: 'published' })
  })
})
