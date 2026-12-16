/**
 * The state backfill against the local Neo4j (#372). Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: localhost only, and everything runs in one transaction that is rolled back, so the real
 * nodes the backfill also reaches are never changed and nothing is left behind, even if the test crashes.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import neo4j, { type ManagedTransaction } from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import { backfillStates, countStates, problems, summarise } from './entity-state-backfill.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`

const driver = ENABLED ? neo4jDriver() : (null as never)

describe.skipIf(!ENABLED)('state backfill, against the local Neo4j', () => {
  beforeAll(() => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
  })
  afterAll(async () => { await driver.close() })

  it('sets published where there is no state, leaves draft, published and other values alone, and never touches a verification state', async () => {
    const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    const tx = session.beginTransaction()
    try {
      const run = (cypher: string, params: Record<string, unknown> = {}) => (tx as unknown as ManagedTransaction).run(cypher, params)
      await run(`
        CREATE (:Person {slug: $p + 'none'}), (:Person {slug: $p + 'draft', state: 'draft'}),
               (:Person {slug: $p + 'pub', state: 'published'}), (:Person {slug: $p + 'odd', state: 'weird'}),
               (:Unit {slug: $p + 'unit'}), (:Source {id: $p + 'src'}),
               (a:CrewAssignment {id: $p + 'crew', state: 'verified'}),
               (:Person {slug: $p + 'ola'})-[:RANK {state: 'candidate'}]->(:Rank {slug: $p + 'rank'}),
               (:Station {slug: $p + 'stn'})`, { p: P })

      const before = summarise(await countStates(tx))
      const changed = await backfillStates(tx)
      const after = summarise(await countStates(tx))

      const state = async (label: string, key: string, value: string) =>
        (await run(`MATCH (n:\`${label}\` {${key}: $v}) RETURN n.state AS state`, { v: value })).records[0]?.get('state')
      expect(await state('Person', 'slug', `${P}none`)).toBe('published')
      expect(await state('Person', 'slug', `${P}draft`)).toBe('draft')
      expect(await state('Person', 'slug', `${P}pub`)).toBe('published')
      expect(await state('Person', 'slug', `${P}odd`)).toBe('weird')
      expect(await state('Unit', 'slug', `${P}unit`)).toBe('published')
      expect(await state('Source', 'id', `${P}src`)).toBe('published')
      expect(await state('Station', 'slug', `${P}stn`)).toBe('published')
      // A part of an entity keeps what it had: this `state` is how sure the archive is.
      expect(await state('CrewAssignment', 'id', `${P}crew`)).toBe('verified')
      expect((await run(`MATCH ()-[r:RANK]->(:Rank {slug: $v}) RETURN r.state AS s`, { v: `${P}rank` })).records[0]?.get('s')).toBe('candidate')
      expect(await state('Rank', 'slug', `${P}rank`)).toBeNull()

      expect(changed.Person).toBeGreaterThanOrEqual(2) // none, ola
      const person = (rows: typeof after) => rows.find(r => r.kind === 'Person')!
      expect(person(after).none).toBe(0)
      expect(person(after).draft).toBe(person(before).draft)
      expect(person(after).other).toBe(person(before).other)
      expect(person(after).total).toBe(person(before).total)
      expect(problems(before, after)).toEqual([])

      // A second run changes nothing.
      expect(Object.values(await backfillStates(tx)).every(n => n === 0)).toBe(true)
    } finally {
      await tx.rollback()
      await session.close()
    }
  })
})
