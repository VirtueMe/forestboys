/**
 * The event preview's test bundle, accepted on the local Neo4j (#468): the links it leaves are the fixture's `links`,
 * which src/composables/eventPreviewBundle.test.ts holds the preview to. Opt in with `npm run test:neo4j`; localhost
 * only, `zz-test-` nodes only.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { stableSha } from '~/_lib/stable-sha.ts'
import { nodePattern, parseNodeRef } from '~/_lib/entity-ref.ts'
import { applyEntityOps } from './_apply.ts'
import fixture from './event-preview-bundle.json'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

// Its own prefix, so a run does not collide with the bundle seeded by hand for looking at it.
const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const fx = JSON.parse(JSON.stringify(fixture).split('zz-test-ep-').join(P)) as typeof fixture

type Payload = Parameters<typeof applyEntityOps>[2]
const payloads = fx.entries.map(e => ({
  ...e, derivedFrom: { source: { site: 'https://a.example', path: `/x/${P}` } }, source: 's', generatedAt: '2026-11-29T12:00:00.000Z',
})) as unknown as Payload[]

const cleanup = () => runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH $p OR n.id CONTAINS $p DETACH DELETE n`, { p: P })

async function seed() {
  for (const n of fx.seed.nodes) {
    await runCypher(env, `CREATE (x:\`${n.kind}\`) SET x = $props, x.slug = $slug`, { props: n.props, slug: n.slug })
    if (n.description) {
      await runCypher(env, `MATCH (x:\`${n.kind}\` {slug: $slug}) CREATE (x)-[:HAS_CONTENT]->(:Description { id: $id, order: 1, content: $content })`,
        { slug: n.slug, id: `desc:${n.kind}:${n.slug}:1`, content: n.description })
    }
  }
  for (const e of fx.seed.edges) {
    const from = parseNodeRef(e.from)!, to = parseNodeRef(e.to)!
    await runCypher(env, `MATCH ${nodePattern('a', from.kind, 'a')}, ${nodePattern('b', to.kind, 'b')} CREATE (a)-[:\`${e.type}\`]->(b)`, { a: from.key, b: to.key })
  }
}

/** Every link of an event in the graph, in the preview's slots. */
async function graphLinks(slug: string): Promise<Record<string, string[]>> {
  const rows = await runCypher<{ type: string; out: boolean; slug: string }>(env,
    `MATCH (e:Operation {slug: $slug})-[r]-(o) WHERE NOT o:Description
     RETURN type(r) AS type, startNode(r) = e AS out, o.slug AS slug`, { slug })
  const slots: Record<string, string> = { USED: 'transport', FROM_STATION: 'fromStation', TO_STATION: 'toStation', PARTICIPATED_IN: 'person' }
  const links: Record<string, string[]> = {}
  for (const r of rows) {
    const slot = r.type === 'RELATED_TO' ? (r.out ? 'subOperation' : 'parent') : slots[r.type] ?? 'other'
    ;(links[slot] ??= []).push(r.slug)
  }
  return links
}

describe.skipIf(!ENABLED)('event preview bundle, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await seed()
    const [old] = await runCypher<{ c: string }>(env, `MATCH (:Operation {slug: $s})-[:HAS_CONTENT]->(d) RETURN d.content AS c`, { s: `${P}existing` })
    // In the fixture's order, which is the one accept-all takes: what an edge points at comes first.
    for (const payload of payloads) {
      for (const op of payload.ops) if (op.op === 'set-description') op.expectedSha = await stableSha(JSON.parse(old.c))
      await applyEntityOps(env, payload.entityId, payload, `bundle:${P}x:t`, '2026-11-29T12:00:00.000Z', { actor: { id: 'zz-test-user' }, via: 'bundle' })
    }
  })
  afterAll(cleanup)

  it.each(Object.entries(fx.links))('leaves %s with the links the preview shows', async (slug, links) => {
    expect(await graphLinks(slug)).toEqual(links)
  })
})
