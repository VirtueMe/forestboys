/**
 * What `buildSitemap` lists, against the local Neo4j (#374): a published entity and one without `state` are pages, a draft
 * is not, and an old address that leads to a draft is not a redirect. Opt in with `npm run test:neo4j`. Like the other neo4j
 * tests it refuses anything but localhost and touches only nodes whose slug starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { buildSitemap, canonicalPath } from './sitemap.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const neo = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv
const kv = { put: () => Promise.resolve(), getWithMetadata: () => Promise.resolve({ value: null, metadata: null }) } as unknown as KVNamespace

const RUN = Math.random().toString(36).slice(2, 8)
const S = (k: string) => `zz-test-${RUN}-${k}`

async function cleanup() {
  await runCypher(neo, `MATCH (n) WHERE n.slug STARTS WITH 'zz-test-' DETACH DELETE n`, {})
}

describe.skipIf(!ENABLED)('the list of pages leaves drafts out, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = neo.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(neo, `
      CREATE (:Person {slug: $pub, state: 'published'}), (:Person {slug: $none}), (:Person {slug: $draft, state: 'draft'}),
             (:Location {slug: $loc, state: 'draft'}), (:Operation {slug: $op, state: 'draft'}), (:Operation {slug: $opPub, state: 'published'}),
             (pp:Person {slug: $pubTarget, state: 'published'}), (pd:Person {slug: $draftTarget, state: 'draft'}),
             (:SlugAlias {route: '/person/', slug: $oldPub})-[:ALIAS_OF]->(pp),
             (:SlugAlias {route: '/person/', slug: $oldDraft})-[:ALIAS_OF]->(pd)`,
    { pub: S('pub'), none: S('none'), draft: S('draft'), loc: S('loc'), op: S('op'), opPub: S('oppub'), pubTarget: S('pt'), draftTarget: S('dt'), oldPub: S('oldpub'), oldDraft: S('olddraft') })
  })
  afterAll(cleanup)

  it('lists a published entity and one without state, not a draft of any kind', async () => {
    const { known } = await buildSitemap({ ...neo, SITEMAP: kv })
    expect(known.has(canonicalPath('/person/', S('pub')))).toBe(true)
    expect(known.has(canonicalPath('/person/', S('none')))).toBe(true)
    expect(known.has(canonicalPath('/person/', S('draft')))).toBe(false)
    expect(known.has(canonicalPath('/map/', S('loc')))).toBe(false)
    expect(known.has(canonicalPath('/events/', S('op')))).toBe(false)
    expect(known.has(canonicalPath('/events/', S('oppub')))).toBe(true)
  })

  it('keeps an old address of a published page, and drops one that leads to a draft', async () => {
    const { aliases } = await buildSitemap({ ...neo, SITEMAP: kv })
    expect(aliases.get(canonicalPath('/person/', S('oldpub')))).toBe(canonicalPath('/person/', S('pt')))
    expect(aliases.has(canonicalPath('/person/', S('olddraft')))).toBe(false)
  })
})
