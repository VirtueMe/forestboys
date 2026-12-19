/**
 * The editor-only slug checks and admin queries (#384) against the local Neo4j: every query runs, a draft holds its
 * slug, and an alias counts as taken unless it is the page's own. Opt in with `npm run test:neo4j`. Localhost only;
 * touches only nodes whose slug, id or key starts with `zz-test-`.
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

function ask(name: string, params: Record<string, unknown>) {
  const q = QUERIES.get(name)!
  return runCypher<Record<string, unknown>>(env, q.cypher, { ...validateParams(q.params, params), drafts: true }, 'Read')
}

async function cleanup() {
  await runCypher(env, `
    MATCH (n) WHERE n.slug STARTS WITH $p OR n.id STARTS WITH $p OR n.key STARTS WITH $p
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    DETACH DELETE d, n`, { p: P })
}

describe.skipIf(!ENABLED)('slug checks and admin queries, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (:Person {slug: $person, state: 'draft', canonicalName: 'Zz Searchable Draft'})
      CREATE (inc:Incident {slug: $inc, state: 'published'})
      CREATE (op:Operation {slug: $op, codeName: 'Zz Code'})
      CREATE (op)-[:IN_DISTRICT]->(:Unit {slug: $unit, canonicalName: 'Zz District', state: 'draft'})
      CREATE (:Operation {slug: $parent, canonicalName: 'Zz Parent', state: 'draft'})-[:RELATED_TO {kind: 'contains'}]->(op)
      CREATE (a:SlugAlias {route: '/events/', slug: $old})-[:ALIAS_OF]->(inc)
      CREATE (:Source {id: $src, title: 'Zz Findable Title'})
      CREATE (:Role {key: $role})-[:HAS_CONTENT]->(:Description {order: 1, content: 'x'})`,
      { person: s('p'), inc: s('inc'), op: s('op'), unit: s('unit'), parent: s('parent'), old: s('old'), src: s('src'), role: s('role') })
  })
  afterAll(async () => { if (ENABLED) await cleanup() })

  it('a draft still holds its slug', async () => {
    expect(await ask('slug.person', { slug: s('p') })).toHaveLength(1)
    expect(await ask('slug.person', { slug: s('free') })).toHaveLength(0)
  })

  it('an event slug is taken by an Incident or an Operation', async () => {
    expect(await ask('slug.event', { slug: s('inc') })).toHaveLength(1)
    expect(await ask('slug.event', { slug: s('op') })).toHaveLength(1)
  })

  it('an old address is taken unless it is the page\'s own', async () => {
    expect(await ask('slug.event', { slug: s('old') })).toHaveLength(1)
    expect(await ask('slug.event', { slug: s('old'), own: s('inc') })).toHaveLength(0)
    expect(await ask('slug.outline', { slug: s('old') })).toHaveLength(0)
  })

  it('the links of an event in a proposal preview: its districts and the events that contain it, drafts too', async () => {
    expect(await ask('admin.eventDistricts', { slug: s('op') })).toEqual([{ slug: s('unit'), name: 'Zz District' }])
    expect(await ask('admin.eventParents', { slug: s('op') })).toEqual([{ slug: s('parent'), name: 'Zz Parent' }])
    expect(await ask('admin.eventParents', { slug: s('inc') })).toEqual([])
    expect(await ask('admin.eventDistricts', { slug: s('inc') })).toEqual([])
  })

  it('an event is named by its code name first', async () => {
    expect(await ask('entityname.operation', { slugs: [s('op'), s('parent')] })).toEqual(
      expect.arrayContaining([{ slug: s('op'), name: 'Zz Code' }, { slug: s('parent'), name: 'Zz Parent' }]))
  })

  it('the person search of the text editor finds a person by part of the name, drafts too, in name order', async () => {
    expect(await ask('picker.personSearch', { q: 'ZZ SEARCHABLE' })).toEqual([{ slug: s('p'), name: 'Zz Searchable Draft' }])
    expect(await ask('picker.personSearch', { q: s('none') })).toEqual([])
  })

  it('the state of an entity; one without state is published (#373)', async () => {
    expect(await ask('admin.entityState', { kind: 'person', slug: s('p') })).toEqual([{ state: 'draft' }])
    expect(await ask('admin.entityState', { kind: 'event', slug: s('op') })).toEqual([{ state: 'published' }])
    expect(await ask('admin.entityState', { kind: 'person', slug: s('free') })).toEqual([])
  })

  it('counts the published entities that link to one, not the drafts (#373)', async () => {
    await runCypher(env, `
      MATCH (op:Operation {slug: $op})
      CREATE (:Person {slug: $a, state: 'published'})-[:PARTICIPATED_IN]->(op)
      CREATE (:Person {slug: $b})-[:PARTICIPATED_IN]->(op)
      CREATE (:Person {slug: $c, state: 'draft'})-[:PARTICIPATED_IN]->(op)`,
      { op: s('op'), a: s('lp1'), b: s('lp2'), c: s('lp3') })
    const rows = await ask('admin.entityLinkedFrom', { kind: 'event', slug: s('op') })
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].linked)).toBe(2)   // the draft unit, the draft parent and the draft person do not count
  })

  it('every other query runs', async () => {
    for (const kind of ['unit', 'organization', 'location', 'station', 'transport', 'equipment', 'outline']) {
      await ask(`slug.${kind}`, { slug: s('none') })
    }
    for (const name of ['admin.ranks', 'admin.rankBranches', 'admin.countryCodes', 'admin.reviewItems']) await ask(name, {})
    expect(await ask('source.search', { q: 'zz findable' })).toHaveLength(1)
    expect(await ask('admin.roleSections', { key: s('role') })).toHaveLength(1)
  })
})
