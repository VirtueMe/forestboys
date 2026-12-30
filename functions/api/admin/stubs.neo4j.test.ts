/**
 * Create, duplicate and delete for units, places, stations and events go through the working copy (#611), against the local
 * Neo4j: the endpoints' real Cypher, only the admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other
 * neo4j tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; they are removed
 * afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const unit      = await import('./unit/[slug]/index.ts')
const location  = await import('./location/[slug]/index.ts')
const station   = await import('./station/[slug]/index.ts')
const event     = await import('./event/index.ts')
const kindRoute = await import('./event/[slug]/kind.ts')
const duplicate = await import('./[kind]/[slug]/duplicate.ts')
const del       = await import('./[kind]/[slug]/delete.ts')
const state     = await import('./[kind]/[slug]/state.ts')
const { findEntity, loadCopy, publishCopy, saveProps } = await import('~/_lib/entity-working.ts')
const { copyView } = await import('~/_lib/entity-working-view.ts')
const { deleteToTrash, restoreFromTrash } = await import('~/_lib/trash.ts')
const { writeWorkingCopy } = await import('~/_lib/working-copies.ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(c: string, p: Record<string, unknown> = {}) => runCypher<T>(env, c, p)
const WORKING = memoryR2()
const bucket = WORKING as unknown as R2Bucket
const full = { ...env, SESSION_SECRET: 's', WORKING: bucket, PROPOSALS: bucket }
const actor = { id: 'zz-test-user', name: 'Test Editor' }

type Handler = (c: never) => Promise<Response>
const call = async (handler: unknown, method: string, params: Record<string, string>, body?: unknown) => {
  const res = await (handler as Handler)({
    request: new Request('https://x.example/', { method, body: body === undefined ? undefined : JSON.stringify(body) }),
    env: full, params, waitUntil: () => {},
  } as never)
  return { status: res.status, body: await res.json<Record<string, unknown>>() }
}
const node = async (slug: string) => (await q<{ labels: string[]; p: Record<string, unknown> }>(
  `MATCH (n {slug: $slug}) RETURN labels(n) AS labels, properties(n) AS p`, { slug }))[0]
const entity = async (kind: 'unit' | 'location' | 'station' | 'event' | 'person' | 'organization', slug: string) => (await findEntity(env, kind, slug))!
const publish = async (kind: 'unit' | 'location' | 'station' | 'event' | 'person' | 'organization', slug: string) => {
  const e = await entity(kind, slug)
  return publishCopy(env, bucket, e, (await loadCopy(bucket, e)).etag, actor)
}

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
  await q(`MATCH (t:Tombstone) WHERE t.slug STARTS WITH 'zz-test-' DELETE t`)
}

describe.skipIf(!ENABLED)('create, duplicate and delete use the working copy, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Person {slug: $p, id: $p, canonicalName: 'Kari', state: 'published'}),
                    (:Organization {slug: $o, id: $o, canonicalName: 'Org', state: 'published'})`, { p: `${P}kari`, o: `${P}org` })
  })
  afterAll(cleanup)

  const KINDS = [
    { kind: 'unit',     handler: () => unit.onRequestPost,     slug: `${P}unit`,     body: { canonicalName: 'Enhet', country: 'Norge' }, name: 'canonicalName' },
    { kind: 'location', handler: () => location.onRequestPost, slug: `${P}place`,    body: { canonicalName: 'Sted', lat: 60, lng: 10 }, name: 'canonicalName' },
    { kind: 'station',  handler: () => station.onRequestPost,  slug: `${P}station`,  body: { canonicalName: 'Stasjon', type: 'W/T' }, name: 'canonicalName' },
  ] as const

  for (const k of KINDS) {
    it(`${k.kind}: a new page is a stub and a copy, and so is its duplicate`, async () => {
      expect((await call(k.handler(), 'POST', { slug: 'new' }, { slug: k.slug, ...k.body })).status).toBe(200)
      expect(Object.keys((await node(k.slug)).p).sort()).toEqual(['id', 'slug', 'state'])

      const dup = await call(duplicate.onRequestPost, 'POST', { kind: k.kind, slug: k.slug }, { slug: `${k.slug}-kopi` })
      expect(dup.body).toMatchObject({ ok: true, slug: `${k.slug}-kopi` })
      expect(Object.keys((await node(`${k.slug}-kopi`)).p).sort()).toEqual(['id', 'slug', 'state'])
      expect(await copyView(env, bucket, await entity(k.kind, `${k.slug}-kopi`))).toMatchObject({ stub: true, props: { [k.name]: { to: `${k.body.canonicalName} (kopi)` } } })

      expect((await call(state.onRequestPut, 'PUT', { kind: k.kind, slug: k.slug }, { state: 'published' })).status).toBe(409)
      expect(await publish(k.kind, k.slug)).not.toHaveProperty('error')
      expect((await node(k.slug)).p).toMatchObject({ ...k.body, state: 'published' })
    })
  }

  it('a duplicate takes the saved, unpublished edits of the original', async () => {
    const slug = `${P}unit`
    await saveProps(bucket, await entity('unit', slug), null, actor, { canonicalName: 'Nytt navn' }).then(async (r) => {
      if ('error' in r) await saveProps(bucket, await entity('unit', slug), (await loadCopy(bucket, await entity('unit', slug))).etag, actor, { canonicalName: 'Nytt navn' })
    })
    await call(duplicate.onRequestPost, 'POST', { kind: 'unit', slug }, { slug: `${slug}-2` })
    expect((await copyView(env, bucket, await entity('unit', `${slug}-2`))).props.canonicalName.to).toBe('Nytt navn (kopi)')
  })

  it('deleting a never-published page removes stub and copy, with no trash entry', async () => {
    const slug = `${P}place-kopi`
    const { id } = await entity('location', slug)
    expect((await call(del.onRequestPost, 'POST', { kind: 'location', slug })).body).toEqual({ ok: true, trash: null })
    expect(await node(slug)).toBeUndefined()
    expect(WORKING.keys(`working/location/${id}`)).toEqual([])
    expect(WORKING.keys(`deleted/location/${slug}`)).toEqual([])
  })

  it('unpublished edits go to the trash with the page, and a restore brings them back', async () => {
    const slug = `${P}station`
    await q(`MATCH (s:Station {slug: $slug}) SET s.state = 'draft'`, { slug })
    const before = await entity('station', slug)
    expect(await saveProps(bucket, before, (await loadCopy(bucket, before)).etag, actor, { type: 'SIS' })).not.toHaveProperty('error')

    expect((await call(del.onRequestGet, 'GET', { kind: 'station', slug })).body).toMatchObject({ plan: { unpublished: true } })
    const out = await call(del.onRequestPost, 'POST', { kind: 'station', slug })
    expect(out.status).toBe(200)
    expect(WORKING.keys(`working/station/${before.id}`)).toEqual([])

    await restoreFromTrash({ ...env, PROPOSALS: bucket, WORKING: bucket }, 'station', slug, (out.body.trash as { at: string }).at, actor)
    const copy = (await loadCopy(bucket, await entity('station', slug))).copy
    expect(copy.ops).toEqual([{ op: 'set-props', props: { type: { from: 'W/T', to: 'SIS' } } }])
    expect(copy).not.toHaveProperty('publishing')
  })

  it('a new event from a person keeps the link in the person\'s copy', async () => {
    const slug = `${P}op`
    expect((await call(event.onRequestPost, 'POST', {}, { kind: 'operation', slug, name: 'Op', date: '1944-04-19', forPerson: `${P}kari` })).status).toBe(200)
    expect(Object.keys((await node(slug)).p).sort()).toEqual(['id', 'slug', 'state'])
    expect(await q(`MATCH (n {slug: $slug})-[r]-() RETURN type(r) AS t`, { slug })).toEqual([])
    const view = await copyView(env, bucket, await entity('person', `${P}kari`))
    expect(view.links).toEqual([expect.objectContaining({ list: 'operations', action: 'add', targetSlug: slug, targetName: 'Op' })])
  })

  it('a new event from an organization keeps the link in the organization\'s copy, and publishing it gives the graph the link', async () => {
    const slug = `${P}op2`
    await call(event.onRequestPost, 'POST', {}, { kind: 'operation', slug, name: 'Op 2', forOrg: `${P}org` })
    const view = await copyView(env, bucket, await entity('organization', `${P}org`))
    expect(view.links).toEqual([expect.objectContaining({ list: 'operations', action: 'add', targetSlug: slug, targetName: 'Op 2' })])

    expect(await publish('event', slug)).not.toHaveProperty('error')
    expect(await q(`MATCH ({slug: $slug})-[r]-() RETURN type(r) AS t`, { slug })).toEqual([])
    expect(await publish('organization', `${P}org`)).not.toHaveProperty('error')
    expect(await q(`MATCH ({slug: $slug})-[:ORCHESTRATED_BY]->(o) RETURN o.slug AS o`, { slug })).toEqual([{ o: `${P}org` }])
    expect((await node(slug)).p).toMatchObject({ codeName: 'Op 2', state: 'published' })
  })

  it('a never-published event can change kind, and its name goes with it', async () => {
    const slug = `${P}turn`
    await call(event.onRequestPost, 'POST', {}, { kind: 'operation', slug, name: 'Snu' })
    expect((await call(kindRoute.onRequestPatch, 'PATCH', { slug }, { kind: 'incident' })).body).toEqual({ ok: true, kind: 'incident' })
    expect((await node(slug)).labels).toContain('Incident')
    expect(await publish('event', slug)).not.toHaveProperty('error')
    expect((await node(slug)).p).toMatchObject({ title: 'Snu', state: 'published' })
  })

  const newEvent = async (name: string, kind: 'operation' | 'incident', from: Record<string, string> = {}) => {
    const slug = `${P}${name}`
    expect((await call(event.onRequestPost, 'POST', {}, { kind, slug, name, ...from })).status).toBe(200)
    return { slug, id: (await node(slug)).p.id as string }
  }
  const waitingLinks = async () => (await loadCopy(bucket, await entity('person', `${P}kari`))).copy.ops
    .flatMap(o => o.op === 'add-edge' ? [`${o.type} ${o.to}`] : [])

  it('a new incident from an organization waits in its incident list, and publishing gives the graph the link', async () => {
    const { slug } = await newEvent('inc-org', 'incident', { forOrg: `${P}org` })
    const view = await copyView(env, bucket, await entity('organization', `${P}org`))
    expect(view.links).toEqual([expect.objectContaining({ list: 'incidents', targetSlug: slug })])
    expect(await publish('organization', `${P}org`)).not.toHaveProperty('error')
  })

  it('deleting a new event takes the link waiting on the person\'s page with it', async () => {
    const { slug, id } = await newEvent('gone', 'operation', { forPerson: `${P}kari` })
    expect(await waitingLinks()).toContain(`PARTICIPATED_IN Operation:${id}`)
    expect((await call(del.onRequestPost, 'POST', { kind: 'event', slug })).body).toEqual({ ok: true, trash: null })
    expect((await waitingLinks()).join()).not.toContain(id)
  })

  it('a new event\'s waiting link follows it to the other kind', async () => {
    const { slug, id } = await newEvent('turn-person', 'operation', { forPerson: `${P}kari` })
    expect((await call(kindRoute.onRequestPatch, 'PATCH', { slug }, { kind: 'incident' })).status).toBe(200)
    expect(await waitingLinks()).toContain(`INVOLVED_IN Incident:${id}`)
    expect(await publish('person', `${P}kari`)).not.toHaveProperty('error')
  })

  it('a link written straight to a new event sends it to the trash on delete, and stops an unforced change of kind', async () => {
    const { slug } = await newEvent('linked', 'operation')
    await q(`MATCH (op {slug: $slug}), (o:Organization {slug: $o}) CREATE (op)-[:ORCHESTRATED_BY]->(o)`, { slug, o: `${P}org` })
    expect((await call(kindRoute.onRequestPatch, 'PATCH', { slug }, { kind: 'incident' })).body).toHaveProperty('blockers')

    expect((await call(del.onRequestGet, 'GET', { kind: 'event', slug })).body.plan).not.toHaveProperty('neverPublished')
    const out = await call(del.onRequestPost, 'POST', { kind: 'event', slug })
    expect(out.body.trash).toMatchObject({ name: 'linked' })
  })

  it('a page being published cannot be deleted', async () => {
    const { slug } = await newEvent('held', 'operation')
    const e = await entity('event', slug)
    const { copy, etag } = await loadCopy(bucket, e)
    await writeWorkingCopy(bucket, { ...copy, publishing: new Date().toISOString() }, etag)
    expect((await call(del.onRequestPost, 'POST', { kind: 'event', slug })).status).toBe(409)
    expect(await node(slug)).toBeDefined()
  })

  it('a delete that fails to write the trash lets go of the copy', async () => {
    const slug = `${P}unit`
    await q(`MATCH (u:Unit {slug: $slug}) SET u.state = 'draft'`, { slug })
    const e = await entity('unit', slug)
    expect(await saveProps(bucket, e, (await loadCopy(bucket, e)).etag, actor, { country: 'Sverige' })).not.toHaveProperty('error')
    const broken = { ...WORKING, put: (key: string, ...rest: [string]) => key.startsWith('deleted/') ? Promise.reject(new Error('R2 down')) : WORKING.put(key, ...rest) } as unknown as R2Bucket
    await expect(deleteToTrash({ ...env, PROPOSALS: broken, WORKING: broken }, 'unit', slug, actor)).rejects.toThrow('R2 down')
    expect((await loadCopy(bucket, e)).copy).not.toHaveProperty('publishing')
  })
})
