/**
 * The scalar and section editors of every kind but person write through the entity facade (#198), against the local Neo4j: the
 * endpoints' real Cypher, only the admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other neo4j tests it
 * refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed afterwards.
 * (The person editor has its own file: person/person-editor.neo4j.test.ts.)
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const unit         = await import('./unit/[slug]/index.ts')
const organization = await import('./organization/[slug]/index.ts')
const orgSec       = await import('./organization/[slug]/sections.ts')
const station      = await import('./station/[slug]/index.ts')
const transport    = await import('./transport/[slug]/index.ts')
const transportSec = await import('./transport/[slug]/sections.ts')
const location     = await import('./location/[slug]/index.ts')
const equipment    = await import('./equipment/[slug]/index.ts')
const equipmentSec = await import('./equipment/[slug]/sections.ts')
const outline      = await import('./outline/[slug]/index.ts')
const outlineSec   = await import('./outline/[slug]/sections.ts')
const event        = await import('./event/index.ts')
const eventPatch   = await import('./event/[slug]/index.ts')
const eventSec     = await import('./event/[slug]/sections.ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const RUN = Math.random().toString(36).slice(2, 8)
const q = <T = Record<string, unknown>>(c: string, p: Record<string, unknown> = {}) => runCypher<T>(env, c, p)

type Handler = (c: never) => Promise<Response>
const call = async (handler: unknown, method: string, params: Record<string, string>, body: unknown) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: JSON.stringify(body) }),
    env: { SESSION_SECRET: 's', ...env }, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}
const changes = (entityId: string) => q<{ c: Record<string, unknown> }>(
  `MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id: entityId }).then(r => r.map(x => x.c))
const secs = (n: number) => ({ sections: Array.from({ length: n }, (_, i) => ({ order: i + 1, content: '[]' })) })

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

interface Kind {
  name: string; label: string
  create: unknown; createBody: (slug: string) => unknown
  patch: unknown; patchBody: Record<string, unknown>; patchedName: string
  sections: unknown
}
const KINDS: Kind[] = [
  // A unit's editors save to the working copy (#583): unit/unit-editor.neo4j.test.ts. Only its create writes the graph.
  { name: 'unit',         label: 'Unit',          create: unit.onRequestPost,         createBody: slug => ({ slug, canonicalName: 'A' }), patch: null,                        patchBody: {},                          patchedName: '',              sections: null },
  { name: 'organization', label: 'Organization',  create: organization.onRequestPost, createBody: slug => ({ slug, name: 'A' }),          patch: organization.onRequestPatch, patchBody: { name: 'B', country: 'NO' },  patchedName: 'country',       sections: orgSec.onRequestPatch },
  // A station's editors save to the working copy (#585): place-editors.neo4j.test.ts. Only its create writes the graph.
  { name: 'station',      label: 'Station',       create: station.onRequestPost,      createBody: slug => ({ slug, canonicalName: 'A' }), patch: null,                        patchBody: {},                          patchedName: '',              sections: null },
  { name: 'transport',    label: 'Transport',     create: transport.onRequestPost,    createBody: slug => ({ slug, canonicalName: 'A' }), patch: transport.onRequestPatch,    patchBody: { name: 'B', unit: 'x' },      patchedName: 'unit',          sections: transportSec.onRequestPatch },
  // A location's editors save to the working copy (#585): place-editors.neo4j.test.ts. Only its create writes the graph.
  { name: 'location',     label: 'Location',      create: location.onRequestPost,     createBody: slug => ({ slug, canonicalName: 'A' }), patch: null,                        patchBody: {},                          patchedName: '',              sections: null },
  { name: 'equipment',    label: 'EquipmentType', create: equipment.onRequestPost,    createBody: slug => ({ slug, canonicalName: 'A' }), patch: equipment.onRequestPatch,    patchBody: { canonicalName: 'B', type: 'radio' }, patchedName: 'type', sections: equipmentSec.onRequestPatch },
  { name: 'outline',      label: 'Outline',       create: outline.onRequestPost,      createBody: slug => ({ slug, canonicalName: 'A' }), patch: null,                        patchBody: {},                          patchedName: '',              sections: outlineSec.onRequestPatch },
]

describe.skipIf(!ENABLED)('the editors of every kind write through the entity facade, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  afterAll(cleanup)

  for (const k of KINDS) {
    it(`${k.name}: create, patch, sections and a missing entity`, async () => {
      const slug = `zz-test-${RUN}-${k.name}`
      const id = `${k.label}:${slug}`
      expect((await call(k.create, 'POST', { slug: 'new' }, k.createBody(slug))).status).toBe(200)
      expect((await call(k.create, 'POST', { slug: 'new' }, k.createBody(slug))).status).toBe(409)
      expect(await changes(id)).toHaveLength(1)
      expect((await changes(id))[0]).toMatchObject({ action: 'created', via: 'editor', kind: k.label })

      if (k.patch) {
        expect((await call(k.patch, 'PATCH', { slug }, k.patchBody)).status).toBe(200)
        const log = await changes(id)
        expect(log).toHaveLength(2)
        expect(log[1]).toMatchObject({ action: 'edited' })
        expect(log[1].summary as string[]).toContain(k.patchedName)
        await call(k.patch, 'PATCH', { slug }, k.patchBody)                       // the same again: nothing changed
        expect(await changes(id)).toHaveLength(2)
        expect((await call(k.patch, 'PATCH', { slug: `${slug}-none` }, k.patchBody)).status).toBe(404)
      }

      if (!k.sections) return
      const before = (await changes(id)).length
      expect((await call(k.sections, 'PATCH', { slug }, secs(2))).body).toMatchObject({ ok: true, count: 2 })
      expect((await call(k.sections, 'PATCH', { slug }, secs(1))).body).toMatchObject({ ok: true, count: 1 })
      const [d] = await q<{ n: number }>(`MATCH (:${k.label} {slug: $s})-[:HAS_CONTENT]->(d:Description) RETURN count(d) AS n`, { s: slug })
      expect(Number(d.n)).toBe(1)
      expect((await changes(id)).slice(before).map(c => c.summary)).toEqual([['sections'], ['sections']])
      expect((await call(k.sections, 'PATCH', { slug: `${slug}-none` }, secs(1))).status).toBe(404)
    })
  }

  it('event: create with its first links, patch, sections', async () => {
    const person = `zz-test-${RUN}-ev-person`
    await q(`CREATE (:Person {slug: $p, state: 'published'})`, { p: person })
    const slug = `zz-test-${RUN}-ev`
    const id = `Operation:${slug}`
    const made = await call(event.onRequestPost, 'POST', {}, { kind: 'operation', slug, name: 'Op', forPerson: person })
    expect(made.status).toBe(200)
    expect((await changes(id))[0]).toMatchObject({ action: 'created', kind: 'Operation' })
    expect((await changes(id))[0].summary as string[]).toContain('edge:PARTICIPATED_IN')
    const [e] = await q<{ n: number }>(`MATCH (:Person {slug: $p})-[:PARTICIPATED_IN]->(:Operation {slug: $s}) RETURN count(*) AS n`, { p: person, s: slug })
    expect(Number(e.n)).toBe(1)
    expect((await call(event.onRequestPost, 'POST', {}, { kind: 'operation', slug, name: 'Op' })).status).toBe(409)
  })

  // An operation's editors save to the working copy (#584): event/event-editor.neo4j.test.ts. An incident's write the graph.
  it('incident: patch and sections', async () => {
    const slug = `zz-test-${RUN}-inc`
    const id = `Incident:${slug}`
    expect((await call(event.onRequestPost, 'POST', {}, { kind: 'incident', slug, name: 'Inc' })).status).toBe(200)

    expect((await call(eventPatch.onRequestPatch, 'PATCH', { slug }, { name: 'Renamed op', date: '1944-03-01' })).status).toBe(200)
    expect((await changes(id)).pop()?.summary as string[]).toEqual(expect.arrayContaining(['title', 'date']))
    expect((await call(eventPatch.onRequestPatch, 'PATCH', { slug: `${slug}-none` }, { name: 'x' })).status).toBe(404)

    expect((await call(eventSec.onRequestPatch, 'PATCH', { slug }, secs(2))).body).toMatchObject({ ok: true, count: 2 })
    expect((await changes(id)).pop()).toMatchObject({ action: 'edited', summary: ['sections'] })
    const logged = (await changes(id)).length
    expect((await call(eventSec.onRequestPatch, 'PATCH', { slug }, secs(2))).status).toBe(200)   // updated in place
    expect(await changes(id)).toHaveLength(logged + 1)                                          // an edit each time: no way to tell it is the same text
    expect((await call(eventSec.onRequestPatch, 'PATCH', { slug: `${slug}-none` }, secs(1))).status).toBe(404)
  })
})
