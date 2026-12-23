/**
 * Removing one of two links from the dead-link list (#557), against the local Neo4j: the endpoint's real Cypher, only the
 * admin check is stood in for. Opt in with `npm run test:neo4j`. It refuses anything but localhost and touches only nodes
 * whose slug starts with `zz-test-`; they are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'zz-test-user', name: 'Test Editor', role: 'admin' })) }))
const links = await import('./links.ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'
const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const slug = `zz-test-${Math.random().toString(36).slice(2, 8)}-op`
const descId = `desc:${slug}`
const q = <T = Record<string, unknown>>(c: string, p: Record<string, unknown> = {}) => runCypher<T>(env, c, p)

const content = JSON.stringify([{
  _type: 'block', _key: 'b1',
  markDefs: [{ _type: 'link', _key: 'a' }, { _type: 'link', _key: 'b', href: 'https://example.org/4' }],
  children: [{ _type: 'span', _key: 's', text: 'Side 4', marks: ['a', 'b'] }],
}])

const post = async (body: unknown) => (await (links.onRequestPost as unknown as (c: never) => Promise<Response>)({
  request: new Request('https://x.example/', { method: 'POST', body: JSON.stringify(body) }),
  env: { SESSION_SECRET: 's', ...env },
} as never)).status

async function cleanup() {
  await q(`MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`)
  await q(`MATCH (d:Description) WHERE d.id CONTAINS 'zz-test-' DETACH DELETE d`)
  await q(`MATCH (c:Change) WHERE c.entityId CONTAINS 'zz-test-' DETACH DELETE c`)
}

describe.skipIf(!ENABLED)('removing a link from the dead-link list, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await q(`CREATE (:Operation {slug: $slug, state: 'published'})-[:HAS_CONTENT]->(:Description {id: $descId, content: $content})`, { slug, descId, content })
  })
  afterAll(cleanup)

  const body = { label: 'Operation', slug, descId, blockKey: 'b1', markKey: 'a', markKeys: ['a', 'b'], target: '' }

  it('answers 409 and writes nothing when the link no longer has the address that was clicked', async () => {
    expect(await post({ ...body, target: 'https://example.org/old' })).toBe(409)
  })

  it('removes the link and logs one edit', async () => {
    expect(await post(body)).toBe(200)
    const [row] = await q<{ content: string }>(`MATCH (d:Description {id: $descId}) RETURN d.content AS content`, { descId })
    expect(JSON.parse(row.content)[0].markDefs.map((d: { _key: string }) => d._key)).toEqual(['b'])
    const log = await q<{ summary: string[] }>(`MATCH (c:Change {entityId: $id}) RETURN c.summary AS summary`, { id: `Operation:${slug}` })
    expect(log).toEqual([{ summary: ['sections'] }])
  })

  it('answers 409 for a link that is gone or a page that does not own the text, and 400 for a missing field', async () => {
    expect(await post(body)).toBe(409)
    expect(await post({ ...body, slug: 'zz-test-nobody', markKey: 'b', target: 'https://example.org/4' })).toBe(409)
    expect(await post({ ...body, label: 'toString' })).toBe(400)
  })
})
