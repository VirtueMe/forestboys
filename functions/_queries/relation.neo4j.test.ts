/**
 * The relation lists and pickers (#383) against the local Neo4j: every query runs (invalid Cypher fails here, not in
 * an editor), the lists hold what the editors save, and a draft is left out for a visitor: the entity, the link to
 * it, and a Source a note cites.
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
const slugs = (rows: Record<string, unknown>[], key = 'targetSlug') => rows.map(r => String(r[key])).sort()

async function cleanup() {
  await runCypher(env, `
    MATCH (n) WHERE n.slug STARTS WITH $p OR n.id STARTS WITH $p OR n.stayId STARTS WITH $p
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    DETACH DELETE d, n`, { p: P })
  await runCypher(env, `MATCH (d:Description) WHERE d.stayId STARTS WITH $p OR d.content STARTS WITH $p DETACH DELETE d`, { p: P })
}

const AREA = /^(relation|picker)\./

describe.skipIf(!ENABLED)('relation lists and pickers, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (p:Person {slug: $p, canonicalName: 'Person', state: 'published'})
      CREATE (pd:Person {slug: $pd, canonicalName: 'Draft person', state: 'draft'})
      CREATE (u:Unit {slug: $u, canonicalName: 'Unit', state: 'published'})
      CREATE (ud:Unit {slug: $ud, canonicalName: 'Draft unit', state: 'draft'})
      CREATE (p)-[:MEMBER_OF {role: 'leader', startDate: '1942'}]->(u), (p)-[:MEMBER_OF]->(ud), (pd)-[:MEMBER_OF {order: 1}]->(u), (p)-[:MEMBER_OF {order: 2}]->(u)
      CREATE (img:Source {id: $img, url: 'https://example.test/a', state: 'published'})
      CREATE (imgd:Source {id: $imgd, url: 'https://example.test/b', state: 'draft'})
      CREATE (p)-[:HAS_MEMBERSHIP_NOTE]->(d:Description {content: $content, order: 1})-[:ABOUT_UNIT]->(u)
      CREATE (d)-[:CITES {inline: true}]->(img), (d)-[:CITES {inline: false}]->(imgd), (d)-[:SOURCED_FROM]->(imgd)
      CREATE (op:Operation {slug: $op, codeName: 'Op', state: 'published'})
      CREATE (opd:Operation {slug: $opd, codeName: 'Draft op', state: 'draft'})
      CREATE (inc:Incident {slug: $inc, title: 'Inc', date: '1943-01-01', state: 'published'})
      CREATE (p)-[:PARTICIPATED_IN {order: 2}]->(op), (pd)-[:PARTICIPATED_IN {order: 1}]->(op), (p)-[:PARTICIPATED_IN]->(opd)
      CREATE (op)-[:RELATED_TO {kind: 'contains'}]->(inc), (op)-[:RELATED_TO {kind: 'contains'}]->(opd)
      CREATE (loc:Location {slug: $loc, canonicalName: 'Loc', state: 'published'})
      CREATE (locd:Location {slug: $locd, canonicalName: 'Draft loc', state: 'draft'})
      CREATE (op)-[:FROM]->(loc), (op)-[:TO]->(locd)
      CREATE (p)-[:STATIONED_AT {id: $stay, role: 'x', startDate: '1944'}]->(loc), (pd)-[:STATIONED_AT {id: $stayd}]->(loc)
      CREATE (p)-[:HAS_STATIONED_NOTE]->(:Description {stayId: $stay, content: $content, order: 1})
      CREATE (boat:Transport {slug: $boat, canonicalName: 'Boat', state: 'published'})
      CREATE (op)-[:USED {order: 1}]->(boat)
      CREATE (p)-[:SERVED_AS]->(:CrewAssignment {id: $crew, role: 'skipper'})-[:ABOARD]->(boat)
      CREATE (p)-[:CREW_OF {id: $crewof, role: 'skipper'}]->(boat), (pd)-[:CREW_OF {id: $crewofd, role: 'cook'}]->(boat)
      CREATE (o:Outline {slug: $ol, canonicalName: 'Outline', state: 'published'})
      CREATE (o)-[:MENTIONS]->(p), (o)-[:MENTIONS]->(pd)
      CREATE (rank:Rank {slug: $rank, canonicalName: 'Kaptein', tier: 5})
      CREATE (p)-[:HELD_RANK {id: $held, from: '1943', acting: true}]->(rank)
      CREATE (e1:EquipmentType {slug: $e1, canonicalName: 'E1', state: 'published'})
      CREATE (e2:EquipmentType {slug: $e2, canonicalName: 'E2', state: 'draft'})
      CREATE (e1)-[:PAIRED_WITH]->(e2)
    `, {
      p: s('p'), pd: s('pd'), u: s('u'), ud: s('ud'), img: s('img'), imgd: s('imgd'), content: `${P}[]`,
      op: s('op'), opd: s('opd'), inc: s('inc'), loc: s('loc'), locd: s('locd'), stay: s('stay'), stayd: s('stayd'),
      boat: s('boat'), crew: s('crew'), crewof: s('crewof'), crewofd: s('crewofd'), ol: s('ol'), rank: s('rank'), held: s('held'),
      e1: s('e1'), e2: s('e2'),
    })
    // The crew assignment belongs to the event.
    await runCypher(env, `
      MATCH (a:CrewAssignment {id: $crew}), (op:Operation {slug: $op})
      CREATE (a)-[:ON_EVENT]->(op)`, { crew: s('crew'), op: s('op') })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('every relation list and picker runs', async () => {
    const names = [...QUERIES.keys()].filter(n => AREA.test(n))
    expect(names.length).toBe(32 + 13)
    for (const name of names) {
      const q = QUERIES.get(name)!
      const params = Object.fromEntries(Object.keys(q.params).map(k => [k, s('none')]))
      await expect(ask(name, params, false)).resolves.toBeDefined()
      await expect(ask(name, params, true)).resolves.toBeDefined()
    }
  })

  it('every picker is for editors, every list is public', () => {
    for (const q of QUERIES.values()) {
      if (q.name.startsWith('picker.')) expect(q.access, q.name).toBe('editor')
      if (q.name.startsWith('relation.')) expect(q.access, q.name).toBe('public')
    }
  })

  it('a membership list leaves out a draft unit, and a note cites no draft Source, for a visitor', async () => {
    const units = (d: boolean) => ask('relation.personMemberships', { slug: s('p') }, d)
    expect(slugs(await units(false))).toEqual([s('u'), s('u')])      // two edges to the published unit
    expect(slugs(await units(true))).toEqual([s('u'), s('u'), s('ud')].sort())
    const note = async (d: boolean) => {
      const row = (await units(d)).find(r => (r.sections as unknown[]).length > 0)!
      const sec = (row.sections as { citations: { sourceId: string }[]; sourcedFrom: { id: string } | null }[])[0]
      return { cited: sec.citations.map(c => c.sourceId).sort(), from: sec.sourcedFrom?.id ?? null }
    }
    expect(await note(false)).toEqual({ cited: [s('img')], from: null })
    expect(await note(true)).toEqual({ cited: [s('img'), s('imgd')].sort(), from: s('imgd') })
  })

  it('a unit lists its members in the order an editor set, without a draft person for a visitor', async () => {
    const members = (d: boolean) => ask('relation.unitMembers', { slug: s('u') }, d).then(r => slugs(r))
    expect(await members(false)).toEqual([s('p'), s('p')])
    expect(await members(true)).toEqual([s('p'), s('p'), s('pd')].sort())
    const order = await ask('relation.unitMembers', { slug: s('u') }, true).then(r => r.map(x => x.targetSlug))
    expect(order[0]).toBe(s('pd'))                                    // order: 1 comes first
  })

  it('an event lists its people by order, its sub-events, places and transport without drafts for a visitor', async () => {
    const persons = (d: boolean) => ask('relation.operationPersons', { slug: s('op') }, d).then(r => r.map(x => x.targetSlug))
    expect(await persons(false)).toEqual([s('p')])
    expect(await persons(true)).toEqual([s('pd'), s('p')])           // the draft person has order 1
    const sub = (d: boolean) => ask('relation.operationIncidents', { slug: s('op') }, d).then(r => slugs(r))
    expect(await sub(false)).toEqual([s('inc')])
    const to = (d: boolean) => ask('relation.operationToLocation', { slug: s('op') }, d).then(r => slugs(r))
    expect(await to(false)).toEqual([])
    expect(await to(true)).toEqual([s('locd')])
    expect(slugs(await ask('relation.operationFromLocation', { slug: s('op') }, false))).toEqual([s('loc')])
    expect(slugs(await ask('relation.eventTransport', { slug: s('op') }, false))).toEqual([s('boat')])
    expect(await ask('relation.eventCrew', { slug: s('op') }, false).then(r => r.map(x => x.personSlug))).toEqual([s('p')])
  })

  it('stays, rank history and crew keep their edge ids, and the draft person is a visitor\'s gap', async () => {
    const stays = (d: boolean) => ask('relation.locationStays', { slug: s('loc') }, d).then(r => r.map(x => x.edgeId).sort())
    expect(await stays(false)).toEqual([s('stay')])
    expect(await stays(true)).toEqual([s('stay'), s('stayd')].sort())
    const person = await ask('relation.personStays', { slug: s('p') }, false)
    expect(person.map(x => x.targetSlug)).toEqual([`location:${s('loc')}`])
    expect(person[0].sections as unknown[]).toHaveLength(1)           // the note is found by the stay id
    const ranks = await ask('relation.personRanks', { slug: s('p') }, false)
    expect(ranks).toMatchObject([{ edgeId: s('held'), targetSlug: s('rank'), acting: true, startDate: '1943' }])
    const crew = (d: boolean) => ask('relation.transportCrew', { slug: s('boat') }, d).then(r => r.map(x => x.edgeId).sort())
    expect(await crew(false)).toEqual([s('crewof')])
    expect(await crew(true)).toEqual([s('crewof'), s('crewofd')].sort())
  })

  it('an outline lists no draft person, an equipment pair no draft equipment, for a visitor', async () => {
    const mentions = (d: boolean) => ask('relation.outlineMentions', { slug: s('ol') }, d).then(r => slugs(r))
    expect(await mentions(false)).toEqual([s('p')])
    expect(await mentions(true)).toEqual([s('p'), s('pd')].sort())
    expect(await ask('relation.equipmentPaired', { slug: s('e1') }, false)).toEqual([])
    expect(slugs(await ask('relation.equipmentPaired', { slug: s('e1') }, true))).toEqual([s('e2')])
  })

  it('a picker lists everything an editor may choose, drafts included', async () => {
    const persons = await ask('picker.persons', {}, true).then(r => r.map(x => x.slug))
    expect(persons).toContain(s('pd'))
    expect(await ask('picker.places', {}, true).then(r => r.map(x => x.slug))).toContain(`location:${s('loc')}`)
    expect(await ask('picker.courses', {}, true)).toBeDefined()
  })
})
