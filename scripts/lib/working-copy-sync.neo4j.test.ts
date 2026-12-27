/**
 * Which working copies a sync drops (#541), against the local Neo4j, with a store in memory for R2. Opt in with
 * `npm run test:neo4j`; touches only nodes whose slug starts with `zz-test-`.
 */
import neo4j, { type Driver } from 'neo4j-driver'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { touchedCopies, type CopyStore } from './working-copy-sync.ts'
import { workingKey } from '../../src/utils/workingCopy.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined>; exitCode?: number } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`

describe.skipIf(!ENABLED)('the working copies a sync drops', () => {
  let driver: Driver
  const held = new Set<string>()
  const store: CopyStore = {
    listKeys: prefix => Promise.resolve([...held].filter(k => k.startsWith(prefix))),
    delete: key => { held.delete(key); return Promise.resolve() },
  }
  const run = async (cypher: string) => {
    const s = driver.session()
    try { await s.run(cypher, { p: P }) } finally { await s.close() }
  }
  const touched = (t: Parameters<typeof touchedCopies>[1], write = true) => touchedCopies(driver, t, write, () => store)

  beforeAll(async () => {
    const uri = E.NEO4J_URI ?? ''
    if (!/\/\/(localhost|127\.0\.0\.1|\[::1\])/.test(uri)) throw new Error(`NEO4J_URI points at ${uri}: this test only runs against localhost`)
    driver = neo4j.driver(uri, neo4j.auth.basic(E.NEO4J_USERNAME ?? '', E.NEO4J_PASSWORD ?? ''))
    await run(`CREATE (a:Person {slug: $p + 'a', id: $p + 'a', sanityId: $p + 'sa'}), (b:Person {slug: $p + 'b', id: $p + 'b', sanityId: $p + 'sb'}),
               (u:Unit {slug: $p + 'u', id: $p + 'u', sanityId: $p + 'su'}), (b)-[:MEMBER_OF]->(u)`)
  })
  afterAll(async () => {
    await run(`MATCH (n) WHERE n.slug STARTS WITH $p DETACH DELETE n`)
    await driver.close()
  })
  beforeEach(() => {
    held.clear()
    for (const id of ['a', 'b']) held.add(workingKey('person', P + id))
    vi.spyOn(console, 'log').mockImplementation(() => {})
  })

  it('drops the copy of a person written to, after the write, and leaves the rest', async () => {
    const copies = await touched({ people: [`${P}sa`] })
    expect(copies.slugs).toEqual([`${P}a`])
    expect(held.size).toBe(2)
    await copies.drop()
    expect([...held]).toEqual([workingKey('person', `${P}b`)])
  })

  it('takes the people who lose a link to something removed', async () => {
    const copies = await touched({ removed: [{ label: 'Unit', ids: [`${P}su`] }] })
    expect(copies.slugs).toEqual([`${P}b`])
  })

  it('lists on a dry run, and deletes nothing', async () => {
    const copies = await touched({ people: [`${P}sa`, `${P}sb`] }, false)
    await copies.drop()
    expect([copies.slugs.length, held.size]).toEqual([2, 2])
  })

  it('drops the copy of a unit written to, and of one that loses a member', async () => {
    held.add(workingKey('unit', `${P}u`))
    expect((await touched({ units: [`${P}su`] }, false)).slugs).toEqual([`${P}u`])
    expect((await touched({ removed: [{ label: 'Person', ids: [`${P}sb`] }] }, false)).slugs).toEqual([`${P}b`, `${P}u`])
  })

  it('drops the copy of a place written to, and of one that loses someone stationed there', async () => {
    await run(`MATCH (b:Person {slug: $p + 'b'})
               CREATE (b)-[:STATIONED_AT]->(:Location {slug: $p + 'l', id: $p + 'l', sanityId: $p + 'sl'}),
                      (:Station {slug: $p + 's', id: $p + 's', sanityId: $p + 'ss'})`)
    held.add(workingKey('location', `${P}l`))
    held.add(workingKey('station', `${P}s`))
    expect((await touched({ stations: [`${P}ss`] }, false)).slugs).toEqual([`${P}s`])
    expect((await touched({ locations: [`${P}sl`] }, false)).slugs).toEqual([`${P}l`])
    expect((await touched({ removed: [{ label: 'Person', ids: [`${P}sb`] }] }, false)).slugs).toEqual([`${P}b`, `${P}l`])
  })

  it('drops the copy of an operation written to, and of one that loses someone', async () => {
    await run(`MATCH (b:Person {slug: $p + 'b'})
               CREATE (b)-[:PARTICIPATED_IN]->(:Operation {slug: $p + 'o', id: $p + 'o', sanityId: $p + 'so'})`)
    held.add(workingKey('event', `${P}o`))
    expect((await touched({ events: [`${P}so`] }, false)).slugs).toEqual([`${P}o`])
    expect((await touched({ removed: [{ label: 'Person', ids: [`${P}sb`] }] }, false)).slugs).toContain(`${P}o`)
    expect((await touched({ removed: [{ label: 'Operation|Incident', ids: [`${P}so`] }] }, false)).slugs).toContain(`${P}o`)
  })

  it('drops the copy of an incident the same way', async () => {
    await run(`MATCH (b:Person {slug: $p + 'b'})
               CREATE (b)-[:INVOLVED_IN]->(:Incident {slug: $p + 'i', id: $p + 'i', sanityId: $p + 'si'})`)
    held.add(workingKey('event', `${P}i`))
    expect((await touched({ events: [`${P}si`] }, false)).slugs).toEqual([`${P}i`])
    expect((await touched({ removed: [{ label: 'Person', ids: [`${P}sb`] }] }, false)).slugs).toContain(`${P}i`)
    expect((await touched({ removed: [{ label: 'Operation|Incident', ids: [`${P}si`] }] }, false)).slugs).toContain(`${P}i`)
  })

  it('a run that changes nobody does not ask the store', async () => {
    const listKeys = vi.fn(store.listKeys)
    expect((await touchedCopies(driver, { people: [], removed: [{ label: 'Unit', ids: [] }] }, true, () => ({ ...store, listKeys }))).slugs).toEqual([])
    expect(listKeys).not.toHaveBeenCalled()
  })
})
