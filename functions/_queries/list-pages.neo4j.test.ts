/**
 * The list, registry and start-up queries (#381) against the local Neo4j: every query runs (invalid Cypher fails
 * here, not in a browser), and the draft rule holds for the node a list is about and for every node it names.
 * Opt in with `npm run test:neo4j`. Localhost only; touches only nodes whose slug or id starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '../_lib/neo4j.ts'
import { QUERIES } from './registry.ts'
import { validateParams } from './define.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const s = (n: string) => `${P}${n}`
const DATE = '1999-01-01'

function ask(name: string, params: Record<string, unknown>, drafts: boolean) {
  const q = QUERIES.get(name)!
  return runCypher<Record<string, unknown>>(env, q.cypher, { ...validateParams(q.params, params), drafts }, 'Read')
}
const mine = (rows: Record<string, unknown>[], key = 'slug') => rows.map(r => r[key]).filter(v => String(v).startsWith(P)).map(String).sort()

async function cleanup() {
  await runCypher(env, `
    MATCH (n) WHERE n.slug STARTS WITH $p OR n.id STARTS WITH $p OR n.key STARTS WITH $p
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    DETACH DELETE d, n`, { p: P })
}

const NEW = /^(registre|sitecache|eventlist|eventday|page|role|entityname)\./

describe.skipIf(!ENABLED)('list, registry and start-up queries, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (op:Operation {slug: $op, codeName: 'Op', date: $date, state: 'published'})
      CREATE (opDraft:Operation {slug: $opDraft, codeName: 'Draft op', date: $date, state: 'draft'})
      CREATE (inc:Incident {slug: $inc, canonicalName: 'Inc', date: $date})
      CREATE (before:Operation {slug: $before, codeName: 'Before', date: '1998-12-31', state: 'draft'})
      CREATE (after:Operation {slug: $after, codeName: 'After', date: '1999-01-02', state: 'published'})
      CREATE (loc:Location {slug: $loc, id: $loc + '-id', canonicalName: 'Loc', lat: 60, lng: 10, state: 'published'})
      CREATE (locDraft:Location {slug: $locDraft, canonicalName: 'Draft loc', lat: 61, lng: 11, state: 'draft'})
      CREATE (op)-[:FROM]->(loc), (opDraft)-[:FROM]->(loc), (op)-[:FROM]->(locDraft)
      CREATE (p:Person {slug: $person, canonicalName: 'Person', state: 'published'})
      CREATE (pd:Person {slug: $personDraft, canonicalName: 'Draft person', state: 'draft'})
      CREATE (p)-[:PARTICIPATED_IN {order: 1}]->(op), (pd)-[:PARTICIPATED_IN {order: 2}]->(op), (p)-[:PARTICIPATED_IN]->(opDraft)
      CREATE (org:Organization {slug: $org, canonicalName: 'Org', color: '#123456', state: 'published'})
      CREATE (orgDraft:Organization {slug: $orgDraft, canonicalName: 'Draft org', color: '#654321', state: 'draft'})
      CREATE (op)-[:ORCHESTRATED_BY]->(orgDraft), (inc)-[:ORCHESTRATED_BY]->(org)
      CREATE (img:Source {id: $img, url: 'https://example.test/a.jpg', state: 'published'})
      CREATE (imgDraft:Source {id: $imgDraft, url: 'https://example.test/b.jpg', state: 'draft'})
      CREATE (op)-[:HAS_IMAGE]->(imgDraft)
      CREATE (inc)-[:HAS_IMAGE]->(imgDraft)
      CREATE (page:Page {slug: $page})-[:HAS_CARD]->(c:Card {id: $card, order: 1, kind: 'text'})
      CREATE (c)-[:HAS_HERO_IMAGE]->(imgDraft)
      CREATE (role:Role {key: $role, name: 'Role', scopes: ['crew']})-[:HAS_CONTENT]->(d:Description {order: 1, content: '[]'})
      CREATE (d)-[:CITES]->(img), (d)-[:CITES]->(imgDraft)
    `, {
      op: s('op'), opDraft: s('op-draft'), inc: s('inc'), before: s('before'), after: s('after'), date: DATE,
      loc: s('loc'), locDraft: s('loc-draft'), person: s('person'), personDraft: s('person-draft'),
      org: s('org'), orgDraft: s('org-draft'), img: s('img'), imgDraft: s('img-draft'),
      page: s('page'), card: s('card'), role: s('role'),
    })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('every new query runs', async () => {
    const names = [...QUERIES.keys()].filter(n => NEW.test(n))
    expect(names.length).toBe(11 + 7 + 1 + 3 + 1 + 1 + 12)
    for (const name of names) {
      const q = QUERIES.get(name)!
      const params = Object.fromEntries(Object.entries(q.params).map(([k, t]) => [k, typeof t === 'object' && 'list' in t ? [s('none')] : s('none')]))
      await expect(ask(name, params, false)).resolves.toBeDefined()
      await expect(ask(name, params, true)).resolves.toBeDefined()
    }
  })

  it('a registry lists no draft entity to a visitor', async () => {
    const people = (d: boolean) => ask('registre.people', {}, d).then(r => mine(r))
    expect(await people(false)).toEqual([s('person')])
    expect(await people(true)).toEqual([s('person'), s('person-draft')].sort())
    const ops = (d: boolean) => ask('registre.operations', {}, d).then(r => mine(r))
    expect(await ops(false)).toEqual([s('after'), s('op')].sort())
    expect(await ops(true)).toEqual([s('after'), s('before'), s('op'), s('op-draft')].sort())
  })

  it('the event list names no draft event, organization or photograph to a visitor', async () => {
    const list = (d: boolean) => ask('eventlist.all', {}, d)
    expect(mine(await list(false))).toEqual([s('after'), s('inc'), s('op')].sort())
    expect(mine(await list(true))).toContain(s('op-draft'))
    const row = (d: boolean) => list(d).then(r => r.find(x => x.slug === s('op'))!)
    expect((await row(false)).organization).toBeNull()
    expect((await row(true)).organization).toBe('Draft org')
    expect((await row(false)).thumbnailUrl).toBeNull()
    expect((await row(true)).thumbnailUrl).toBe('https://example.test/b.jpg')
  })

  it('the start-up lists keep a draft out of a visitor\'s cache, as a node and as an event of another node', async () => {
    const locs = (d: boolean) => ask('sitecache.locations', {}, d).then(r => r.filter(x => x.slug === s('loc') || x.slug === s('loc-draft')))
    expect((await locs(false)).map(x => x.slug)).toEqual([s('loc')])
    expect((await locs(true)).map(x => x.slug).sort()).toEqual([s('loc'), s('loc-draft')].sort())
    const events = (d: boolean) => locs(d).then(r => (r.find(x => x.slug === s('loc'))!.events as { slug: string }[]).map(e => e.slug).sort())
    expect(await events(false)).toEqual([s('op')])
    expect(await events(true)).toEqual([s('op'), s('op-draft')].sort())

    const personEvents = (d: boolean) => ask('sitecache.people', {}, d).then(r => (r.find(x => x.slug === s('person'))!.events as { slug: string }[]).map(e => e.slug).sort())
    expect(await personEvents(false)).toEqual([s('op')])
    expect(await personEvents(true)).toEqual([s('op'), s('op-draft')].sort())

    const lean = (d: boolean) => ask('sitecache.events', {}, d).then(r => mine(r))
    expect(await lean(false)).toEqual([s('after'), s('inc'), s('op')].sort())
    const colors = (d: boolean) => ask('sitecache.orgColors', {}, d).then(r => r.map(x => x.name))
    expect(await colors(false)).not.toContain('Draft org')
    expect(await colors(true)).toContain('Draft org')
  })

  it('a place made in the app has its own id in the start-up list (#562)', async () => {
    const rows = await ask('sitecache.locations', {}, false)
    expect(rows.find(x => x.slug === s('loc'))!._id).toBe(s('loc') + '-id')
  })

  it('the day panel finds the events of a date, and the nearest dates with any, without drafts for a visitor', async () => {
    const day = (d: boolean) => ask('eventday.byDate', { date: DATE }, d).then(r => r.map(x => `${String(x.slug)}:${String(x.kind)}`).sort())
    expect(await day(false)).toEqual([`${s('inc')}:incident`, `${s('op')}:operation`].sort())
    expect(await day(true)).toEqual([`${s('inc')}:incident`, `${s('op')}:operation`, `${s('op-draft')}:operation`].sort())
    expect((await ask('eventday.next', { date: DATE }, false))[0].d).toBe('1999-01-02')
    // The day before is a draft: a visitor steps past it, an editor to it.
    expect((await ask('eventday.prev', { date: DATE }, true))[0].d).toBe('1998-12-31')
    expect((await ask('eventday.prev', { date: DATE }, false))[0].d).not.toBe('1998-12-31')
  })

  it('the event panel\'s head and people leave out a draft organization and a draft person for a visitor', async () => {
    const head = (d: boolean) => ask('event.head', { slug: s('op') }, d).then(r => r[0])
    expect((await head(false)).kind).toBe('operation')
    expect((await head(false)).organization).toBeNull()
    expect((await head(true)).organization).toBe('Draft org')
    expect(await ask('event.head', { slug: s('op-draft') }, false)).toEqual([])
    const people = (d: boolean) => ask('event.operationPeople', { slug: s('op') }, d).then(r => r.map(x => x.slug))
    expect(await people(false)).toEqual([s('person')])
    expect(await people(true)).toEqual([s('person'), s('person-draft')])
  })

  it('a page card shows no draft hero image, and a role names no draft Source, to a visitor', async () => {
    const hero = (d: boolean) => ask('page.cards', { slug: s('page') }, d).then(r => r[0].imageUrl)
    expect(await hero(false)).toBeNull()
    expect(await hero(true)).toBe('https://example.test/b.jpg')
    const cited = (d: boolean) => ask('role.all', {}, d).then(r => (r.find(x => x.key === s('role'))!.sourceIds as string[]).sort())
    expect(await cited(false)).toEqual([s('img')])
    expect(await cited(true)).toEqual([s('img'), s('img-draft')].sort())
  })

  it('an entity name is found by kind, from the list of slugs', async () => {
    const names = (kind: string, key: string) => ask(`entityname.${kind}`, { slugs: [key] }, true).then(r => r.map(x => x.name))
    expect(await names('person', s('person-draft'))).toEqual(['Draft person'])
    expect(await names('source', s('img'))).toEqual([null])                      // found by id; this one has no title, so the caller shows the id
    expect(await names('person', s('loc'))).toEqual([])                         // not a Person
  })
})
