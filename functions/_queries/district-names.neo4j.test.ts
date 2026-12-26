/**
 * A district's waiting name on event rows (#592): each real query against the local Neo4j, decorated as
 * functions/api/neo4j/read.ts does for an editor. Opt in with `npm run test:neo4j`. Localhost only; touches only nodes
 * whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '../_lib/neo4j.ts'
import { memoryR2 } from '../_lib/memory-r2.ts'
import { writeWorkingCopy } from '../_lib/working-copies.ts'
import { decorateNames } from '../_lib/working-names.ts'
import { QUERIES } from './registry.ts'
import { validateParams } from './define.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const OLD = `${P}Gammelt`, NEW = `${P}Nytt`
const bucket = memoryR2() as never
type Row = Record<string, unknown>

async function ask(name: string, params: Record<string, unknown> = {}): Promise<Row[]> {
  const q = QUERIES.get(name)!
  const rows = await runCypher<Row>(env, q.cypher, { ...validateParams(q.params, params), drafts: true }, 'Read')
  for (const names of [q.workingNames ?? []].flat()) await decorateNames(env, bucket, rows, names)
  return rows
}
const cleanup = () => runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH $p DETACH DELETE n`, { p: P })

describe.skipIf(!ENABLED)('a district with a waiting name, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (d:Unit {slug: $p + 'd', id: $p + 'd', canonicalName: $old, state: 'published'})
      CREATE (org:Organization {slug: $p + 'org', canonicalName: 'Org', color: '#123456', state: 'published'})
      CREATE (op:Operation {slug: $p + 'op', id: $p + 'op', codeName: 'Op', state: 'published'})-[:IN_DISTRICT]->(d)
      CREATE (op)-[:ORCHESTRATED_BY]->(org)
      CREATE (op)-[:FROM]->(:Location {slug: $p + 'l', id: $p + 'l', canonicalName: 'Sted', state: 'published'})
      CREATE (:Person {slug: $p + 'p', id: $p + 'p', canonicalName: 'Per', state: 'published'})-[:PARTICIPATED_IN]->(op)`,
      { p: P, old: OLD })
    await writeWorkingCopy(bucket, {
      schemaVersion: 1, kind: 'unit', id: `${P}d`, name: NEW, editors: [],
      ops: [{ op: 'set-props', props: { canonicalName: { from: OLD, to: NEW } } }],
    }, null)
  })
  afterAll(async () => { await cleanup() })

  const mine = (rows: Row[]) => rows.find(r => r.slug === `${P}op`)!

  it('names it in the event lists and the preview, and does not mark the event', async () => {
    for (const row of [mine(await ask('eventlist.all')), mine(await ask('sitecache.events'))]) {
      expect([row.district, row.changed]).toEqual([NEW, undefined])
    }
    expect((await ask('event.head', { slug: `${P}op` }))[0]).toMatchObject({ district: NEW })
  })

  it('names it in the events nested under a place and a person', async () => {
    for (const [query, slug] of [['sitecache.locations', `${P}l`], ['sitecache.people', `${P}p`]]) {
      const row = (await ask(query)).find(r => r.slug === slug)!
      expect(row.events).toMatchObject([{ district: NEW }])
      expect(row.changed).toBeUndefined()
    }
  })

  it('keys the district colour by the same name', async () => {
    expect(await ask('sitecache.districtColors')).toContainEqual(expect.objectContaining({ district: NEW, color: '#123456' }))
  })
})
