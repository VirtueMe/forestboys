/**
 * The activity report (#199) against the local Neo4j: the real Cypher, no mocks. Opt in with `npm run test:neo4j`. Like the
 * other neo4j tests it refuses anything but localhost. It seeds `:Change` nodes in March 2001 (the local graph has none that
 * old), around the change to summer time on 25 March 2001, and removes them again.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { loadActivity, LIST_MAX, MAX_ROWS } from './activity-query.ts'
import { toMetadata } from '../../src/utils/trash.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const q = <T = Record<string, unknown>>(cypher: string, params: Record<string, unknown> = {}) => runCypher<T>(env, cypher, params)

async function cleanup() {
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
}

let seq = 0
const change = (at: string, entityId: string, kind: string, action: string, actor = `${P}user`, via = 'editor') =>
  q(`CREATE (c:Change {id: $id, at: $at, entityId: $entityId, kind: $kind, action: $action, actor: $actor, actorName: $name, via: $via, summary: ['canonicalName']})`,
    { id: `${P}c${seq++}`, at, entityId, kind, action, actor, name: actor === `${P}user` ? 'Test Editor' : 'Test Bundle', via })

describe.skipIf(!ENABLED)('the activity report, against the local Neo4j', () => {
  const alive = `${P}alive`, gone = `${P}gone`, gone2 = `${P}gone2`

  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Person {slug: $slug, canonicalName: 'Berit Test'})`, { slug: alive })
    // Day 24 March 2001 (CET) ends at 23:00 UTC; the 25th is 23 hours long and ends at 22:00 UTC (CEST).
    await change('2001-03-24T22:59:59.999Z', `Person:${alive}`, 'Person', 'edited')            // 23:59:59 on the 24th
    await change('2001-03-24T23:00:00.000Z', `Person:${alive}`, 'Person', 'created')           // 00:00 on the 25th
    await change('2001-03-25T21:59:59.999Z', `Person:${alive}`, 'Person', 'edited', `${P}bot`, 'bundle') // 23:59 on the 25th
    await change('2001-03-25T22:00:00.000Z', `Person:${gone}`, 'Person', 'deleted')            // 00:00 on the 26th
    await change('2001-03-25T22:30:00.000Z', `Person:${gone2}`, 'Person', 'deleted')           // 00:30 on the 26th
    await change('2001-03-26T10:00:00.000Z', `Unit:${P}unit`, 'Unit', 'created')
  })
  afterAll(cleanup)

  // The report only runs over the days the seeded rows are in, so any other change in 2001 would be the test's own.
  const run = (p: Parameters<typeof loadActivity>[1], bucket?: R2Bucket) => loadActivity({ ...env, PROPOSALS: bucket }, p)

  it('gives a day exactly its Oslo hours, across the change to summer time', async () => {
    const d24 = await run({ from: '2001-03-24', days: 1 })
    expect(d24.summary.total.edited.changes).toBe(1)
    expect(d24.summary.total.created.changes).toBe(0)

    const d25 = await run({ from: '2001-03-25', days: 1 })
    expect(d25.summary.total.created.changes).toBe(1)
    expect(d25.summary.total.edited.changes).toBe(1)
    expect(d25.summary.total.deleted.changes).toBe(0)
    expect(d25.range).toEqual({ start: '2001-03-24T23:00:00.000Z', end: '2001-03-25T22:00:00.000Z' })

    const d26 = await run({ from: '2001-03-26', days: 1 })
    expect(d26.summary.total.deleted.changes).toBe(2)
  })

  it('counts a week per day and per kind, with the empty days kept', async () => {
    const a = await run({ from: '2001-03-24', days: 4 })
    expect(a.summary.byDay.map(d => [d.day, d.tally.created.changes + d.tally.edited.changes + d.tally.deleted.changes]))
      .toEqual([['2001-03-24', 1], ['2001-03-25', 2], ['2001-03-26', 3], ['2001-03-27', 0]])
    expect(a.summary.byKind.map(k => k.kind)).toEqual(['Person', 'Unit'])
    expect(a.truncated).toBe(false)
  })

  it('filters by kind, action, actor and via, and still lists every choice', async () => {
    const week = { from: '2001-03-24', days: 4 }
    expect((await run({ ...week, kind: 'Unit' })).summary.total.created.changes).toBe(1)
    expect((await run({ ...week, action: 'deleted' })).entities).toHaveLength(2)
    expect((await run({ ...week, via: 'bundle' })).entities.map(e => e.actor)).toEqual([`${P}bot`])
    const byActor = await run({ ...week, actor: `${P}bot` })
    expect(byActor.entities).toHaveLength(1)
    expect(byActor.facets.actors.map(a => a.name).sort()).toEqual(['Test Bundle', 'Test Editor'])
    expect(byActor.facets.kinds).toEqual(['Person', 'Unit'])
  })

  it('names an entity that exists; one that is gone has only its id', async () => {
    const a = await run({ from: '2001-03-24', days: 2 })
    const live = a.entities.find(e => e.slug === alive)!
    expect(live).toMatchObject({ title: 'Berit Test', slug: alive, gone: false })
    const week = await run({ from: '2001-03-26', days: 1 })
    expect(week.entities.find(e => e.slug === gone)).toMatchObject({ title: null, gone: true })
  })

  it('names a deleted entity from the trash', async () => {
    const meta = toMetadata({ kind: 'person', label: 'Person', slug: gone, at: '20010325T220000', name: 'Slettet Person', deletedAt: '2001-03-25T22:00:00.000Z', deletedBy: 'Test Editor', descriptions: 0, relations: 0, images: 0, crew: 0 })
    const bucket = { list: () => Promise.resolve({ objects: [{ customMetadata: meta }], truncated: false }) } as unknown as R2Bucket
    const day = await run({ from: '2001-03-26', days: 1 }, bucket)
    expect(day.entities.find(e => e.slug === gone)).toMatchObject({ title: 'Slettet Person', gone: true })
    expect(day.entities.find(e => e.slug === gone2)).toMatchObject({ title: null, gone: true })
  })

  // A day with one more change than the counts can read. Seeded once, by whichever test needs it first.
  let bulk: Promise<unknown> | null = null
  const seedBulk = () => bulk ??= q(`UNWIND range(1, $n) AS i
             CREATE (:Change {id: $p + 'bulk' + i, at: '2001-05-02T10:00:00.000Z', entityId: 'Person:' + $p + 'bulk' + i, kind: 'Person',
                              action: 'edited', actor: $p + 'user', actorName: 'Test Editor', via: 'editor', summary: []})`,
    { n: MAX_ROWS + 1, p: P })

  it('stops reading at MAX_ROWS and lists at most LIST_MAX entities, and says so', async () => {
    await seedBulk()
    const day = await run({ from: '2001-05-02', days: 1 })
    expect(day.truncated).toBe(true)
    expect(day.summary.total.edited.changes).toBe(MAX_ROWS)
    expect(day.entities).toHaveLength(LIST_MAX)
    expect(day.listTruncated).toBe(true)
    expect(day.limits).toEqual({ maxRows: MAX_ROWS, listMax: LIST_MAX })
  })

  it('lets a filter get a busy day under the limit: the one older Unit change is cut without it and read with it', async () => {
    await seedBulk()
    await change('2001-05-02T08:00:00.000Z', `Unit:${P}old`, 'Unit', 'created')
    const all = await run({ from: '2001-05-02', days: 1 })
    expect(all.truncated).toBe(true)
    expect(all.summary.total.created.changes).toBe(0)

    const units = await run({ from: '2001-05-02', days: 1, kind: 'Unit' })
    expect(units.truncated).toBe(false)
    expect(units.summary.total.created.changes).toBe(1)
    expect(units.entities.map(e => e.slug)).toEqual([`${P}old`])
    // The choices do not depend on the filter, nor on the cut: the Unit is on the list in both.
    expect(all.facets.kinds).toEqual(['Person', 'Unit'])
    expect(units.facets.kinds).toEqual(['Person', 'Unit'])
  })

  it('leaves out a day nobody changed anything on', async () => {
    const quiet = await run({ from: '2001-04-10', days: 1 })
    expect(quiet.summary.byKind).toEqual([])
    expect(quiet.entities).toEqual([])
  })
})
