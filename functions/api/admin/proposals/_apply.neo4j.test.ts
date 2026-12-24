/**
 * The apply step against a real Neo4j (the local one): what the mocked tests in _apply.test.ts cannot say, that the
 * statements are valid Cypher and do what they claim. Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: it refuses anything but localhost, every node it makes has a slug or id that starts with
 * `zz-test-<run>-`, nothing that is not such a node is read or changed, and everything it made is removed afterwards
 * (and what a crashed earlier run left behind is removed first).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { stableSha } from '~/_lib/stable-sha.ts'
import { readOutlineVersion, readProduced, outlineContentSha } from '~/_lib/outline-version.ts'
import { applyEntityOps, archiveOutlineStatement, checkDescriptionDrift, checkEntityExists, checkMissingEnds } from './_apply.ts'

// The settings come from vitest.config.ts (`test.env`), which reads .env only for `npm run test:neo4j`. Read through
// globalThis: this file is type-checked with the Cloudflare types, which have no `process`.
const BY = { actor: { id: 'zz-test-user' }, via: 'bundle' as const }
const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const RUN = Math.random().toString(36).slice(2, 8)
const P = `zz-test-${RUN}-`
const AT = '2026-10-07T12:00:00.000Z'
const BLOCKS = (text: string) => JSON.stringify([{ _type: 'block', _key: 'a', children: [{ _type: 'span', _key: 's', text }] }])

type Ops = Parameters<typeof applyEntityOps>[2]['ops']
const payload = (entityId: string, ops: unknown[], derivedFrom: unknown) =>
  ({ entityId, ops, derivedFrom, source: 's', generatedAt: AT }) as Parameters<typeof applyEntityOps>[2]
const SYNC    = { sanityId: 'abc', sanityRev: 'r1' }
// One outline per test: what an outline produced is asked for by its slug, so tests must not share one.
const outline = (rev: string, slug = `${P}outline-a`) => ({ outlineId: slug, outlineRev: rev, sectionPath: 'overview' })
const apply = (entityId: string, ops: unknown[], derivedFrom: unknown, bundleId = `bundle:${P}x:t`) =>
  applyEntityOps(env, entityId, payload(entityId, ops, derivedFrom), bundleId, AT, BY)
const props = async (label: string, key: 'slug' | 'id', value: string) =>
  (await runCypher<{ p: Record<string, unknown> | null }>(env, `OPTIONAL MATCH (n:\`${label}\` {${key}: $v}) RETURN properties(n) AS p`, { v: value }))[0]?.p ?? null
const edgeProps = async (type: string, from: string, to: string) =>
  (await runCypher<{ p: Record<string, unknown> | null }>(env, `OPTIONAL MATCH (a {slug: $a})-[r:\`${type}\`]->(b {slug: $b}) RETURN properties(r) AS p`, { a: from, b: to }))[0]?.p ?? null

async function cleanup() {
  await runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' OR n.id STARTS WITH 'zz-test-' OR n.id CONTAINS ':zz-test-' DETACH DELETE n`, {})
  await runCypher(env, `MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`, {})
}
const changes = (id: string) => runCypher<{ c: Record<string, unknown> }>(env, `MATCH (c:Change {entityId: $id}) RETURN properties(c) AS c ORDER BY c.at`, { id }).then(r => r.map(x => x.c))

describe.skipIf(!ENABLED)('apply, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  afterAll(cleanup)

  it('creates what a bundle makes as a draft, even if its props say otherwise, and leaves a part without a state (#372)', async () => {
    const unit = `Unit:${P}drafty`, org = `Organization:${P}orgy`
    await apply(unit, [{ op: 'create-entity', kind: 'Unit', slug: `${P}drafty`, props: { canonicalName: 'Utkast', state: 'published' },
      descriptions: [{ order: 1, content: '[]' }] }], outline('r1', `${P}outline-draft`))
    await apply(org, [{ op: 'create-entity', kind: 'Organization', slug: `${P}orgy`, props: { canonicalName: 'Org' },
      edges: [{ type: 'PART_OF', to: unit, props: { state: 'candidate' } }] }], { source: { site: 'https://example.org', path: '/x' } })
    const states = await runCypher<{ k: string; s: string | null }>(env, `
      MATCH (n) WHERE n.slug IN [$u, $o] OR n.id STARTS WITH 'desc:Unit:' + $u
      RETURN labels(n)[0] AS k, n.state AS s ORDER BY k`, { u: `${P}drafty`, o: `${P}orgy` })
    expect(states).toEqual([{ k: 'Description', s: null }, { k: 'Organization', s: 'draft' }, { k: 'Unit', s: 'draft' }])
    // An edge the bundle makes keeps its own state: how sure the archive is, not whether it shows.
    expect((await edgeProps('PART_OF', `${P}orgy`, `${P}drafty`))?.state).toBe('candidate')

    // A bundle derived from a Sanity document is the sync's own: what it creates is published.
    await apply(`Unit:${P}fromsanity`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}fromsanity`, props: { canonicalName: 'Fra Sanity' } }], SYNC)
    expect((await props('Unit', 'slug', `${P}fromsanity`))?.state).toBe('published')
  })

  it('logs one Change per entity a bundle creates, edits and deletes, through the bundle channel (#198)', async () => {
    const id = `Unit:${P}logged`
    await apply(id, [{ op: 'create-entity', kind: 'Unit', slug: `${P}logged`, props: { canonicalName: 'Logg' }, descriptions: [{ order: 1, content: '[]' }] }], SYNC)
    await apply(id, [{ op: 'set-props', props: { canonicalName: { from: 'Logg', to: 'Logg 2' } } }, { op: 'set-description', order: 1, expectedSha: '', content: '[]' }], SYNC)
    await apply(id, [{ op: 'delete-entity' }], SYNC)
    expect((await changes(id)).map(c => [c.action, c.via, c.actor, c.summary])).toEqual([
      ['created', 'bundle', 'zz-test-user', ['canonicalName', 'sections']],
      ['edited',  'bundle', 'zz-test-user', ['canonicalName', 'sections']],
      ['deleted', 'bundle', 'zz-test-user', []],
    ])
    // A Source is outside the log.
    await apply(`Source:${P}srclog`, [{ op: 'create-entity', kind: 'Source', slug: `${P}srclog`, props: { title: 'S' } }], SYNC)
    expect(await changes(`Source:${P}srclog`)).toEqual([])
  })

  it('names a new link with a missing end, for both ops, until the end is there (#472)', async () => {
    const trip = `Operation:${P}trip`, plane = `Transport:${P}plane`, man = `Person:${P}man`
    const creating = [{ op: 'create-entity', kind: 'Operation', slug: `${P}trip`, props: {}, edges: [{ type: 'USED', to: plane }, { type: 'USED', to: 'not a ref' }] }] as Ops
    const adding = [{ op: 'add-edge', type: 'PARTICIPATED_IN', from: man, to: trip }] as Ops

    // The entity being created counts as there; its targets do not.
    expect(await checkMissingEnds(env, trip, creating)).toEqual([
      { type: 'USED', from: trip, to: plane, missing: [plane] },
      { type: 'USED', from: trip, to: 'not a ref', missing: ['not a ref'] },
    ])
    // Without a create, either end can be the missing one.
    expect(await checkMissingEnds(env, man, adding)).toEqual([{ type: 'PARTICIPATED_IN', from: man, to: trip, missing: [man, trip] }])

    // Created earlier in the same run, as accept-all does it.
    await apply(plane, [{ op: 'create-entity', kind: 'Transport', slug: `${P}plane`, props: {} }], SYNC)
    await apply(man, [{ op: 'create-entity', kind: 'Person', slug: `${P}man`, props: {} }], SYNC)
    const good = [{ ...creating[0], edges: [{ type: 'USED', to: plane }] }] as Ops
    expect(await checkMissingEnds(env, trip, good)).toEqual([])
    await apply(trip, good, SYNC)
    expect(await checkMissingEnds(env, man, adding)).toEqual([])
    await apply(man, adding, SYNC)
    expect(await edgeProps('USED', `${P}trip`, `${P}plane`)).not.toBeNull()
    expect(await edgeProps('PARTICIPATED_IN', `${P}man`, `${P}trip`)).not.toBeNull()
  })

  it('stamps a node and its edges from an outline bundle, and writes no Sanity property', async () => {
    await apply(`Unit:${P}unit`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}unit`, props: { canonicalName: 'Testenhet' } }], SYNC)
    await apply(`Operation:${P}op`, [{
      op: 'create-entity', kind: 'Operation', slug: `${P}op`, props: { canonicalName: 'Testoperasjon' },
      edges: [{ type: 'PART_OF', to: `Unit:${P}unit`, props: { role: 'test' } }],
      descriptions: [{ order: 1, content: BLOCKS('Tekst.') }],
    }], outline('hash1'), `bundle:${P}a:t`)

    const stamp = { originOutline: `${P}outline-a`, originSha: 'hash1', originBundle: `bundle:${P}a:t`, originSection: 'overview' }
    expect(await props('Operation', 'slug', `${P}op`)).toMatchObject({ canonicalName: 'Testoperasjon', slug: `${P}op`, ...stamp })
    expect(await edgeProps('PART_OF', `${P}op`, `${P}unit`)).toEqual({ role: 'test', ...stamp })
    const unit = await props('Unit', 'slug', `${P}unit`)
    expect(Object.keys(unit!).filter(k => /origin|importedFrom|sanity/i.test(k))).toEqual([])    // a sync bundle stamps nothing
    const d = await runCypher<{ c: string }>(env, `MATCH (:Operation {slug: $s})-[:HAS_CONTENT]->(d:Description) RETURN d.content AS c`, { s: `${P}op` })
    expect(d.map(r => r.c)).toEqual([BLOCKS('Tekst.')])
  })

  it('stamps importedFrom on what a package bundle creates', async () => {
    await apply(`Transport:${P}tr`, [{ op: 'create-entity', kind: 'Transport', slug: `${P}tr`, props: { regser: '683' } }],
      { source: { site: 'https://a.example', path: `/transport/${P}tr` } }, `bundle:package-a-example:t`)
    expect(await props('Transport', 'slug', `${P}tr`)).toMatchObject({
      regser: '683', importedFrom: `https://a.example/transport/${P}tr`, originBundle: 'bundle:package-a-example:t',
    })
  })

  it('add-edge stamps an edge it creates, and not one that was already there', async () => {
    await apply(`Unit:${P}a`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}a`, props: {} }], SYNC)
    await apply(`Unit:${P}b`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}b`, props: {} }], SYNC)
    await runCypher(env, `MATCH (a:Unit {slug: $a}), (b:Unit {slug: $b}) CREATE (a)-[:PART_OF {role: 'hand-made'}]->(b)`, { a: `${P}a`, b: `${P}b` })

    await apply(`Unit:${P}a`, [
      { op: 'add-edge', type: 'PART_OF', from: `Unit:${P}a`, to: `Unit:${P}b`, props: { note: 'merged' } },     // was there
      { op: 'add-edge', type: 'FEEDS_INTO', from: `Unit:${P}a`, to: `Unit:${P}b`, props: { note: 'new' } },     // is created
    ], outline('hash1'), `bundle:${P}b:t`)

    expect(await edgeProps('PART_OF', `${P}a`, `${P}b`)).toEqual({ role: 'hand-made', note: 'merged' })       // no origin: not this bundle's
    expect(await edgeProps('FEEDS_INTO', `${P}a`, `${P}b`)).toMatchObject({ note: 'new', originOutline: `${P}outline-a`, originBundle: `bundle:${P}b:t` })
  })

  it('set-description: checks drift, replaces the text and keeps the old, creates one that is missing', async () => {
    const old = BLOCKS('Gammel.')
    await apply(`Location:${P}loc`, [{ op: 'create-entity', kind: 'Location', slug: `${P}loc`, props: {}, descriptions: [{ order: 1, content: old }] }], SYNC)
    const sha = await stableSha(JSON.parse(old))
    const op = (expectedSha: string, order = 1, content = BLOCKS('Ny.')) => [{ op: 'set-description', order, expectedSha, content }]

    expect(await checkDescriptionDrift(env, `Location:${P}loc`, op(sha) as Ops)).toEqual([])
    expect(await checkDescriptionDrift(env, `Location:${P}loc`, op('stale') as Ops)).toEqual([{ prop: 'description 1', expected: 'stale', actual: sha }])
    expect(await checkDescriptionDrift(env, `Location:${P}loc`, op('', 2) as Ops)).toEqual([])                  // none there, none expected

    await apply(`Location:${P}loc`, [...op(sha), ...op('', 2, BLOCKS('To.'))], SYNC, `bundle:${P}c:t`)
    const rows = await runCypher<Record<string, unknown>>(env,
      `MATCH (:Location {slug: $s})-[:HAS_CONTENT]->(d:Description) RETURN d.order AS order, d.id AS id, d.content AS content,
              d.previousValue AS pv, d.previousSha AS ps, d.previousKind AS pk, d.previousSource AS psrc ORDER BY d.order`, { s: `${P}loc` })
    expect(rows[0]).toMatchObject({ order: 1, content: BLOCKS('Ny.'), pv: old, ps: sha, pk: 'description', psrc: `proposal:bundle:${P}c:t` })
    expect(rows[1]).toMatchObject({ order: 2, id: `desc:Location:${P}loc:2`, content: BLOCKS('To.') })
    expect(rows[1].pv ?? null).toBeNull()                                                                       // a new text has nothing before it
  })

  it('refuses to create what is already there, by slug and, for a Source, by id', async () => {
    const create = (kind: string, slug: string) => [{ op: 'create-entity', kind, slug, props: {} }] as Ops
    expect(await checkEntityExists(env, `Unit:${P}twice`, create('Unit', `${P}twice`))).toEqual([])
    await apply(`Unit:${P}twice`, create('Unit', `${P}twice`), SYNC)
    expect(await checkEntityExists(env, `Unit:${P}twice`, create('Unit', `${P}twice`))).toEqual([{ prop: 'entity', expected: null, actual: 'exists' }])
    await apply(`Source:${P}twice-src`, create('Source', `${P}twice-src`), SYNC)
    expect(await checkEntityExists(env, `Source:${P}twice-src`, create('Source', `${P}twice-src`))).toHaveLength(1)
  })

  it('a Source is keyed by id: created, changed, linked and deleted by it', async () => {
    await apply(`Unit:${P}su`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}su`, props: {} }], SYNC)
    await apply(`Source:${P}src`, [{ op: 'create-entity', kind: 'Source', slug: `${P}src`, props: { title: 'Rapport' },
      edges: [{ type: 'REFERENCED_IN', to: `Unit:${P}su` }] }], SYNC)
    const created = await props('Source', 'id', `${P}src`)
    expect(created).toMatchObject({ id: `${P}src`, title: 'Rapport' })
    expect(created).not.toHaveProperty('slug')
    const edge = await runCypher<{ n: number }>(env, `MATCH (:Source {id: $i})-[r:REFERENCED_IN]->(:Unit {slug: $u}) RETURN count(r) AS n`, { i: `${P}src`, u: `${P}su` })
    expect(Number(edge[0].n)).toBe(1)

    await apply(`Source:${P}src`, [{ op: 'set-props', props: { title: { from: 'Rapport', to: 'Rapport 2' } } }], SYNC)
    expect(await props('Source', 'id', `${P}src`)).toMatchObject({ title: 'Rapport 2' })
    await apply(`Source:${P}src`, [{ op: 'delete-entity' }], SYNC)
    expect(await props('Source', 'id', `${P}src`)).toBeNull()
  })

  it('delete-entity takes the entity\'s own text with it, and the notes that were about it, and nothing else (#187)', async () => {
    const q = (cypher: string, params: Record<string, unknown> = {}) => runCypher<{ n: number }>(env, cypher, params)
    const descs = async (ids: string[]) => Number((await q(`MATCH (d:Description) WHERE d.id IN $ids RETURN count(d) AS n`, { ids }))[0].n)
    // A unit and a person with a text each; the person has a note about the unit and a note about another unit; the unit has a name.
    await apply(`Unit:${P}del-u`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}del-u`, props: {}, descriptions: [{ order: 1, content: BLOCKS('Enhet.') }] }], SYNC)
    await apply(`Unit:${P}keep-u`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}keep-u`, props: {} }], SYNC)
    await apply(`Person:${P}del-p`, [{ op: 'create-entity', kind: 'Person', slug: `${P}del-p`, props: {}, descriptions: [{ order: 1, content: BLOCKS('Person.') }] }], SYNC)
    await runCypher(env, `
      MATCH (p:Person {slug: $p}), (u:Unit {slug: $u}), (k:Unit {slug: $k})
      CREATE (p)-[:MEMBER_OF]->(u), (p)-[:MEMBER_OF]->(k)
      CREATE (p)-[:HAS_MEMBERSHIP_NOTE]->(:Description {id: $n1, order: 1, content: $c})-[:ABOUT_UNIT]->(u)
      CREATE (p)-[:HAS_MEMBERSHIP_NOTE]->(:Description {id: $n2, order: 1, content: $c})-[:ABOUT_UNIT]->(k)
      CREATE (u)-[:HAS_NAME]->(:Name {id: $nm, value: 'Gammelt navn'})`,
      { p: `${P}del-p`, u: `${P}del-u`, k: `${P}keep-u`, n1: `desc:membership:${P}1`, n2: `desc:membership:${P}2`, nm: `${P}name-1`, c: BLOCKS('Notat.') })
    const own = (await q(`MATCH (:Unit {slug: $u})-[:HAS_CONTENT]->(d:Description) RETURN count(d) AS n`, { u: `${P}del-u` }))[0].n
    expect(Number(own)).toBe(1)

    // Deleting the unit: its text, its name and the note about it go; the person, their own text and the other note stay.
    await apply(`Unit:${P}del-u`, [{ op: 'delete-entity' }], SYNC)
    expect(await props('Unit', 'slug', `${P}del-u`)).toBeNull()
    expect(Number((await q(`MATCH (d:Description) WHERE d.content = $c AND NOT (d)--() RETURN count(d) AS n`, { c: BLOCKS('Enhet.') }))[0].n)).toBe(0)
    expect(await descs([`desc:membership:${P}1`])).toBe(0)
    expect(Number((await q(`MATCH (m:Name {id: $i}) RETURN count(m) AS n`, { i: `${P}name-1` }))[0].n)).toBe(0)
    expect(await descs([`desc:membership:${P}2`])).toBe(1)
    expect(await props('Person', 'slug', `${P}del-p`)).not.toBeNull()
    expect(Number((await q(`MATCH (:Person {slug: $p})-[:HAS_CONTENT]->(d:Description) RETURN count(d) AS n`, { p: `${P}del-p` }))[0].n)).toBe(1)

    // Deleting the person: their text and the note they own go with them.
    await apply(`Person:${P}del-p`, [{ op: 'delete-entity' }], SYNC)
    expect(await descs([`desc:membership:${P}2`])).toBe(0)
    expect(await props('Unit', 'slug', `${P}keep-u`)).not.toBeNull()

    // No Description made by this test is left without a connection.
    const orphans = await q(`MATCH (d:Description) WHERE NOT (d)--() AND (d.id STARTS WITH $a OR d.id CONTAINS $b) RETURN count(d) AS n`, { a: `desc:membership:${P}`, b: P })
    expect(Number(orphans[0].n)).toBe(0)
  })

  it('a slug in set-props renames the page: alias, links and description ids follow; a Unit, which has a page too, the same (#96)', async () => {
    const q = (cypher: string, params: Record<string, unknown> = {}) => runCypher<{ n: number }>(env, cypher, params)
    const link = (href: string) => JSON.stringify([{ _type: 'block', _key: 'b', markDefs: [{ _key: 'l', _type: 'link', href }], children: [{ _type: 'span', _key: 's', text: 'her', marks: ['l'] }] }])
    await apply(`Operation:${P}ren-a`, [{ op: 'create-entity', kind: 'Operation', slug: `${P}ren-a`, props: { canonicalName: 'A' }, descriptions: [{ order: 1, content: BLOCKS('Tekst.') }] }], SYNC)
    await apply(`Person:${P}ren-p`, [{ op: 'create-entity', kind: 'Person', slug: `${P}ren-p`, props: {}, descriptions: [{ order: 1, content: link(`/events/${P}ren-a`) }] }], SYNC)

    const summary = await apply(`Operation:${P}ren-a`, [
      { op: 'set-props', props: { slug: { from: `${P}ren-a`, to: `${P}ren-b` }, canonicalName: { from: 'A', to: 'B' } } },
    ], SYNC)
    expect(summary.appliedOps.join('|')).toMatch(/rename Operation:.*ren-a → .*ren-b \(1 descriptions, 1 links rewritten\)/)
    expect(await props('Operation', 'slug', `${P}ren-a`)).toBeNull()
    expect(await props('Operation', 'slug', `${P}ren-b`)).toMatchObject({ canonicalName: 'B' })
    expect(Number((await q(`MATCH (:SlugAlias {route: '/events/', slug: $o})-[:ALIAS_OF]->(:Operation {slug: $n}) RETURN count(*) AS n`, { o: `${P}ren-a`, n: `${P}ren-b` }))[0].n)).toBe(1)
    expect(Number((await q(`MATCH (d:Description {id: $id}) RETURN count(d) AS n`, { id: `desc:Operation:${P}ren-b:1` }))[0].n)).toBe(1)
    expect(Number((await q(`MATCH (:Person {slug: $p})-[:HAS_CONTENT]->(d:Description) WHERE d.content CONTAINS $h RETURN count(d) AS n`, { p: `${P}ren-p`, h: `/events/${P}ren-b` }))[0].n)).toBe(1)

    // A Unit has a page as well: its old address is kept.
    await apply(`Unit:${P}ren-u`, [{ op: 'create-entity', kind: 'Unit', slug: `${P}ren-u`, props: {} }], SYNC)
    await apply(`Unit:${P}ren-u`, [{ op: 'set-props', props: { slug: { from: `${P}ren-u`, to: `${P}ren-v` } } }], SYNC)
    expect(await props('Unit', 'slug', `${P}ren-v`)).not.toBeNull()
    expect(Number((await q(`MATCH (a:SlugAlias) WHERE a.slug = $s RETURN count(a) AS n`, { s: `${P}ren-u` }))[0].n)).toBe(1)
  })

  it('an event that changes kind and address in one go gets both', async () => {
    await apply(`Operation:${P}turn-a`, [{ op: 'create-entity', kind: 'Operation', slug: `${P}turn-a`, props: {} }], SYNC)
    await apply(`Operation:${P}turn-a`, [
      { op: 'set-props', props: { slug: { from: `${P}turn-a`, to: `${P}turn-b` } } },
      { op: 'set-kind', to: 'Incident' },
    ], SYNC)
    expect(await props('Incident', 'slug', `${P}turn-b`)).not.toBeNull()
    expect(await props('Operation', 'slug', `${P}turn-b`)).toBeNull()
  })

  it('a new page cannot take an old address, and deleting a page takes its old addresses with it (#96)', async () => {
    const count = async (cypher: string, params: Record<string, unknown>) => Number((await runCypher<{ n: number }>(env, cypher, params))[0].n)
    await apply(`Operation:${P}old-a`, [{ op: 'create-entity', kind: 'Operation', slug: `${P}old-a`, props: {} }], SYNC)
    await apply(`Operation:${P}old-a`, [{ op: 'set-props', props: { slug: { from: `${P}old-a`, to: `${P}old-b` } } }], SYNC)

    // `old-a` is an old address of `old-b`: an Incident (same /events/ address space) may not be created there.
    await expect(apply(`Incident:${P}old-a`, [{ op: 'create-entity', kind: 'Incident', slug: `${P}old-a`, props: {} }], SYNC)).rejects.toThrow(/gammelt navn/)
    expect(await props('Incident', 'slug', `${P}old-a`)).toBeNull()
    // Another address space is free.
    await apply(`Person:${P}old-a`, [{ op: 'create-entity', kind: 'Person', slug: `${P}old-a`, props: {} }], SYNC)
    expect(await props('Person', 'slug', `${P}old-a`)).not.toBeNull()

    await apply(`Operation:${P}old-b`, [{ op: 'delete-entity' }], SYNC)
    expect(await count(`MATCH (a:SlugAlias) WHERE a.slug STARTS WITH $p RETURN count(a) AS n`, { p: `${P}old-` })).toBe(0)
  })

  it('an outline: the archive records what was absorbed, and a changed text makes it stale with what it produced marked older', async () => {
    const slug = `${P}outline-b`
    await runCypher(env, `CREATE (o:Outline {slug: $s, canonicalName: 'Testoutline'}) CREATE (o)-[:HAS_CONTENT]->(:Description {id: $d, order: 1, content: $c})`,
      { s: slug, d: `desc:Outline:${slug}:1`, c: BLOCKS('Versjon en.') })

    const first = (await readOutlineVersion(env, slug))!
    expect(first).toMatchObject({ slug, state: 'new', absorbedSha: null, archivedAt: null })
    expect(first.contentSha).toBe(await outlineContentSha([{ order: 1, content: BLOCKS('Versjon en.') }]))

    // A bundle made from this version is accepted: it creates something, and the outline is archived.
    await apply(`Operation:${P}prod`, [{ op: 'create-entity', kind: 'Operation', slug: `${P}prod`, props: {} }], outline(first.contentSha, slug), `bundle:${P}d:t`)
    await apply(`Outline:${slug}`, [{ op: 'obsolete-outline', reason: 'fully absorbed' }], outline(first.contentSha, slug), `bundle:${P}d:t`)

    const absorbed = (await readOutlineVersion(env, slug))!
    expect(absorbed).toMatchObject({ state: 'absorbed', absorbedSha: first.contentSha, absorbedBundle: `bundle:${P}d:t`, archivedAt: AT })
    expect((await readProduced(env, slug, absorbed.contentSha)).entities).toEqual([
      { ref: `Operation:${P}prod`, originBundle: `bundle:${P}d:t`, originSha: first.contentSha, olderVersion: false },
    ])

    // The text changes.
    await runCypher(env, `MATCH (:Outline {slug: $s})-[:HAS_CONTENT]->(d:Description) SET d.content = $c`, { s: slug, c: BLOCKS('Versjon to.') })
    const stale = (await readOutlineVersion(env, slug))!
    expect(stale).toMatchObject({ state: 'stale', absorbedSha: first.contentSha })
    expect(stale.contentSha).not.toBe(first.contentSha)
    expect((await readProduced(env, slug, stale.contentSha)).entities.map(e => [e.ref, e.olderVersion])).toEqual([[`Operation:${P}prod`, true]])
  })

  it('the archive statement is valid on its own (accept.ts and accept-all.ts run it as it is)', async () => {
    const slug = `${P}outline-c`
    await runCypher(env, `CREATE (:Outline {slug: $s})`, { s: slug })
    const s = archiveOutlineStatement({ slug, at: AT, reason: 'r', sha: 'abc', bundleId: `bundle:${P}e:t` })
    await runCypher(env, s.statement, s.parameters)
    expect(await props('Outline', 'slug', slug)).toMatchObject({ archivedAt: AT, archivedReason: 'r', absorbedSha: 'abc', absorbedBundle: `bundle:${P}e:t` })
  })
})
