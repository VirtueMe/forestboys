/**
 * The Location, Station and Outline queries (#380) and `source.byIds` against the local Neo4j: every query runs
 * (invalid Cypher fails here, not in a browser), and the draft rule holds for the page's own node and for what it lists.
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

describe.skipIf(!ENABLED)('location, station and outline queries, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (loc:Location {slug: $loc, canonicalName: 'Loc', state: 'published'})
      CREATE (locDraft:Location {slug: $locDraft, canonicalName: 'Draft loc', state: 'draft'})
      CREATE (st:Station {slug: $st, canonicalName: 'Stn', state: 'published'})
      CREATE (stDraft:Station {slug: $stDraft, canonicalName: 'Draft stn', state: 'draft'})
      CREATE (ol:Outline {slug: $ol, canonicalName: 'Outline', state: 'published'})
      CREATE (olDraft:Outline {slug: $olDraft, canonicalName: 'Draft outline', state: 'draft'})
      CREATE (img:Source {id: $img, url: 'https://example.test/a.jpg', state: 'published'})
      CREATE (imgDraft:Source {id: $imgDraft, url: 'https://example.test/b.jpg', state: 'draft'})
      CREATE (loc)-[:HAS_IMAGE]->(img), (loc)-[:HAS_IMAGE]->(imgDraft)
      CREATE (st)-[:HAS_IMAGE]->(img), (st)-[:HAS_IMAGE]->(imgDraft)
      CREATE (ol)-[:HAS_IMAGE]->(img), (ol)-[:HAS_IMAGE]->(imgDraft)
      CREATE (loc)-[:REFERENCED_IN]->(img), (loc)-[:REFERENCED_IN]->(imgDraft)
      CREATE (st)-[:REFERENCED_IN]->(img), (st)-[:REFERENCED_IN]->(imgDraft)
      CREATE (ol)-[:REFERENCED_IN]->(img), (ol)-[:REFERENCED_IN]->(imgDraft)
      CREATE (op:Operation {slug: $op, codeName: 'Op', state: 'published'})
      CREATE (opDraft:Incident {slug: $opDraft, codeName: 'Draft inc', state: 'draft'})
      CREATE (op)-[:FROM]->(loc), (opDraft)-[:AT]->(loc)
      CREATE (op)-[:FROM_STATION]->(st), (opDraft)-[:TO_STATION]->(st)
      CREATE (st)-[:HAS_NAME]->(:Name {id: $name, value: 'Other', type: 'alias'})
      CREATE (p:Person {slug: $person, canonicalName: 'Person', state: 'published'})
      CREATE (pd:Person {slug: $personDraft, canonicalName: 'Draft person', state: 'draft'})
      CREATE (ol)-[:MENTIONS]->(p), (ol)-[:MENTIONS]->(pd)
    `, {
      loc: s('loc'), locDraft: s('loc-draft'), st: s('st'), stDraft: s('st-draft'), ol: s('ol'), olDraft: s('ol-draft'),
      img: s('img'), imgDraft: s('img-draft'), op: s('op'), opDraft: s('inc-draft'), name: s('name'),
      person: s('person'), personDraft: s('person-draft'),
    })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('every query of the three areas runs', async () => {
    const names = [...QUERIES.keys()].filter(n => /^(location|station|outline)\./.test(n))
    expect(names.length).toBe(5 + 6 + 5)
    for (const name of names) {
      const q = QUERIES.get(name)!
      const params = Object.fromEntries(Object.keys(q.params).map(k => [k, s('none')]))
      await expect(ask(name, params, false)).resolves.toBeDefined()
      await expect(ask(name, params, true)).resolves.toBeDefined()
    }
  })

  it('a draft page is hidden from a visitor and shown to an editor', async () => {
    for (const [area, pub, draft] of [['location', 'loc', 'loc-draft'], ['station', 'st', 'st-draft'], ['outline', 'ol', 'ol-draft']]) {
      expect(await ask(`${area}.bySlug`, { slug: s(pub) }, false)).toHaveLength(1)
      expect(await ask(`${area}.bySlug`, { slug: s(draft) }, false)).toEqual([])
      expect(await ask(`${area}.bySlug`, { slug: s(draft) }, true)).toHaveLength(1)
    }
  })

  it('references and gallery name no draft Source to a visitor', async () => {
    for (const area of ['location', 'station', 'outline']) {
      const slug = s({ location: 'loc', station: 'st', outline: 'ol' }[area]!)
      const refs = (d: boolean) => ask(`${area}.references`, { slug }, d).then(r => r.map(x => x.id).sort())
      expect(await refs(false)).toEqual([s('img')])
      expect(await refs(true)).toEqual([s('img'), s('img-draft')].sort())
      const gallery = (d: boolean) => ask(`${area}.gallery`, { slug }, d).then(r => r.map(x => x.url).sort())
      expect(await gallery(false)).toEqual(['https://example.test/a.jpg'])
      expect(await gallery(true)).toHaveLength(2)
    }
  })

  it('a place lists no draft event to a visitor', async () => {
    const at = (d: boolean) => ask('location.events', { slug: s('loc') }, d).then(r => r.map(x => `${String(x.slug)}:${String(x.role)}`).sort())
    expect(await at(false)).toEqual([`${s('op')}:from`])
    expect(await at(true)).toEqual([`${s('inc-draft')}:at`, `${s('op')}:from`].sort())
    const stn = (d: boolean) => ask('station.events', { slug: s('st') }, d).then(r => r.map(x => `${String(x.slug)}:${String(x.direction)}`).sort())
    expect(await stn(false)).toEqual([`${s('op')}:departed`])
    expect(await stn(true)).toEqual([`${s('inc-draft')}:arrived`, `${s('op')}:departed`].sort())
  })

  it('a station lists its other names; an outline lists no draft person to a visitor', async () => {
    expect((await ask('station.names', { slug: s('st') }, false)).map(x => x.id)).toEqual([s('name')])
    const mentions = (d: boolean) => ask('outline.mentions', { slug: s('ol') }, d).then(r => r.map(x => x.slug).sort())
    expect(await mentions(false)).toEqual([s('person')])
    expect(await mentions(true)).toEqual([s('person'), s('person-draft')].sort())
  })

  it('source.byIds resolves a draft Source for an editor only', async () => {
    const ids = [s('img'), s('img-draft'), s('missing')]
    expect((await ask('source.byIds', { ids }, false)).map(x => x.id)).toEqual([s('img')])
    expect((await ask('source.byIds', { ids }, true)).map(x => x.id).sort()).toEqual([s('img'), s('img-draft')].sort())
  })
})
