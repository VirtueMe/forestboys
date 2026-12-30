/**
 * The transport and equipment editors write the working copy and publishing writes the graph (#626), against the local
 * Neo4j: the endpoints' real Cypher, a store in memory for R2, only the admin check stood in for. Opt in with
 * `npm run test:neo4j`. Refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const { decorateNames }   = await import('~/_lib/working-names.ts')
const { pickerQueries }   = await import('~/_queries/picker.ts')
const { registreQueries } = await import('~/_queries/registre.ts')

const crew   = await import('./transport/[slug]/crew.ts')
const paired = await import('./equipment/[slug]/paired.ts')

const { checkRoles } = await import('~/_lib/event-crew.ts')
const { savedKind }  = await import('~/_lib/entity-working.ts')

const ENDPOINTS = {
  transport: {
    label:    'Transport',
    index:    await import('./transport/[slug]/index.ts'),
    sections: await import('./transport/[slug]/sections.ts'),
    working:  await import('./transport/[slug]/working.ts'),
    publish:  await import('./transport/[slug]/publish.ts'),
    fields:   { name: 'Nytt navn', unit: 'Skvadron 138' },
    saved:    { name: 'Nytt navn', unit: 'Skvadron 138' },
    graph:    { canonicalName: 'Nytt navn', field: 'Skvadron 138' },
    field:    'unit',
  },
  equipment: {
    label:    'EquipmentType',
    index:    await import('./equipment/[slug]/index.ts'),
    sections: await import('./equipment/[slug]/sections.ts'),
    working:  await import('./equipment/[slug]/working.ts'),
    publish:  await import('./equipment/[slug]/publish.ts'),
    fields:   { canonicalName: 'Nytt navn', type: 'radio' },
    saved:    { canonicalName: 'Nytt navn', type: 'radio' },
    graph:    { canonicalName: 'Nytt navn', field: 'radio' },
    field:    'type',
  },
}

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
  await q(`MATCH (n)-[:HAS_CONTENT]->(d:Description) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'k', children: [{ _type: 'span', _key: 's', text }] }])

for (const [kind, k] of Object.entries(ENDPOINTS)) {
  describe.skipIf(!ENABLED)(`the ${kind} editors, against the local Neo4j`, () => {
    const slug = `${P}${kind}`
    beforeAll(async () => {
      const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
      if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
      await cleanup()
      await q(`CREATE (:${k.label} {slug: $slug, id: $slug, canonicalName: 'Gammelt', state: 'published'})`, { slug })
    })
    afterAll(cleanup)

    const view = async (of = slug) => (await call(k.working.onRequestGet, 'GET', { slug: of })).body
    const seen = async (of = slug) => {
      const etag = (await view(of)).etag as string | null
      return (etag ? { 'X-Working-Etag': etag } : {}) as Record<string, string>
    }
    const inGraph = (of = slug) => q<{ canonicalName: string | null; field: string | null; state: string; texts: string[] }>(`
      MATCH (n:${k.label} {slug: $of})
      RETURN n.canonicalName AS canonicalName, n.${k.field} AS field, n.state AS state,
             [(n)-[:HAS_CONTENT]->(d:Description) | d.content] AS texts`, { of }).then(r => r[0])

    it('a save leaves the graph as it was, and the editor sees each change marked', async () => {
      const before = await inGraph()
      const out = await call(k.index.onRequestPatch, 'PATCH', { slug }, k.fields, await seen())
      expect(out.body).toMatchObject({ ok: true, ...k.saved })
      expect((await call(k.sections.onRequestPatch, 'PATCH', { slug }, { sections: [{ order: 1, content: BLOCKS('utkast') }] }, await seen())).status).toBe(200)
      expect(await inGraph()).toEqual(before)
      expect(((await view()).changes as { at: string }[]).map(c => c.at).sort()).toEqual(['description', 'field', 'field'])
    })

    it('publish gives the graph the fields and the text', async () => {
      expect((await call(k.publish.onRequestPost, 'POST', { slug }, {}, await seen())).body).toMatchObject({ ok: true })
      expect(await inGraph()).toEqual({ ...k.graph, state: 'published', texts: [BLOCKS('utkast')] })
      expect((await view()).pending).toBe(false)
    })

    it('publish refuses when the page has changed under the copy', async () => {
      expect((await call(k.index.onRequestPatch, 'PATCH', { slug }, { [kind === 'transport' ? 'name' : 'canonicalName']: 'Mitt' }, await seen())).status).toBe(200)
      await q(`MATCH (n:${k.label} {slug: $slug}) SET n.canonicalName = 'Annet'`, { slug })
      const refused = await call(k.publish.onRequestPost, 'POST', { slug }, {}, await seen())
      expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
      expect((await call(k.working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
    })

    it('a new page is a draft with no name in the graph until it is published', async () => {
      const made = `${slug}-ny`
      const created = await call(k.index.onRequestPost, 'POST', { slug: 'new' }, { slug: made, canonicalName: 'Ny side' })
      expect(created.status).toBe(200)
      // The page saves the description right after, on the version the create answered with.
      const first = await call(k.sections.onRequestPatch, 'PATCH', { slug: made }, { sections: [{ order: 1, content: BLOCKS('ny') }] },
        { 'X-Working-Etag': created.body.etag as string })
      expect(first.status).toBe(200)

      // The pickers and the register name it by its copy.
      for (const query of [pickerQueries[`picker.${kind}`], registreQueries[`registre.${kind}`]]) {
        const rows: Record<string, unknown>[] = [{ slug: made, name: null }]
        for (const names of [query.workingNames!].flat()) await decorateNames(env, WORKING as never, rows, names)
        expect(rows[0].name).toBe('Ny side')
      }
      expect(await inGraph(made)).toMatchObject({ canonicalName: null, state: 'draft' })
      expect((await view(made))).toMatchObject({ pending: true, stub: true, props: { canonicalName: { to: 'Ny side' } } })
      expect((await call(k.publish.onRequestPost, 'POST', { slug: made }, {}, await seen(made))).status).toBe(200)
      expect(await inGraph(made)).toMatchObject({ canonicalName: 'Ny side', state: 'published' })
    })
  })
}

describe.skipIf(!ENABLED)('the crew of a transport, against the local Neo4j', () => {
  const slug = `${P}crewed`, ola = `${P}ola`, kari = `${P}kari`, skipper = `${P}skipper`, pilot = `${P}pilot`
  const { index, working, publish } = ENDPOINTS.transport
  beforeAll(async () => {
    await cleanup()
    await q(`
      CREATE (t:Transport {slug: $slug, id: $slug, canonicalName: 'Båt', kind: 'aircraft', state: 'published'})
      CREATE (:Person {slug: $ola, id: $ola, canonicalName: 'Ola', state: 'published'})-[:CREW_OF {state: 'candidate', sourceRef: 'import'}]->(t)
      CREATE (:Person {slug: $kari, id: $kari, canonicalName: 'Kari', state: 'published'})
      CREATE (:Role {key: $skipper, name: 'skipper', scopes: ['crew'], kinds: ['vessel']})
      CREATE (:Role {key: $pilot, name: 'pilot', scopes: ['crew'], kinds: ['aircraft']})`, { slug, ola, kari, skipper, pilot })
  })
  afterAll(async () => {
    await q(`MATCH (r:Role) WHERE r.key STARTS WITH 'zz-test-' DETACH DELETE r`)
    await cleanup()
  })

  const view = async () => (await call(working.onRequestGet, 'GET', { slug })).body
  const seen = async () => {
    const etag = (await view()).etag as string | null
    return (etag ? { 'X-Working-Etag': etag } : {}) as Record<string, string>
  }
  const save = async (list: unknown[]) => call(crew.onRequestPatch, 'PATCH', { slug }, { crew: list }, await seen())
  const links = () => q<{ id: string | null; person: string; role: string | null; from: string | null; state: string; sourceRef: string }>(`
    MATCH (p:Person)-[r:CREW_OF]->(:Transport {slug: $slug})
    RETURN r.id AS id, p.slug AS person, r.role AS role, r.startDate AS from, r.state AS state, r.sourceRef AS sourceRef
    ORDER BY person, from`, { slug })
  /** The id the page has for the link that has none: what `relation.transportCrew` reads. */
  const elementKey = () => q<{ key: string }>(`MATCH (:Person {slug: $ola})-[r:CREW_OF]->() RETURN elementId(r) AS key`, { ola }).then(r => r[0].key)

  it('sending the published crew changes nothing', async () => {
    expect((await save([{ id: await elementKey(), personSlug: ola }])).status).toBe(200)
    expect((await view()).pending).toBe(false)
  })

  it('refuses a role that does not fit the saved kind, an unknown person and a bad period', async () => {
    expect((await save([{ personSlug: kari, role: skipper }])).body.error).toBe('Rollen «skipper» passer ikke for fly')
    expect((await call(index.onRequestPatch, 'PATCH', { slug }, { kind: 'vessel' }, await seen())).status).toBe(200)
    expect((await save([{ personSlug: kari, role: pilot }])).body.error).toBe('Rollen «pilot» passer ikke for fartøy')
    expect((await save([{ personSlug: `${P}nobody` }])).status).toBe(400)
    expect((await save([{ personSlug: kari, startDate: '1944', endDate: '1943' }])).status).toBe(400)
  })

  it('a link without an id is changed in place and gets one, and two stints of one person are kept', async () => {
    const before = await links()
    const out = await save([
      { id: await elementKey(), personSlug: ola, startDate: '1942' },
      { personSlug: kari, role: skipper, startDate: '1943' },
      { personSlug: kari, startDate: '1944' },
    ])
    expect(out.status).toBe(200)
    expect(await links()).toEqual(before)
    expect(((await view()).links as { list: string }[]).map(l => l.list)).toEqual(['crew', 'crew', 'crew'])

    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).body).toMatchObject({ ok: true })
    const after = await links()
    expect(after.map(l => [l.person, l.role, l.from, l.state, l.sourceRef])).toEqual([
      [kari, skipper, '1943', 'verified', 'admin-edit'],
      [kari, null, '1944', 'verified', 'admin-edit'],
      [ola, null, '1942', 'verified', 'import'],
    ])
    expect(after.every(l => l.id && !l.id.includes(':'))).toBe(true)
  })

  it('a stint taken off is removed on publish, the other stays', async () => {
    const [first, , third] = await links()
    expect((await save([{ id: first.id, personSlug: kari, role: skipper, startDate: '1943' }, { id: third.id, personSlug: ola, startDate: '1942' }])).status).toBe(200)
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).status).toBe(200)
    expect((await links()).map(l => [l.person, l.from])).toEqual([[kari, '1943'], [ola, '1942']])
  })

  it('a row given to another person is a new link, with nothing of the old one', async () => {
    await q(`MATCH (:Person {slug: $kari})-[r:CREW_OF]->() SET r.sourceRef = 'kari-source'`, { kari })
    const [first] = await links()
    const out = await save([{ id: first.id, personSlug: ola, role: skipper, startDate: '1943' }])
    expect((out.body.ids as string[])[0]).not.toBe(first.id)
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).status).toBe(200)
    expect((await links()).map(l => [l.person, l.sourceRef])).toEqual([[ola, 'admin-edit']])
    const [moved] = await links()
    expect((await save([{ id: moved.id, personSlug: kari, role: skipper, startDate: '1943' }])).status).toBe(200)
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).status).toBe(200)
  })

  it('publish refuses a role once the kind it was saved against is taken back', async () => {
    expect((await call(index.onRequestPatch, 'PATCH', { slug }, { kind: 'aircraft' }, await seen())).status).toBe(200)
    const [first] = await links()
    // The skipper's role goes: it does not fit the aircraft the page now says it is.
    expect((await save([{ id: first.id, personSlug: kari, startDate: '1943' }, { personSlug: ola, role: pilot }])).status).toBe(200)
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen(), `https://x.example/?change=prop%3Akind`)).status).toBe(200)
    const refused = await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())
    expect([refused.status, refused.body.code]).toEqual([409, 'role'])
    expect((await links()).map(l => l.person)).toEqual([kari])
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
  })

  it('an event checks a role against the kind saved and not yet published', async () => {
    expect((await call(index.onRequestPatch, 'PATCH', { slug }, { kind: 'aircraft' }, await seen())).status).toBe(200)
    expect(await checkRoles(env, slug, [{ role: pilot }], await savedKind(env, WORKING as never, slug))).toBeNull()
    expect(await checkRoles(env, slug, [{ role: skipper }], await savedKind(env, WORKING as never, slug))).toBe('Rollen «skipper» passer ikke for fly')
    expect((await call(working.onRequestDelete, 'DELETE', { slug }, undefined, await seen())).status).toBe(200)
  })

  it('a link without an id can be taken off', async () => {
    await q(`MATCH (:Person {slug: $kari})-[r:CREW_OF]->() REMOVE r.id`, { kari })
    expect((await save([])).status).toBe(200)
    expect((await call(publish.onRequestPost, 'POST', { slug }, {}, await seen())).status).toBe(200)
    expect(await links()).toEqual([])
  })

})

describe.skipIf(!ENABLED)('the pairing of equipment, against the local Neo4j', () => {
  const eureka = `${P}eureka`, rebecca = `${P}rebecca`, sphone = `${P}sphone`
  const { working, publish } = ENDPOINTS.equipment
  beforeAll(async () => {
    await cleanup()
    await q(`
      CREATE (:EquipmentType {slug: $eureka, id: $eureka, canonicalName: 'Eureka', state: 'published'})
      CREATE (:EquipmentType {slug: $rebecca, id: $rebecca, canonicalName: 'Rebecca', state: 'published'})
      CREATE (:EquipmentType {slug: $sphone, id: $sphone, canonicalName: 'S-phone', state: 'published'})`, { eureka, rebecca, sphone })
  })
  afterAll(cleanup)

  const view = async (slug: string) => (await call(working.onRequestGet, 'GET', { slug })).body
  const seen = async (slug: string) => {
    const etag = (await view(slug)).etag as string | null
    return (etag ? { 'X-Working-Etag': etag } : {}) as Record<string, string>
  }
  const save = async (slug: string, others: string[]) =>
    call(paired.onRequestPatch, 'PATCH', { slug }, { paired: others.map(equipmentSlug => ({ equipmentSlug })) }, await seen(slug))
  const published = async (slug: string) => call(publish.onRequestPost, 'POST', { slug }, {}, await seen(slug))
  const pairs = () => q<{ from: string; to: string }>(`
    MATCH (a:EquipmentType)-[:PAIRED_WITH]->(b:EquipmentType) WHERE a.slug STARTS WITH $p
    RETURN a.slug AS from, b.slug AS to ORDER BY from, to`, { p: P })

  it('waits in the page it was made on, then shows from both ends', async () => {
    expect((await save(eureka, [rebecca, eureka, `${P}nothing`])).status).toBe(200)
    expect(await pairs()).toEqual([])
    expect((await view(eureka)).links).toMatchObject([{ list: 'paired', action: 'add', targetSlug: rebecca, targetName: 'Rebecca' }])
    expect((await view(rebecca)).pending).toBe(false)

    expect((await published(eureka)).body).toMatchObject({ ok: true })
    expect(await pairs()).toEqual([{ from: eureka, to: rebecca }])
    expect((await save(rebecca, [eureka])).status).toBe(200)
    expect((await view(rebecca)).pending).toBe(false)
  })

  it('made from both sides, is stored once', async () => {
    expect((await save(eureka, [rebecca, sphone])).status).toBe(200)
    expect((await save(sphone, [eureka])).status).toBe(200)
    expect((await published(sphone)).status).toBe(200)
    const refused = await published(eureka)
    expect([refused.status, refused.body.code]).toEqual([409, 'drift'])
    expect(await pairs()).toEqual([{ from: eureka, to: rebecca }, { from: sphone, to: eureka }])
    expect((await call(working.onRequestDelete, 'DELETE', { slug: eureka }, undefined, await seen(eureka))).status).toBe(200)
  })

  it('is removed from the end it was not stored from', async () => {
    expect((await save(rebecca, [])).status).toBe(200)
    expect((await published(rebecca)).status).toBe(200)
    expect(await pairs()).toEqual([{ from: sphone, to: eureka }])
  })
})
