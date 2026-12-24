/**
 * Removing what Sanity has deleted, against the local Neo4j (#571). Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: localhost only, its own nodes with ids starting `zz-test-<run>-`, removed afterwards.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import neo4j from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import { removeDeleted } from './removed-sync.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`

const driver = ENABLED ? neo4jDriver() : (null as never)
async function run(cypher: string, params: Record<string, unknown> = {}) {
  const s = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try { return (await s.run(cypher, params)).records.map(r => r.toObject()) } finally { await s.close() }
}
const left = async () => (await run(
  `MATCH (n) WHERE n.id STARTS WITH $p OR n.sanityId STARTS WITH $p RETURN coalesce(n.id, n.sanityId) AS id ORDER BY id`,
  { p: P })).map(r => (r.id as string).slice(P.length))

describe.skipIf(!ENABLED)('removing what Sanity deleted, against the local Neo4j', () => {
  const outDir = mkdtempSync(join(tmpdir(), 'removed-'))

  beforeAll(async () => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    vi.spyOn(console, 'log').mockImplementation(() => {})
    await run(`
      CREATE (st:Station {id: $p + 'station', sanityId: $p + 'station'}), (bo:Person {id: $p + 'person'})
      CREATE (st)-[:HAS_CONTENT]->(:Description {id: $p + 'text'})
      CREATE (st)-[:HAS_NAME]->(:Name {id: $p + 'name'})
      CREATE (bo)-[:STATIONED_AT {role: 'leder'}]->(st)
      CREATE (bo)-[:HAS_STATIONED_NOTE]->(:Description {id: $p + 'note'})-[:ABOUT_PLACE]->(st)
      CREATE (:SlugAlias {id: $p + 'alias'})-[:ALIAS_OF]->(st)`, { p: P })
  })
  afterAll(async () => {
    if (!ENABLED) return
    await run(`MATCH (n) WHERE n.id STARTS WITH $p DETACH DELETE n`, { p: P })
    await driver.close()
    rmSync(outDir, { recursive: true, force: true })
  })

  const remove = (inSanity: number) =>
    removeDeleted(driver, { name: 'station', label: 'Station', ids: [`${P}station`], inSanity, outDir })

  it('removes an event with its crew records and the text that is about it', async () => {
    const q = `${P}ev-`
    await run(`
      CREATE (e:Operation {id: $q + 'event', sanityId: $q + 'event'}), (p:Person {id: $q + 'person'}), (t:Transport {id: $q + 'boat'})
      CREATE (p)-[:PARTICIPATED_IN]->(e)-[:USED]->(t)
      CREATE (p)-[:SERVED_AS]->(c:CrewAssignment {id: $q + 'crew'})-[:ON_EVENT]->(e)
      CREATE (c)-[:ABOARD]->(t)
      CREATE (:Description {id: $q + 'text'})-[:ABOUT]->(e)`, { q })

    await removeDeleted(driver, { name: 'event', label: 'Operation|Incident', ids: [`${q}event`], inSanity: 1, outDir })

    expect((await left()).filter(id => id.startsWith('ev-'))).toEqual(['ev-boat', 'ev-person'])
    const file = readdirSync(outDir).find(f => f.startsWith('event-'))!
    const [saved] = JSON.parse(readFileSync(join(outDir, file), 'utf8'))
    expect(saved.crew).toHaveLength(1)
    expect(saved.owned).toHaveLength(1)
    await run(`MATCH (n) WHERE n.id STARTS WITH $q DETACH DELETE n`, { q })
  })

  it('stops when most of a kind would go', async () => {
    await run(`UNWIND range(1, 11) AS i CREATE (:ZzRemovedTest {id: $p + 'many-' + i, sanityId: $p + 'many-' + i})`, { p: P })
    const ids = Array.from({ length: 11 }, (_, i) => `${P}many-${i + 1}`)

    await expect(removeDeleted(driver, { name: 'test', label: 'ZzRemovedTest', ids, inSanity: 1, outDir }))
      .rejects.toThrow('11 of 11 would be removed')
    expect((await left()).filter(id => id.startsWith('many-'))).toHaveLength(11)
    await run(`MATCH (n:ZzRemovedTest) WHERE n.id STARTS WITH $p DETACH DELETE n`, { p: P })
  })

  it('removes nothing when Sanity answered with nothing', async () => {
    await expect(remove(0)).rejects.toThrow('nothing removed')
    expect(await left()).toHaveLength(6)
  })

  it('removes the node with its texts, names and app-made links, and saves them first', async () => {
    await remove(1)
    expect(await left()).toEqual(['person'])
    const file = readdirSync(outDir).find(f => f.startsWith('station-'))!
    const [saved] = JSON.parse(readFileSync(join(outDir, file), 'utf8'))
    expect(saved.owned.map((o: { props: { id: string } }) => o.props.id.slice(P.length)).sort()).toEqual(['name', 'note', 'text'])
    expect(saved.edges.map((e: { type: string }) => e.type)).toContain('STATIONED_AT')
  })
})
