/**
 * Every create endpoint an editor reaches from `/<kind>/new` writes `state: 'draft'` (#513), against the local Neo4j: the
 * endpoints' real Cypher, only the admin check is stood in for. Opt in with `npm run test:neo4j`. Like the other neo4j tests
 * it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`; all of them are removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { memoryR2 } from '~/_lib/memory-r2.ts'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'u', role: 'admin' })) }))
const person       = await import('./person/[slug].ts')
const unit         = await import('./unit/[slug]/index.ts')
const organization = await import('./organization/[slug]/index.ts')
const station      = await import('./station/[slug]/index.ts')
const transport    = await import('./transport/[slug]/index.ts')
const location     = await import('./location/[slug]/index.ts')
const equipment    = await import('./equipment/[slug]/index.ts')
const outline      = await import('./outline/[slug]/index.ts')
const event        = await import('./event/index.ts')

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const RUN = Math.random().toString(36).slice(2, 8)
const slugOf = (k: string) => `zz-test-${RUN}-${k}`

type Handler = (c: never) => Promise<Response>
const post = (handler: unknown, body: unknown) =>
  (handler as Handler)({
    request: new Request('https://x.example/', { method: 'POST', body: JSON.stringify(body) }),
    env: { SESSION_SECRET: 's', WORKING: memoryR2(), ...env },
    params: { slug: 'new' },
    waitUntil: () => {},
  } as never)

const KINDS: Array<{ kind: string; label: string; handler: () => unknown; body: (slug: string) => unknown }> = [
  { kind: 'person',       label: 'Person',        handler: () => person.onRequestPost,       body: slug => ({ slug, canonicalName: 'Test Person' }) },
  { kind: 'unit',         label: 'Unit',          handler: () => unit.onRequestPost,         body: slug => ({ slug, canonicalName: 'Test Unit' }) },
  { kind: 'organization', label: 'Organization',  handler: () => organization.onRequestPost, body: slug => ({ slug, name: 'Test Organization' }) },
  { kind: 'station',      label: 'Station',       handler: () => station.onRequestPost,      body: slug => ({ slug, canonicalName: 'Test Station' }) },
  { kind: 'transport',    label: 'Transport',     handler: () => transport.onRequestPost,    body: slug => ({ slug, canonicalName: 'Test Transport' }) },
  { kind: 'location',     label: 'Location',      handler: () => location.onRequestPost,     body: slug => ({ slug, canonicalName: 'Test Location' }) },
  { kind: 'equipment',    label: 'EquipmentType', handler: () => equipment.onRequestPost,    body: slug => ({ slug, canonicalName: 'Test Equipment' }) },
  { kind: 'outline',      label: 'Outline',       handler: () => outline.onRequestPost,      body: slug => ({ slug, canonicalName: 'Test Outline' }) },
  { kind: 'operation',    label: 'Operation',     handler: () => event.onRequestPost,        body: slug => ({ kind: 'operation', slug, name: 'Test Operation' }) },
  { kind: 'incident',     label: 'Incident',      handler: () => event.onRequestPost,        body: slug => ({ kind: 'incident', slug, name: 'Test Incident' }) },
]

async function cleanup() {
  await runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`, {})
}

describe.skipIf(!ENABLED)('an entity made in the editor starts as a draft, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
  })
  afterAll(cleanup)

  for (const { kind, label, handler, body } of KINDS) {
    it(`${kind}: the new ${label} node has state = 'draft'`, async () => {
      const slug = slugOf(kind)
      const res = await post(handler(), body(slug))
      expect(res.status).toBe(200)
      const rows = await runCypher<{ state: string | null }>(env, `MATCH (n:${label} {slug: $s}) RETURN n.state AS state`, { s: slug })
      expect(rows).toEqual([{ state: 'draft' }])
    })
  }
})
