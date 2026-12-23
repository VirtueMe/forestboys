/**
 * The Person, Unit, Organization (#378) and Event, Transport, Equipment (#379) queries against the local Neo4j: every query runs (invalid Cypher fails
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
      CREATE (op:Operation {slug: $op, codeName: 'Op', state: 'published'})
      CREATE (opDraft:Operation {slug: $opDraft, codeName: 'Draft op', state: 'draft'})
      CREATE (loc:Location {slug: $loc, canonicalName: 'Loc', state: 'published'})
      CREATE (locDraft:Location {slug: $locDraft, canonicalName: 'Draft loc', state: 'draft'})
      CREATE (op)-[:FROM]->(loc), (op)-[:TO]->(locDraft)
      CREATE (op)-[:REFERENCED_IN]->(img), (op)-[:REFERENCED_IN]->(imgDraft)
      CREATE (opDraft)-[:FROM]->(loc)
      CREATE (boat:Transport {slug: $boat, canonicalName: 'Boat', state: 'published'})
      CREATE (op)-[:USED]->(boat), (opDraft)-[:USED]->(boat)
      CREATE (boat)-[:HAS_IMAGE]->(img), (boat)-[:HAS_IMAGE]->(imgDraft)
      CREATE (p)-[:PARTICIPATED_IN]->(op), (pd)-[:PARTICIPATED_IN]->(op)
      CREATE (p)-[:SERVED_AS]->(:CrewAssignment {id: $boat + '-a1', role: 'skipper'})-[:ABOARD]->(boat)
      CREATE (pd)-[:SERVED_AS]->(:CrewAssignment {id: $boat + '-a2', role: 'cook'})-[:ABOARD]->(boat)
      WITH op, p, pd, boat
      MATCH (a1:CrewAssignment {role: 'skipper'})-[:ABOARD]->(boat), (a2:CrewAssignment {id: $boat + '-a2', role: 'cook'})-[:ABOARD]->(boat)
      CREATE (a1)-[:ON_EVENT]->(op), (a2)-[:ON_EVENT]->(op)
      CREATE (eq:EquipmentType {slug: $eq, canonicalName: 'Eq', state: 'draft'})
      WITH DISTINCT 1 AS one
      MATCH (mentioned:Person {slug: $person})
      CREATE (:Outline {slug: $outline, canonicalName: 'Outline'})-[:MENTIONS]->(mentioned)
      CREATE (:Outline {slug: $outlineDraft, title: 'Draft outline', state: 'draft'})-[:MENTIONS]->(mentioned)
    `, {
      op: s('op'), opDraft: s('op-draft'), loc: s('loc'), locDraft: s('loc-draft'), boat: s('boat'), eq: s('eq'),
      org: s('org'), orgDraft: s('org-draft'), unit: s('unit'), subDraft: s('sub-draft'), sub: s('sub'),
      person: s('person'), personDraft: s('person-draft'), img: s('img'), imgDraft: s('img-draft'),
      outline: s('outline'), outlineDraft: s('outline-draft'),
    })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('every query of the three areas runs', async () => {
    const names = [...QUERIES.keys()].filter(n => /^(person|unit|organization|event|transport|equipment)\./.test(n))
    expect(names.length).toBe(23 + 1 + 14 + 6 + 4 + 5)   // + event.head, incidentAt{Location,Station}, {operation,incident}People (#381)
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

  it('a person lists the outlines that mention them, a draft one to an editor only (#552)', async () => {
    const outlines = (d: boolean) => ask('person.outlines', { slug: s('person') }, d).then(r => r.map(x => x.slug))
    expect(await outlines(false)).toEqual([s('outline')])
    expect(await outlines(true)).toEqual([s('outline-draft'), s('outline')])
  })

  it('the organization gallery shows a draft sub-unit\'s image to an editor only', async () => {
    // The member's own image comes through the unit too (bucket 4), so the person is in both lists.
    const subjects = (d: boolean) => ask('organization.gallery', { slug: s('org') }, d).then(r => [...new Set(r.map(x => x.subjectSlug))].sort())
    expect(await subjects(false)).toEqual([s('person'), s('unit')].sort())
    expect(await subjects(true)).toEqual([s('person'), s('sub-draft'), s('unit')].sort())
  })

  it('an event page names no draft place or Source to a visitor', async () => {
    const to = (d: boolean) => ask('event.operationToLocation', { slug: s('op') }, d).then(r => r.map(x => x.slug))
    expect(await to(false)).toEqual([])
    expect(await to(true)).toEqual([s('loc-draft')])
    const links = (d: boolean) => ask('event.operationLinks', { slug: s('op') }, d).then(r => r.map(x => x.id).sort())
    expect(await links(false)).toEqual([s('img')])
    expect(await links(true)).toEqual([s('img'), s('img-draft')].sort())
  })

  it('an event lists its sources as the person page does: nb.no-backed first, then type, then title (#13)', async () => {
    await runCypher(env, `
      CREATE (op:Operation {slug: $op, codeName: 'Order', state: 'published'})
      WITH op UNWIND $sources AS src
      CREATE (s:Source) SET s = src
      CREATE (op)-[:REFERENCED_IN]->(s)`, {
      op: s('op-order'),
      sources: [
        { id: s('web-a'),  type: 'website', title: 'A', url: 'https://example.test/1' },
        { id: s('book-z'), type: 'book',    title: 'Z', url: 'https://example.test/2' },
        { id: s('book-b'), type: 'book',    title: 'B', url: 'https://example.test/3' },
        { id: s('nb'),     type: 'website', title: 'Y', url: 'https://example.test/4', nbBacked: true },
      ],
    })
    const ids = await ask('event.operationLinks', { slug: s('op-order') }, false).then(r => r.map(x => x.id))
    expect(ids).toEqual([s('nb'), s('book-b'), s('book-z'), s('web-a')])
  })

  it('a draft event is hidden from a visitor, also by its kind-less lookup', async () => {
    expect(await ask('event.bySlug', { slug: s('op-draft') }, false)).toEqual([])
    expect(await ask('event.bySlug', { slug: s('op-draft') }, true)).toHaveLength(1)
    expect(await ask('event.operationFromLocation', { slug: s('op-draft') }, false)).toEqual([])
    // The label is fixed by the name: an operation is not found as an incident.
    expect(await ask('event.incidentFromLocation', { slug: s('op') }, true)).toEqual([])
  })

  it('a transport lists no draft event, crew member or image to a visitor', async () => {
    const events = (d: boolean) => ask('transport.events', { slug: s('boat') }, d).then(r => r.map(x => x.slug).sort())
    expect(await events(false)).toEqual([s('op')])
    expect(await events(true)).toEqual([s('op'), s('op-draft')].sort())
    const crew = (d: boolean) => ask('transport.eventCrew', { slug: s('boat') }, d).then(r => r.map(x => x.personSlug).sort())
    expect(await crew(false)).toEqual([s('person')])
    expect(await crew(true)).toEqual([s('person'), s('person-draft')].sort())
    const gallery = (d: boolean) => ask('transport.gallery', { slug: s('boat') }, d).then(r => r.map(x => x.url).sort())
    expect(await gallery(false)).toEqual(['https://example.test/a.jpg'])
    expect(await gallery(true)).toHaveLength(2)
  })

  it('a draft equipment page is hidden from a visitor', async () => {
    expect(await ask('equipment.bySlug', { slug: s('eq') }, false)).toEqual([])
    expect(await ask('equipment.bySlug', { slug: s('eq') }, true)).toHaveLength(1)
  })
})
