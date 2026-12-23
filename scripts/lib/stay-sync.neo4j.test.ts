/**
 * The stay sync's writes against the local Neo4j (#553). Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: localhost only, its own nodes with ids starting `zz-test-<run>-`, removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import neo4j from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import { backupQuery, createQuery, peopleQuery, placesQuery, planStays, removeQuery, staysQuery, type GraphStays } from './stay-sync.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const [ANN, BO, BASE] = [`${P}ann`, `${P}bo`, `${P}base`]

const driver = ENABLED ? neo4jDriver() : (null as never)
async function run(cypher: string, params: Record<string, unknown> = {}) {
  const s = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try { return (await s.run(cypher, params)).records.map(r => r.toObject()) } finally { await s.close() }
}

/** The graph as the script reads it, cut down to the test's nodes. */
async function read(): Promise<GraphStays> {
  const mine = <T extends Record<string, unknown>>(rows: T[], key: keyof T) => rows.filter(r => String(r[key]).startsWith(P))
  return {
    people: new Set(mine(await run(peopleQuery), 'id').map(r => r.id as string)),
    places: new Map(mine(await run(placesQuery('Location')), 'id').map(r =>
      [r.id as string, { slug: r.slug as string, category: r.category, type: r.type }])),
    stays: mine(await run(staysQuery('Location')), 'placeId') as unknown as GraphStays['stays'],
  }
}

describe.skipIf(!ENABLED)('stay sync writes, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await run(`
      CREATE (:Person {sanityId: $ann, slug: $ann}), (bo:Person {sanityId: $bo, slug: $bo}),
             (pl:Location {sanityId: $base, slug: $base})
      CREATE (bo)-[:STATIONED_AT {id: $stay, role: 'stationed'}]->(pl)
      CREATE (bo)-[:HAS_STATIONED_NOTE]->(d:Description {id: $note, stayId: $stay})-[:ABOUT_PLACE]->(pl)
      CREATE (d)-[:CITES {inline: true}]->(:Source {id: $source})`,
      { ann: ANN, bo: BO, base: BASE, stay: `${P}stay`, note: `${P}note`, source: `${P}source` })
  })
  afterAll(async () => {
    if (!ENABLED) return
    await run(`MATCH (n) WHERE n.sanityId STARTS WITH $p OR n.id STARTS WITH $p DETACH DELETE n`, { p: P })
    await driver.close()
  })

  it('links the listed, removes the unlisted with its note, and then has nothing to do', async () => {
    const docs = [{ _id: BASE, people: [ANN] }]
    const sanity = new Set([ANN, BO])
    const plan = planStays('location', docs, sanity, await read(), new Set(), () => `${P}new`)

    const [held] = await run(backupQuery('Location'), { ids: plan.remove.map(s => s.id) })
    expect((held.notes as { cites: unknown[] }[]).map(n => n.cites)).toEqual([[{ sourceId: `${P}source`, inline: true }]])
    await run(createQuery('Location'), { rows: plan.create })
    await run(removeQuery('Location'), { ids: plan.remove.map(s => s.id) })

    const after = await read()
    expect(after.stays).toEqual([{ id: `${P}new`, personId: ANN, placeId: BASE }])
    expect(await run(`MATCH (d:Description {id: $id}) RETURN d`, { id: `${P}note` })).toEqual([])
    expect(planStays('location', docs, sanity, after)).toEqual({ create: [], remove: [], unresolved: [], trashed: 0 })
  })
})
