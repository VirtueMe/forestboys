/**
 * Delete into the trash and restore (#519) against the local Neo4j: the real Cypher, with an in-memory bucket. Opt in with
 * `npm run test:neo4j`. Like the other neo4j tests it refuses anything but localhost and touches only nodes whose slug or id
 * starts with `zz-test-`.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { memoryR2 } from './memory-r2.ts'
import { deleteToTrash, listTrash, planDelete, purgeFromTrash, restoreFromTrash, TrashError } from './trash.ts'
import { slugClaim } from './slug-alias.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const R2 = memoryR2()
const PHOTOS = memoryR2()
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
  PROPOSALS: R2 as unknown as R2Bucket, IMAGES: PHOTOS as unknown as R2Bucket,
} as Neo4jEnv & { PROPOSALS: R2Bucket; IMAGES: R2Bucket }

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const s = (k: string) => `${P}${k}`
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)
const count = async (cypher: string, params: Record<string, unknown> = {}) => Number((await q<{ c: number }>(cypher, params))[0].c)
const by = { id: 'u1', name: 'Jan' }

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' OR n.id STARTS WITH 'zz-test-' OR n.id STARTS WITH 'desc:person:zz-test-' DETACH DELETE n`)
  await q(`MATCH (n:Name) WHERE n.value STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}
const log = (slug: string) => q<{ c: Record<string, unknown> }>(`MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id: `Person:${slug}` }).then(r => r.map(x => x.c))

/** A draft person with everything a delete has to carry: text, a name, an old address, a relation with a note, a photo and crew. */
async function seed(state = 'draft') {
  await q(`
    CREATE (p:Person {slug: $p, state: $state, canonicalName: 'Berit Test', sanityId: $san, birthYear: 1910})
    CREATE (p)-[:HAS_CONTENT {order: 1}]->(d1:Description {id: $d1, order: 1, content: '[{"_type":"block"}]'})
    CREATE (d1)-[:CITES {inline: true}]->(src:Source {id: $src, url: 'x'})
    CREATE (p)-[:HAS_NAME]->(:Name {value: $nm, type: 'alias'})
    CREATE (:SlugAlias {route: '/person/', slug: $old, kind: 'Person'})-[:ALIAS_OF]->(p)
    CREATE (u:Unit {slug: $u, state: 'published', canonicalName: 'Test Unit'})
    CREATE (p)-[:MEMBER_OF {role: 'sjef'}]->(u)
    CREATE (p)-[:HAS_MEMBERSHIP_NOTE]->(d2:Description {id: $d2, order: 1, content: '[]'})-[:ABOUT_UNIT]->(u)
    CREATE (p)-[:HAS_IMAGE {order: 1, isHero: true, caption: 'Bilde'}]->(img:Source {id: $img, url: '/images/x'})
    CREATE (e:Operation {slug: $e, state: 'published', codeName: 'Test Op'})
    CREATE (t:Transport {slug: $t, state: 'published', canonicalName: 'Test Boat', kind: 'vessel'})
    CREATE (e)-[:USED {order: 1}]->(t)
    CREATE (p)-[:PARTICIPATED_IN]->(e)
    CREATE (p)-[:SERVED_AS]->(c:CrewAssignment {id: $c, role: 'skipper', order: 1, state: 'verified'})
    CREATE (c)-[:ON_EVENT]->(e)
    CREATE (c)-[:ABOARD]->(t)`,
  { p: s('berit'), state, san: `zz-test-san-${P}`, d1: `desc:person:${s('berit')}:1`, d2: `zz-test-note-${P}`, src: s('src'), nm: s('bea'),
    old: s('berit-old'), u: s('unit'), img: s('img'), e: s('op'), t: s('boat'), c: s('crew') })
}

describe.skipIf(!ENABLED)('the trash, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  beforeEach(async () => { await cleanup(); R2.store.clear(); PHOTOS.store.clear() })
  afterAll(cleanup)

  it('the plan says what goes, and a published entity or an open bundle blocks it', async () => {
    await seed('published')
    const plan = await planDelete(env, 'person', s('berit'))
    expect(plan).toMatchObject({ label: 'Person', name: 'Berit Test', descriptions: 2, images: 1, crew: 1, blockers: ['published'] })
    expect(plan.relations).toMatchObject({ MEMBER_OF: 1, PARTICIPATED_IN: 1 })
    await expect(deleteToTrash(env, 'person', s('berit'), by)).rejects.toMatchObject({ status: 409 })
    expect(await count(`MATCH (n:Person {slug: $p}) RETURN count(n) AS c`, { p: s('berit') })).toBe(1)
    expect(R2.keys('deleted/')).toEqual([])
  })

  it('an unknown entity or kind is not found', async () => {
    await expect(planDelete(env, 'person', s('nobody'))).rejects.toBeInstanceOf(TrashError)
    await expect(planDelete(env, 'source', s('x'))).rejects.toMatchObject({ status: 404 })
  })

  it('delete: the snapshot first, then the entity and what it owned go, and nothing shared does', async () => {
    await seed()
    const summary = await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    expect(summary).toMatchObject({ slug: s('berit'), name: 'Berit Test', descriptions: 2, images: 1, crew: 1, deletedBy: 'Jan' })
    expect(R2.keys('deleted/')).toEqual([`deleted/person/${s('berit')}/20261220T181500Z.json`])

    expect(await count(`MATCH (n:Person {slug: $p}) RETURN count(n) AS c`, { p: s('berit') })).toBe(0)
    expect(await count(`MATCH (d:Description) WHERE d.id IN [$d1, $d2] RETURN count(d) AS c`, { d1: `desc:person:${s('berit')}:1`, d2: `zz-test-note-${P}` })).toBe(0)
    expect(await count(`MATCH (n:Name {value: $n}) RETURN count(n) AS c`, { n: s('bea') })).toBe(0)
    expect(await count(`MATCH (a:SlugAlias {slug: $o}) RETURN count(a) AS c`, { o: s('berit-old') })).toBe(0)
    expect(await count(`MATCH (c:CrewAssignment {id: $c}) RETURN count(c) AS c`, { c: s('crew') })).toBe(0)
    // What is shared stays: the unit, the event, the boat, both Sources.
    expect(await count(`MATCH (n) WHERE n.slug IN [$u, $e, $t] OR n.id IN [$src, $img] RETURN count(n) AS c`,
      { u: s('unit'), e: s('op'), t: s('boat'), src: s('src'), img: s('img') })).toBe(5)

    const [t] = await q<{ sanityId: string; purged: boolean }>(`MATCH (t:Tombstone {label: 'Person', slug: $p}) RETURN t.sanityId AS sanityId, t.purged AS purged`, { p: s('berit') })
    expect(t).toEqual({ sanityId: `zz-test-san-${P}`, purged: false })
    expect((await listTrash(R2 as unknown as R2Bucket)).map(x => x.slug)).toEqual([s('berit')])
    // The delete is in the log, once (#198).
    expect(await log(s('berit'))).toMatchObject([{ action: 'deleted', actor: 'u1', actorName: 'Jan', via: 'editor', summary: ['trash'] }])
  })

  it('the slug stays reserved while the entity is in the trash', async () => {
    await seed()
    await deleteToTrash(env, 'person', s('berit'), by)
    expect(await slugClaim(env, '/person/', s('berit'))).toBe('alias')
  })

  it('restore: an entity keeps its permanent id', async () => {
    await seed()
    await q(`MATCH (p:Person {slug: $p}) SET p.id = $id`, { p: s('berit'), id: s('berit-id') })
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    await restoreFromTrash(env, 'person', s('berit'), '20261220T181500Z', by)
    const [p] = await q<{ id: string }>(`MATCH (p:Person {slug: $p}) RETURN p.id AS id`, { p: s('berit') })
    expect(p.id).toBe(s('berit-id'))
  })

  it('restore: the entity comes back as a draft with everything it had', async () => {
    await seed()
    const before = (await q<{ props: Record<string, unknown> }>(`MATCH (p:Person {slug: $p}) RETURN properties(p) AS props`, { p: s('berit') }))[0].props
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    const res = await restoreFromTrash(env, 'person', s('berit'), '20261220T181500Z', by)
    expect(res).toMatchObject({ ok: true, slug: s('berit'), skipped: [] })
    // The restore is a new life in the log, after the delete (#198).
    expect((await log(s('berit'))).map(c => [c.action, c.summary])).toEqual([['deleted', ['trash']], ['created', ['restore']]])

    const [p] = await q<{ props: Record<string, unknown> }>(`MATCH (p:Person {slug: $p}) RETURN properties(p) AS props`, { p: s('berit') })
    // Deleted without an id, as before #545, it comes back with one.
    expect(p.props).toEqual({ ...before, state: 'draft', id: expect.stringMatching(/^[0-9a-f-]{36}$/) })

    const got = await q<{ what: string }>(`
      MATCH (p:Person {slug: $p})
      RETURN [(p)-[r:HAS_CONTENT]->(d:Description) | d.id] AS content,
             [(d:Description {id: $d1})-[r:CITES]->(s) | s.id + ':' + toString(r.inline)] AS cites,
             [(p)-[:HAS_NAME]->(n:Name) | n.value] AS names,
             [(a:SlugAlias)-[:ALIAS_OF]->(p) | a.slug] AS aliases,
             [(p)-[r:MEMBER_OF]->(u) | u.slug + ':' + r.role] AS member,
             [(p)-[:HAS_MEMBERSHIP_NOTE]->(:Description {id: $d2})-[:ABOUT_UNIT]->(u) | u.slug] AS note,
             [(p)-[r:HAS_IMAGE]->(i) | i.id + ':' + toString(r.isHero) + ':' + r.caption] AS image,
             [(p)-[:PARTICIPATED_IN]->(e) | e.slug] AS participated`,
      { p: s('berit'), d1: `desc:person:${s('berit')}:1`, d2: `zz-test-note-${P}` })
    const [crew] = await q<{ v: string }>(`MATCH (:Person {slug: $p})-[:SERVED_AS]->(c)-[:ON_EVENT]->(e), (c)-[:ABOARD]->(t) RETURN c.id + ':' + c.role + ':' + e.slug + ':' + t.slug AS v`, { p: s('berit') })
    expect(got[0]).toEqual({
      content: [`desc:person:${s('berit')}:1`], cites: [`${s('src')}:true`], names: [s('bea')], aliases: [s('berit-old')],
      member: [`${s('unit')}:sjef`], note: [s('unit')], image: [`${s('img')}:true:Bilde`],
      participated: [s('op')],
    })
    expect(crew.v).toBe(`${s('crew')}:skipper:${s('op')}:${s('boat')}`)
    // No tag is left behind, the tombstone is gone, and the snapshot with it.
    expect(await count(`MATCH (x) WHERE x._rk IS NOT NULL RETURN count(x) AS c`)).toBe(0)
    expect(await count(`MATCH (t:Tombstone {slug: $p}) RETURN count(t) AS c`, { p: s('berit') })).toBe(0)
    expect(R2.keys('deleted/')).toEqual([])
    expect(await slugClaim(env, '/person/', s('berit'))).toBe('live')
  })

  it('restore reports what is gone since, and drops a crew assignment that no longer holds', async () => {
    await seed()
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    await q(`MATCH (e:Operation {slug: $e}) DETACH DELETE e`, { e: s('op') })
    const res = await restoreFromTrash(env, 'person', s('berit'), '20261220T181500Z', by)
    expect(res.skipped.map(x => x.type).sort()).toEqual(['ON_EVENT', 'PARTICIPATED_IN'])
    expect(await count(`MATCH (c:CrewAssignment {id: $c}) RETURN count(c) AS c`, { c: s('crew') })).toBe(0)
    expect(await count(`MATCH (:Person {slug: $p})-[:MEMBER_OF]->(:Unit) RETURN count(*) AS c`, { p: s('berit') })).toBe(1)
  })

  it('restore refuses a slug that has been taken since', async () => {
    await seed()
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    await q(`CREATE (:Person {slug: $p, state: 'draft', canonicalName: 'Another'})`, { p: s('berit') })
    await expect(restoreFromTrash(env, 'person', s('berit'), '20261220T181500Z', by)).rejects.toMatchObject({ status: 409 })
    expect(R2.keys('deleted/')).toHaveLength(1)
  })

  it('delete for good: the snapshot goes, the slug is free, a Sanity tombstone stays so the sync does not bring it back', async () => {
    await seed()
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    await purgeFromTrash(env, 'person', s('berit'), '20261220T181500Z')
    expect(R2.keys('deleted/')).toEqual([])
    expect(await slugClaim(env, '/person/', s('berit'))).toBeNull()
    const [t] = await q<{ purged: boolean; sanityId: string }>(`MATCH (t:Tombstone {slug: $p}) RETURN t.purged AS purged, t.sanityId AS sanityId`, { p: s('berit') })
    expect(t).toEqual({ purged: true, sanityId: `zz-test-san-${P}` })
  })

  it('an entity with no Sanity id leaves no tombstone behind when it is deleted for good', async () => {
    await seed()
    await q(`MATCH (p:Person {slug: $p}) REMOVE p.sanityId`, { p: s('berit') })
    await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    await purgeFromTrash(env, 'person', s('berit'), '20261220T181500Z')
    expect(await count(`MATCH (t:Tombstone {slug: $p}) RETURN count(t) AS c`, { p: s('berit') })).toBe(0)
  })

  describe('delete for good with the photos (#524)', () => {
    const hash = (n: number) => `${P.replace(/[^0-9a-f]/g, '').padEnd(8, 'a').slice(0, 8)}${String(n).repeat(32)}`.slice(0, 40)
    const files = (h: string) => [`i/${h}/400.webp`, `i/${h}/900.webp`, `masters/${h}.jpg`]

    /** The person has four photos: her own, one another person also has, one a description cites, and one whose url is not ours. */
    async function seedPhotos() {
      await seed()
      for (const h of [hash(1), hash(2), hash(3)]) for (const k of files(h)) await PHOTOS.put(k, 'x')
      await q(`
        MATCH (p:Person {slug: $p})
        CREATE (p)-[:HAS_IMAGE {order: 2}]->(:Source {id: $own, url: $ownUrl})
        CREATE (p)-[:HAS_IMAGE {order: 3}]->(shared:Source {id: $shared, url: $sharedUrl})
        CREATE (:Person {slug: $other, state: 'published', canonicalName: 'Other'})-[:HAS_IMAGE]->(shared)
        CREATE (p)-[:HAS_IMAGE {order: 4}]->(cited:Source {id: $cited, url: $citedUrl})
        CREATE (:Description {id: $dc, content: '[]'})-[:CITES]->(cited)
        CREATE (p)-[:HAS_IMAGE {order: 5}]->(:Source {id: $foreign, url: 'https://example.org/x.jpg'})`,
      { p: s('berit'), own: s('own'), ownUrl: `/images/${hash(1)}`, shared: s('shared'), sharedUrl: `/images/${hash(2)}`, other: s('other'),
        cited: s('cited'), citedUrl: `/images/${hash(3)}`, dc: `zz-test-cite-${P}`, foreign: s('foreign') })
      await deleteToTrash(env, 'person', s('berit'), by, new Date('2026-12-20T18:15:00Z'))
    }
    const exists = (id: string) => count(`MATCH (s:Source {id: $id}) RETURN count(s) AS c`, { id })

    it('deletes the photos nothing else uses, with their files, and keeps the rest', async () => {
      await seedPhotos()
      const res = await purgeFromTrash(env, 'person', s('berit'), '20261220T181500Z', { images: true })
      // Five photos in the snapshot: her own goes; the shared, the cited, the foreign url and the base seed's plain `/images/x` stay.
      expect(res.images).toMatchObject({ deleted: 1 })
      expect(await exists(s('own'))).toBe(0)
      expect(PHOTOS.keys()).toEqual([...files(hash(2)), ...files(hash(3))].sort())
      expect(await exists(s('shared'))).toBe(1)    // another page has it
      expect(await exists(s('cited'))).toBe(1)     // a description cites it
      expect(await exists(s('foreign'))).toBe(1)   // not an image of ours
      expect(res.images!.kept).toBe(4)
      expect(res.images!.files).toBe(3)
    })

    it('leaves every photo and file alone when they are not asked for', async () => {
      await seedPhotos()
      const res = await purgeFromTrash(env, 'person', s('berit'), '20261220T181500Z')
      expect(res).toEqual({})
      expect(await exists(s('own'))).toBe(1)
      expect(PHOTOS.keys()).toHaveLength(9)
    })

    it('a file that cannot be deleted does not undo the delete', async () => {
      await seedPhotos()
      const failing = { ...env, IMAGES: { list: () => Promise.resolve({ objects: [] }), delete: () => Promise.reject(new Error('r2 down')) } as unknown as R2Bucket }
      const res = await purgeFromTrash(failing, 'person', s('berit'), '20261220T181500Z', { images: true })
      expect(res.images).toMatchObject({ deleted: 1, files: 0 })
      expect(await exists(s('own'))).toBe(0)
      expect(R2.keys('deleted/')).toEqual([])
    })

    it('asking for the photos without an IMAGES binding refuses before anything is deleted', async () => {
      await seedPhotos()
      await expect(purgeFromTrash({ ...env, IMAGES: undefined }, 'person', s('berit'), '20261220T181500Z', { images: true })).rejects.toMatchObject({ status: 502 })
      expect(R2.keys('deleted/')).toHaveLength(1)
    })
  })

  it('a failed snapshot deletes nothing', async () => {
    await seed()
    const broken = { ...env, PROPOSALS: { put: () => Promise.reject(new Error('r2 down')), get: () => Promise.resolve(null), list: () => Promise.resolve({ objects: [], truncated: false }), delete: () => Promise.resolve() } as unknown as R2Bucket }
    await expect(deleteToTrash(broken, 'person', s('berit'), by)).rejects.toThrow('r2 down')
    expect(await count(`MATCH (n:Person {slug: $p}) RETURN count(n) AS c`, { p: s('berit') })).toBe(1)
    expect(await count(`MATCH (c:CrewAssignment {id: $c}) RETURN count(c) AS c`, { c: s('crew') })).toBe(1)
  })
})
