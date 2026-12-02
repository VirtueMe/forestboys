/**
 * The Person, Unit and Organization queries against the local Neo4j (#378): every query runs (invalid Cypher fails
 * here, not in a browser), and the draft rule holds for the page's own node and for what it lists.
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

function ask(name: string, params: Record<string, unknown>, drafts: boolean) {
  const q = QUERIES.get(name)!
  return runCypher<Record<string, unknown>>(env, q.cypher, { ...validateParams(q.params, params), drafts }, 'Read')
}

async function cleanup() {
  await runCypher(env, `
    MATCH (n) WHERE n.slug STARTS WITH $p OR n.id STARTS WITH $p
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    DETACH DELETE d, n`, { p: P })
}

describe.skipIf(!ENABLED)('person, unit and organization queries, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (org:Organization {slug: $org, canonicalName: 'Org', state: 'published'})
      CREATE (orgDraft:Organization {slug: $orgDraft, canonicalName: 'Draft org', state: 'draft'})
      CREATE (unit:Unit {slug: $unit, canonicalName: 'Unit', state: 'published'})-[:PART_OF]->(org)
      CREATE (subDraft:Unit {slug: $subDraft, canonicalName: 'Draft sub', state: 'draft'})-[:PART_OF]->(unit)
      CREATE (sub:Unit {slug: $sub, canonicalName: 'Sub'})-[:PART_OF]->(unit)
      CREATE (p:Person {slug: $person, canonicalName: 'Person', state: 'published'})-[:MEMBER_OF]->(unit)
      CREATE (pd:Person {slug: $personDraft, canonicalName: 'Draft person', state: 'draft'})-[:MEMBER_OF]->(unit)
      CREATE (img:Source {id: $img, url: 'https://example.test/a.jpg', state: 'published'})
      CREATE (imgDraft:Source {id: $imgDraft, url: 'https://example.test/b.jpg', state: 'draft'})
      CREATE (p)-[:HAS_IMAGE {isHero: true}]->(img)
      CREATE (p)-[:HAS_IMAGE]->(imgDraft)
      CREATE (p)-[:REFERENCED_IN]->(img)
      CREATE (p)-[:REFERENCED_IN]->(imgDraft)
      CREATE (unit)-[:HAS_IMAGE]->(img)
      CREATE (subDraft)-[:HAS_IMAGE]->(img)
    `, {
      org: s('org'), orgDraft: s('org-draft'), unit: s('unit'), subDraft: s('sub-draft'), sub: s('sub'),
      person: s('person'), personDraft: s('person-draft'), img: s('img'), imgDraft: s('img-draft'),
    })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('every query of the three areas runs', async () => {
    const names = [...QUERIES.keys()].filter(n => /^(person|unit|organization)\./.test(n))
    expect(names.length).toBe(22)
    for (const name of names) {
      const q = QUERIES.get(name)!
      const params = Object.fromEntries(Object.keys(q.params).map(k => [k, s('none')]))
      await expect(ask(name, params, false)).resolves.toBeDefined()
      await expect(ask(name, params, true)).resolves.toBeDefined()
    }
  })

  it('a draft page is hidden from a visitor and shown to an editor', async () => {
    expect(await ask('organization.bySlug', { slug: s('org-draft') }, false)).toEqual([])
    expect(await ask('organization.bySlug', { slug: s('org-draft') }, true)).toHaveLength(1)
    expect(await ask('organization.bySlug', { slug: s('org') }, false)).toHaveLength(1)
  })

  it('a unit lists no draft sub-unit or member to a visitor, and a node without state counts as published', async () => {
    const subs = (d: boolean) => ask('unit.subUnits', { slug: s('unit') }, d).then(r => r.map(x => x.slug))
    expect(await subs(false)).toEqual([s('sub')])
    expect((await subs(true)).sort()).toEqual([s('sub'), s('sub-draft')].sort())

    const members = (d: boolean) => ask('unit.members', { slug: s('unit') }, d).then(r => r.map(x => x.slug))
    expect(await members(false)).toEqual([s('person')])
    expect((await members(true)).sort()).toEqual([s('person'), s('person-draft')].sort())
  })

  it('a person shows no draft Source as reference, hero or gallery image to a visitor', async () => {
    const refs = (d: boolean) => ask('person.references', { slug: s('person') }, d).then(r => r.map(x => x.id).sort())
    expect(await refs(false)).toEqual([s('img')])
    expect(await refs(true)).toEqual([s('img'), s('img-draft')].sort())

    // The same Source can surface through several hops (the composable dedupes by URL), so compare sets.
    const gallery = (d: boolean) => ask('person.gallery', { slug: s('person') }, d).then(r => [...new Set(r.map(x => x.url))].sort())
    expect(await gallery(false)).toEqual(['https://example.test/a.jpg'])
    expect(await gallery(true)).toEqual(['https://example.test/a.jpg', 'https://example.test/b.jpg'])
  })

  it('the organization gallery shows a draft sub-unit\'s image to an editor only', async () => {
    // The member's own image comes through the unit too (bucket 4), so the person is in both lists.
    const subjects = (d: boolean) => ask('organization.gallery', { slug: s('org') }, d).then(r => [...new Set(r.map(x => x.subjectSlug))].sort())
    expect(await subjects(false)).toEqual([s('person'), s('unit')].sort())
    expect(await subjects(true)).toEqual([s('person'), s('sub-draft'), s('unit')].sort())
  })
})
