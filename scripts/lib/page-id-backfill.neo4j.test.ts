/**
 * The id backfill against the local Neo4j (#545). Opt in with `npm run test:neo4j`.
 * Localhost only, and everything runs in one transaction that is rolled back.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import neo4j from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import { backfillIds, countIds } from './page-id-backfill.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`

const driver = ENABLED ? neo4jDriver() : (null as never)

describe.skipIf(!ENABLED)('page id backfill, against the local Neo4j', () => {
  beforeAll(() => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
  })
  afterAll(async () => { await driver.close() })

  it('gives a page without an id one of its own, keeps the one it has, and changes nothing the second time', async () => {
    const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    const tx = session.beginTransaction()
    try {
      await tx.run(`CREATE (:Person {slug: $p + 'a'}), (:Person {slug: $p + 'b'}), (:Unit {slug: $p + 'kept', id: $p + 'id'}), (:Rank {slug: $p + 'rank'})`, { p: P })
      const id = async (label: string, slug: string) =>
        (await tx.run(`MATCH (n:\`${label}\` {slug: $s}) RETURN n.id AS id`, { s: P + slug })).records[0].get('id') as string | null

      await backfillIds(tx)
      const a = await id('Person', 'a')
      expect(a).toMatch(/^[0-9a-f-]{36}$/)
      expect(await id('Person', 'b')).not.toBe(a)
      expect(await id('Unit', 'kept')).toBe(`${P}id`)
      expect(await id('Rank', 'rank')).toBeNull()
      expect((await countIds(tx)).every(r => r.without === 0)).toBe(true)

      expect(Object.values(await backfillIds(tx)).every(n => n === 0)).toBe(true)
      expect(await id('Person', 'a')).toBe(a)
    } finally {
      await tx.rollback()
      await session.close()
    }
  })
})
