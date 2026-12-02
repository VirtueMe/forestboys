/**
 * The named queries against a real Neo4j (the local one): the draft rule, for a visitor and for an editor.
 * Opt in with `npm run test:neo4j`. Refuses anything but localhost and touches only nodes whose slug or id
 * starts with `zz-test-`; everything it made is removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '../_lib/neo4j.ts'
import { QUERIES } from './registry.ts'
import { validateParams } from './define.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const pub = `${P}pub`, draft = `${P}draft`, plain = `${P}plain`, art = `${P}art`
const pubRef = `${P}ref-pub`, draftRef = `${P}ref-draft`

/** What the endpoint does after the access check: validate, add `drafts`, run in a read transaction. */
function ask(name: string, params: Record<string, unknown>, drafts: boolean) {
  const q = QUERIES.get(name)!
  return runCypher<Record<string, unknown>>(env, q.cypher, { ...validateParams(q.params, params), drafts }, 'Read')
}

async function cleanup() {
  await runCypher(env, `
    MATCH (n) WHERE n.slug STARTS WITH $p OR n.id STARTS WITH $p
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    DETACH DELETE d, n`, { p: P })
}

describe.skipIf(!ENABLED)('named queries, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await runCypher(env, `
      CREATE (a:Source {id: $pub, title: 'Published', state: 'published'})-[:HAS_CONTENT]->(:Description {order: 1, content: '[]'})
      CREATE (b:Source {id: $draft, title: 'Draft', state: 'draft'})-[:HAS_CONTENT]->(:Description {order: 1, content: '[]'})
      CREATE (c:Source {id: $plain, title: 'No state yet'})
      CREATE (r1:Person {slug: $pubRef, canonicalName: 'Cites it', state: 'published'})-[:REFERENCED_IN]->(a)
      CREATE (r2:Person {slug: $draftRef, canonicalName: 'Draft cites it', state: 'draft'})-[:REFERENCED_IN]->(a)
      CREATE (:Article {slug: $art, title: 'A draft article', state: 'draft'})-[:HAS_CONTENT]->(:Description {order: 1, content: '[]'})
    `, { pub, draft, plain, pubRef, draftRef, art })
  })

  afterAll(async () => { if (ENABLED) await cleanup() })

  it('a visitor gets a published Source, an editor too', async () => {
    expect(await ask('source.byId', { id: pub }, false)).toHaveLength(1)
    expect(await ask('source.byId', { id: pub }, true)).toHaveLength(1)
  })

  it('a draft Source is hidden from a visitor and shown to an editor', async () => {
    expect(await ask('source.byId', { id: draft }, false)).toEqual([])
    expect(await ask('source.byId', { id: draft }, true)).toHaveLength(1)
  })

  it('a Source without state counts as published, for both', async () => {
    expect(await ask('source.byId', { id: plain }, false)).toHaveLength(1)
    expect(await ask('source.byId', { id: plain }, true)).toHaveLength(1)
  })

  it('the sections of a draft are hidden with it', async () => {
    expect(await ask('source.sections', { id: draft }, false)).toEqual([])
    expect(await ask('source.sections', { id: draft }, true)).toHaveLength(1)
    expect(await ask('source.sections', { id: pub }, false)).toEqual([{ order: 1, content: '[]' }])
  })

  it('a draft that cites a published Source is not named to a visitor', async () => {
    const visitor = await ask('source.referrers', { id: pub }, false)
    expect(visitor.map(r => r.key)).toEqual([pubRef])
    const editor = await ask('source.referrers', { id: pub }, true)
    expect(editor.map(r => r.key).sort()).toEqual([draftRef, pubRef].sort())
  })

  it('an Article follows the same rule, sections included', async () => {
    expect(await ask('article.bySlug', { slug: art }, false)).toEqual([])
    expect(await ask('article.bySlug', { slug: art }, true)).toHaveLength(1)
    expect(await ask('article.sections', { slug: art }, false)).toEqual([])
    expect(await ask('article.sections', { slug: art }, true)).toHaveLength(1)
  })
})
