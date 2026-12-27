/**
 * The event editors write an operation's or incident's working copy and publishing writes the graph (#584, #610), against the local Neo4j: the
 * endpoints' real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with `npm run test:neo4j`.
 * Refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const event     = await import('./[slug]/index.ts')
const working   = await import('./[slug]/working.ts')
const publish   = await import('./[slug]/publish.ts')
const sections  = await import('./[slug]/sections.ts')
const transport = await import('./[slug]/transport.ts')
const crew      = await import('./[slug]/crew.ts')
const kind      = await import('./[slug]/kind.ts')
const persons   = await import('../operation/[slug]/persons.ts')
const units     = await import('../operation/[slug]/units.ts')
const subs      = await import('../operation/[slug]/sub-operations.ts')
const from      = await import('../operation/[slug]/from-location.ts')
const note      = await import('../person/[slug]/operation-note/[operationSlug].ts')
const incPersons  = await import('../incident/[slug]/persons.ts')
const incParent   = await import('../incident/[slug]/in-operation.ts')
const incSubs     = await import('../incident/[slug]/sub-incidents.ts')
const incAt       = await import('../incident/[slug]/at-location.ts')
const incAtBase   = await import('../incident/[slug]/at-station.ts')
const incNote     = await import('../person/[slug]/incident-note/[incidentSlug].ts')
const { decorateNames } = await import('~/_lib/working-names.ts')
const { QUERIES } = await import('~/_queries/registry.ts')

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

const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])

async function cleanup() {
  await q(`MATCH (a:CrewAssignment)-[:ON_EVENT]->(e) WHERE e.slug STARTS WITH 'zz-test-' DETACH DELETE a`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('the event editors, against the local Neo4j', () => {
  const op = `${P}op`, child = `${P}child`, incident = `${P}incident`
  const ada = `${P}ada`, bo = `${P}bo`, unit = `${P}unit`, boat = `${P}boat`, here = `${P}here`, there = `${P}there`
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`
      CREATE (o:Operation {slug: $op, id: $op, codeName: 'Anker', date: '1944-05-01', state: 'published'})
      CREATE (:Operation {slug: $child, id: $child, codeName: 'Barn', state: 'published'})
      CREATE (:Incident {slug: $incident, id: $incident, title: 'Hendelse', state: 'published'})
      CREATE (:Person {slug: $ada, id: $ada, canonicalName: 'Ada', state: 'published'})-[:PARTICIPATED_IN {order: 1}]->(o)
      CREATE (:Person {slug: $bo, id: $bo, canonicalName: 'Bo', state: 'published'})
      CREATE (:Unit {slug: $unit, id: $unit, canonicalName: 'Enhet', state: 'published'})
      CREATE (:Transport {slug: $boat, id: $boat, canonicalName: 'Skøyta', state: 'published'})
      CREATE (o)-[:FROM]->(:Location {slug: $here, id: $here, canonicalName: 'Her', state: 'published'})
      CREATE (:Location {slug: $there, id: $there, canonicalName: 'Der', state: 'published'})`,
    { op, child, incident, ada, bo, unit, boat, here, there })
  })
  afterAll(cleanup)

  const view = async () => (await call(working.onRequestGet, 'GET', { slug: op })).body
  const seen = async () => {
    const etag = (await view()).etag as string | null
    return { 'X-Working-Operation': op, ...(etag ? { 'X-Working-Etag': etag } : {}) } as Record<string, string>
  }
  const save = async (handler: unknown, body: unknown) => call(handler, 'PATCH', { slug: op }, body, await seen())
  const saveNote = async (text: string) => call(note.onRequestPatch, 'PATCH', { slug: ada, operationSlug: op }, { sections: [{ order: 1, content: BLOCKS(text) }] }, await seen())
  const publishNow = async () => call(publish.onRequestPost, 'POST', { slug: op }, {}, await seen())
  const discard = async () => call(working.onRequestDelete, 'DELETE', { slug: op }, undefined, await seen())
  const changes = async () => ((await view()).changes as { key: string; at: string; action: string; target?: string; published: string | null }[])
  const inGraph = () => q(`
    MATCH (o:Operation {id: $op})
    RETURN o.codeName AS name, o.slug AS slug,
      [(p:Person)-[:PARTICIPATED_IN]->(o) | p.slug] AS people,
      [(u:Unit)-[:PARTICIPATED_IN]->(o) | u.slug] AS units,
      [(o)-[:RELATED_TO {kind: 'contains'}]->(c) | c.slug] AS children,
      [(o)-[:FROM]->(l) | l.slug] AS from,
      [(o)-[:USED]->(t) | t.slug] AS transport,
      [(p:Person)-[:SERVED_AS]->(:CrewAssignment)-[:ON_EVENT]->(o) | p.slug] AS crew,
      [(o)-[:HAS_CONTENT]->(d) | d.content] AS texts,
      [(:Person)-[:HAS_OPERATION_NOTE]->(n:Description)-[:ABOUT_OPERATION]->(o) | n.content] AS notes`, { op })
    .then((rows) => {
      const r = rows[0]
      for (const [k, v] of Object.entries(r)) if (Array.isArray(v)) r[k] = [...v as string[]].sort()
      return r
    })

  it('saving the lists as they are changes nothing', async () => {
    expect((await save(persons.onRequestPatch, { persons: [{ personSlug: ada }] })).status).toBe(200)
    expect((await save(from.onRequestPatch, { locationSlug: here })).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('a save leaves the graph as it was, and the editor sees each change marked', async () => {
    const before = await inGraph()
    expect((await save(event.onRequestPatch, { name: 'Ny Anker' })).body).toMatchObject({ ok: true, name: 'Ny Anker', date: '1944-05-01', slug: op })
    expect((await save(sections.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('utkast') }] })).status).toBe(200)
    expect((await save(units.onRequestPatch, { units: [{ unitSlug: unit }] })).status).toBe(200)
    expect((await save(subs.onRequestPatch, { children: [{ operationSlug: child }] })).status).toBe(200)
    expect((await save(from.onRequestPatch, { locationSlug: there })).status).toBe(200)
    expect((await save(transport.onRequestPatch, { transport: [{ transportSlug: boat }] })).status).toBe(200)
    const saved = await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ personSlug: bo }] })
    expect(saved.status).toBe(200)
    expect(saved.body.ids).toHaveLength(1)
    expect((await saveNote('notat')).status).toBe(200)
    expect(await inGraph()).toEqual(before)

    // «people add» of Ada is her note: she was among the people already.
    expect((await changes()).map(c => `${c.at} ${c.action} ${c.target ?? ''}`).sort()).toEqual([
      'description add ', 'field change codeName', `fromLocation add ${there}`, `fromLocation remove ${here}`, `people add ${ada}`,
      `people add ${bo}`, `subOperations add ${child}`, `transport add ${boat}`, `transport change ${boat}`, `units add ${unit}`,
    ].sort())
    const v = await view()
    expect(v.crew).toMatchObject({ [boat]: [{ personSlug: bo, personName: 'Bo' }] })
    expect(v.notes).toMatchObject([{ list: 'people', key: ada }])
  })

  it('the list of units and the list of people are kept apart', async () => {
    expect((await save(units.onRequestPatch, { units: [] })).status).toBe(200)
    expect((await changes()).filter(c => c.at === 'people').map(c => c.target)).toContain(bo)
    expect((await save(units.onRequestPatch, { units: [{ unitSlug: unit }] })).status).toBe(200)
  })

  it('the kind cannot be changed while edits wait', async () => {
    const out = await call(kind.onRequestPatch, 'PATCH', { slug: op }, { kind: 'incident', force: true })
    expect(out.status).toBe(409)
    expect(await q(`MATCH (o:Operation {slug: $op}) RETURN o.slug AS slug`, { op })).toHaveLength(1)
  })

  it('a list names the operation by its copy and marks it', async () => {
    const rows: Record<string, unknown>[] = [{ slug: op, title: 'Anker' }]
    await decorateNames(env, WORKING as never, rows, { kind: 'event', slug: 'slug', name: 'title' })
    expect(rows).toEqual([{ slug: op, title: 'Ny Anker', changed: true }])
  })

  it('publish gives the graph the whole copy', async () => {
    const out = await publishNow()
    expect(out.body).toMatchObject({ ok: true })
    expect(await inGraph()).toEqual({
      name: 'Ny Anker', slug: op, people: [ada, bo].sort(), units: [unit], children: [child], from: [there],
      transport: [boat], crew: [bo], texts: [BLOCKS('utkast')], notes: [BLOCKS('notat')],
    })
    expect((await view()).pending).toBe(false)
  })

  it('taking a person off drops their waiting crew place, and publishing takes both', async () => {
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [] })).status).toBe(200)
    expect((await changes()).map(c => c.at)).toEqual(['transport'])
    expect((await save(persons.onRequestPatch, { persons: [{ personSlug: ada }] })).status).toBe(200)
    expect((await publishNow()).body).toMatchObject({ ok: true })
    expect(await inGraph()).toMatchObject({ people: [ada], crew: [] })
  })

  it('publish refuses when the crew has changed under the copy, and discard drops it', async () => {
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ personSlug: ada }] })).status).toBe(200)
    await q(`
      MATCH (p:Person {slug: $bo}), (o:Operation {slug: $op}), (t:Transport {slug: $boat})
      CREATE (p)-[:SERVED_AS]->(a:CrewAssignment {id: $id})-[:ON_EVENT]->(o), (a)-[:ABOARD]->(t), (p)-[:PARTICIPATED_IN]->(o)`,
    { bo, op, boat, id: `${P}other` })
    const refused = await publishNow()
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect((await discard()).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('undoing an added person takes their waiting crew place too', async () => {
    const cid = `${P}cid`
    await q(`CREATE (:Person {slug: $cid, id: $cid, canonicalName: 'Cid', state: 'published'})`, { cid })
    await q(`MATCH (a:CrewAssignment)-[:ON_EVENT]->(:Operation {id: $op}) DETACH DELETE a`, { op })
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ personSlug: cid }] })).status).toBe(200)
    const added = (await changes()).find(c => c.at === 'people' && c.target === cid)!
    expect((await call(working.onRequestDelete, 'DELETE', { slug: op }, undefined, await seen(), `https://x.example/?change=${encodeURIComponent(added.key)}`)).status).toBe(200)
    // The crew is as published again, so nothing of it waits.
    expect((await view()).pending).toBe(false)
  })

  it('someone taken off is not put back by the next save of a crew they were in', async () => {
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ personSlug: ada }] })).status).toBe(200)
    expect((await publishNow()).body).toMatchObject({ ok: true })
    const [row] = await q<{ id: string }>(`MATCH (:Person {slug: $ada})-[:SERVED_AS]->(a)-[:ON_EVENT]->(:Operation {id: $op}) RETURN a.id AS id`, { ada, op })
    expect((await save(persons.onRequestPatch, { persons: [{ personSlug: bo }] })).status).toBe(200)
    // The transport editor sends every crew again, as it was read.
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ id: row.id, personSlug: ada }] })).status).toBe(200)
    expect((await changes()).map(c => `${c.at} ${c.action} ${c.target}`)).toEqual([`people remove ${ada}`])
    expect((await publishNow()).body).toMatchObject({ ok: true })
    expect(await inGraph()).toMatchObject({ people: [bo], crew: [] })
  })

  it("a section's citations and source are read with it, so saving them again changes nothing", async () => {
    await q(`
      MATCH (:Operation {id: $op})-[:HAS_CONTENT]->(d:Description)
      CREATE (s:Source {id: $id, title: 'Kilde', state: 'published'})
      CREATE (d)-[:CITES {inline: false}]->(s), (d)-[:SOURCED_FROM]->(s)`, { op, id: `${P}source` })
    const read = QUERIES.get('event.operationSections')!
    const [section] = await q<{ order: number; content: string; citations: { inline: boolean; sourceId: string }[]; sourcedFrom: { id: string } }>(
      read.cypher, { slug: op, drafts: true })
    expect(section.citations).toMatchObject([{ sourceId: `${P}source` }])
    expect((await save(sections.onRequestPatch, { sections: [{
      order: Number(section.order), content: section.content, sourcedFromId: section.sourcedFrom.id,
      citations: section.citations.map(c => ({ inline: c.inline, sourceId: c.sourceId })),
    }] })).status).toBe(200)
    expect((await view()).pending).toBe(false)
    await q(`MATCH (s:Source {id: $id}) DETACH DELETE s`, { id: `${P}source` })
  })

  it('undoing either half of a moved place takes both, so the slot never gets two', async () => {
    for (const action of ['add', 'remove']) {
      expect((await save(from.onRequestPatch, { locationSlug: here })).status).toBe(200)
      const half = (await changes()).find(c => c.at === 'fromLocation' && c.action === action)!
      expect((await call(working.onRequestDelete, 'DELETE', { slug: op }, undefined, await seen(), `https://x.example/?change=${encodeURIComponent(half.key)}`)).status).toBe(200)
      expect((await view()).pending).toBe(false)
    }
  })

  it('a new address waits for publishing', async () => {
    expect((await save(event.onRequestPatch, { slug: `${op}-ny` })).body).toMatchObject({ slug: op })
    expect(await q(`MATCH (o:Operation {slug: $op}) RETURN o.slug AS slug`, { op })).toHaveLength(1)
    expect((await publishNow()).body).toMatchObject({ slug: `${op}-ny` })
  })
})

describe.skipIf(!ENABLED)('the incident editors, against the local Neo4j', () => {
  const inc = `${P}inc`, sub = `${P}sub`, op = `${P}parent`, op2 = `${P}parent2`
  const ada = `${P}inc-ada`, boat = `${P}inc-boat`, here = `${P}inc-here`, there = `${P}inc-there`, base = `${P}inc-base`
  beforeAll(async () => {
    await q(`
      CREATE (i:Incident {slug: $inc, id: $inc, title: 'Arrest', date: '1944-05-01', state: 'published'})
      CREATE (:Incident {slug: $sub, id: $sub, title: 'Forhør', date: '1944-05-02', state: 'published'})
      CREATE (:Operation {slug: $op, id: $op, codeName: 'Gammel', state: 'published'})-[:RELATED_TO {kind: 'contains'}]->(i)
      CREATE (:Operation {slug: $op2, id: $op2, codeName: 'Ny', state: 'published'})
      CREATE (:Person {slug: $ada, id: $ada, canonicalName: 'Ada', state: 'published'})
      CREATE (:Transport {slug: $boat, id: $boat, canonicalName: 'Skøyta', state: 'published'})
      CREATE (i)-[:AT]->(:Location {slug: $here, id: $here, canonicalName: 'Her', state: 'published'})
      CREATE (:Location {slug: $there, id: $there, canonicalName: 'Der', state: 'published'})
      CREATE (:Station {slug: $base, id: $base, canonicalName: 'Basen', state: 'published'})`,
    { inc, sub, op, op2, ada, boat, here, there, base })
  })
  afterAll(cleanup)

  const view = async () => (await call(working.onRequestGet, 'GET', { slug: inc })).body
  const seen = async () => {
    const etag = (await view()).etag as string | null
    return { 'X-Working-Operation': inc, ...(etag ? { 'X-Working-Etag': etag } : {}) } as Record<string, string>
  }
  const save = async (handler: unknown, body: unknown) => call(handler, 'PATCH', { slug: inc }, body, await seen())
  const publishNow = async () => call(publish.onRequestPost, 'POST', { slug: inc }, {}, await seen())
  const changes = async () => ((await view()).changes as { key: string; at: string; action: string; target?: string }[])
  const undo = async (key: string) => call(working.onRequestDelete, 'DELETE', { slug: inc }, undefined, await seen(), `https://x.example/?change=${encodeURIComponent(key)}`)
  const inGraph = () => q(`
    MATCH (i:Incident {id: $inc})
    RETURN i.title AS name,
      [(p:Person)-[:INVOLVED_IN]->(i) | p.slug] AS people,
      [(o:Operation)-[:RELATED_TO]->(i) | o.slug] AS parent,
      [(i)-[:RELATED_TO]->(c:Incident) | c.slug] AS children,
      [(i)-[:AT]->(l) | l.slug] AS at,
      [(i)-[:AT_STATION]->(s) | s.slug] AS base,
      [(i)-[:USED]->(t) | t.slug] AS transport,
      [(p:Person)-[:SERVED_AS]->(:CrewAssignment)-[:ON_EVENT]->(i) | p.slug] AS crew,
      [(i)-[:HAS_CONTENT]->(d) | d.content] AS texts,
      [(:Person)-[:HAS_INCIDENT_NOTE]->(n:Description)-[:ABOUT_INCIDENT]->(i) | n.content] AS notes`, { inc }).then(r => r[0])

  it('a save leaves the graph as it was, and the editor sees each change marked', async () => {
    const before = await inGraph()
    expect((await save(event.onRequestPatch, { name: 'Ny arrest' })).body).toMatchObject({ ok: true, kind: 'incident', name: 'Ny arrest' })
    expect((await save(sections.onRequestPatch, { sections: [{ order: 1, content: BLOCKS('utkast') }] })).status).toBe(200)
    expect((await save(incParent.onRequestPatch, { operationSlug: op2 })).status).toBe(200)
    expect((await save(incSubs.onRequestPatch, { children: [{ incidentSlug: sub }] })).status).toBe(200)
    expect((await save(incAt.onRequestPatch, { locationSlug: there })).status).toBe(200)
    expect((await save(incAtBase.onRequestPatch, { stationSlug: base })).status).toBe(200)
    expect((await save(incPersons.onRequestPatch, { persons: [{ personSlug: ada }] })).status).toBe(200)
    expect((await save(transport.onRequestPatch, { transport: [{ transportSlug: boat }] })).status).toBe(200)
    expect((await save(crew.onRequestPatch, { transportSlug: boat, crew: [{ personSlug: ada }] })).status).toBe(200)
    expect((await call(incNote.onRequestPatch, 'PATCH', { slug: ada, incidentSlug: inc }, { sections: [{ order: 1, content: BLOCKS('notat') }] }, await seen())).status).toBe(200)
    expect(await inGraph()).toEqual(before)

    expect((await changes()).map(c => `${c.at} ${c.action} ${c.target ?? ''}`).sort()).toEqual([
      'description add ', 'field change title', `atLocation add ${there}`, `atLocation remove ${here}`, `atStation add ${base}`,
      `inOperation add ${op2}`, `inOperation remove ${op}`, `people add ${ada}`, `people add ${ada}`, `subIncidents add ${sub}`,
      `transport add ${boat}`, `transport change ${boat}`,
    ].sort())
    expect(await view()).toMatchObject({ notes: [{ list: 'people', key: ada }], crew: { [boat]: [{ personSlug: ada }] } })
  })

  it('a list names the incident by its copy, keeping the date it is shown with', async () => {
    const rows: Record<string, unknown>[] = [{ slug: inc, name: 'Arrest · 1944-05-01', date: '1944-05-01' }]
    await decorateNames(env, WORKING as never, rows, { kind: 'event', slug: 'slug', name: 'name', date: 'date' })
    expect(rows).toMatchObject([{ name: 'Ny arrest · 1944-05-01', changed: true }])
  })

  it('the kind cannot be changed while edits wait', async () => {
    expect((await call(kind.onRequestPatch, 'PATCH', { slug: inc }, { kind: 'operation' })).status).toBe(409)
    expect(await q(`MATCH (i:Incident {slug: $inc}) RETURN i.slug AS slug`, { inc })).toHaveLength(1)
  })

  it("an operation's endpoints do not take an incident", async () => {
    expect((await save(persons.onRequestPatch, { persons: [] })).status).toBe(404)
  })

  it('undoing either half of a moved parent takes both, and leaves the sub-incidents', async () => {
    const half = (await changes()).find(c => c.at === 'inOperation' && c.action === 'add')!
    expect((await undo(half.key)).status).toBe(200)
    const left = (await changes()).map(c => c.at)
    expect(left).not.toContain('inOperation')
    expect(left).toContain('subIncidents')
    expect((await save(incParent.onRequestPatch, { operationSlug: op2 })).status).toBe(200)
  })

  it('publish gives the graph the whole copy', async () => {
    expect((await publishNow()).body).toMatchObject({ ok: true })
    expect(await inGraph()).toEqual({
      name: 'Ny arrest', people: [ada], parent: [op2], children: [sub], at: [there], base: [base],
      transport: [boat], crew: [ada], texts: [BLOCKS('utkast')], notes: [BLOCKS('notat')],
    })
    expect((await view()).pending).toBe(false)
  })

  it('taking a person off takes their crew place, and discard brings both back', async () => {
    expect((await save(incPersons.onRequestPatch, { persons: [] })).status).toBe(200)
    expect((await call(working.onRequestDelete, 'DELETE', { slug: inc }, undefined, await seen())).status).toBe(200)
    expect((await view()).pending).toBe(false)
    expect((await save(incPersons.onRequestPatch, { persons: [] })).status).toBe(200)
    expect((await publishNow()).body).toMatchObject({ ok: true })
    expect(await inGraph()).toMatchObject({ people: [], crew: [] })
  })

  it('a new address waits for publishing', async () => {
    expect((await save(event.onRequestPatch, { slug: `${inc}-ny` })).body).toMatchObject({ slug: inc })
    expect((await publishNow()).body).toMatchObject({ slug: `${inc}-ny` })
  })
})
