/**
 * The public slug queries (#507) against the local Neo4j: a visitor is not led to a draft, by its slug, by a spelling of
 * it or by an old address; an editor is. Opt in with `npm run test:neo4j`. Localhost only; touches only nodes whose slug
 * starts with `zz-test-`.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from '../_lib/neo4j.ts'
import { QUERIES } from './registry.ts'
import { validateParams } from './define.ts'
import { zeroVariants, slugKey } from '../../src/utils/slugResolver.ts'

const E = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env
const ENABLED = E.NEO4J_TEST === '1'

const env = {
  NEO4J_URI: E.NEO4J_URI ?? '', NEO4J_HTTP_URI: E.NEO4J_HTTP_URI,
  NEO4J_USERNAME: E.NEO4J_USERNAME ?? '', NEO4J_PASSWORD: E.NEO4J_PASSWORD ?? '',
} as Neo4jEnv

const P = `zz-test-${Math.random().toString(36).slice(2, 8)}-`
const s = (n: string) => `${P}${n}`

function ask(name: string, params: Record<string, unknown>, drafts: boolean) {
  const q = QUERIES.get(name)!
  return runCypher<Record<string, unknown>>(env, q.cypher, { ...validateParams(q.params, params), drafts }, 'Read')
}
const resolve = (slug: string, drafts: boolean) =>
  ask('slug.resolve', { exact: slug, keys: zeroVariants(slugKey(slug)) }, drafts)

async function cleanup() {
  await runCypher(env, `MATCH (n) WHERE n.slug STARTS WITH $p DETACH DELETE n`, { p: P })
}

describe.skipIf(!ENABLED)('slug.resolve and slug.aliasTarget, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = env.NEO4J_URI.replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    // A draft and a published page whose slugs differ only in spelling, one old address to each, one to a node without state.
    await runCypher(env, `
      CREATE (pub:Operation {slug: $pub, state: 'published'})
      CREATE (dr:Operation {slug: $dr, state: 'draft'})
      CREATE (old:Person {slug: $old})
      CREATE (:SlugAlias {route: '/events/', slug: $aPub})-[:ALIAS_OF]->(pub)
      CREATE (:SlugAlias {route: '/events/', slug: $aDr})-[:ALIAS_OF]->(dr)
      CREATE (:SlugAlias {route: '/person/', slug: $aOld})-[:ALIAS_OF]->(old)`,
      { pub: s('ax-13'), dr: s('ax13'), old: s('kare'), aPub: s('was-pub'), aDr: s('was-dr'), aOld: s('was-old') })
  })
  afterAll(async () => { if (ENABLED) await cleanup() })

  it('a visitor finds the published page and an editor finds the draft too', async () => {
    expect((await resolve(s('ax-13'), false)).map(r => r.slug)).toEqual([s('ax-13')])
    expect((await resolve(s('ax-13'), true)).map(r => r.slug).sort()).toEqual([s('ax-13'), s('ax13')])
  })

  it('a draft is not named to a visitor, by its slug or by a spelling of it', async () => {
    expect(await resolve(s('ax13'), false)).toHaveLength(1)                       // the spelling reaches the published one only
    expect((await resolve(s('ax13'), false))[0].slug).toBe(s('ax-13'))
  })

  it('an old address leads to a published page, not to a draft', async () => {
    expect(await resolve(s('was-pub'), false)).toMatchObject([{ slug: s('was-pub'), target: s('ax-13') }])
    expect(await resolve(s('was-dr'), false)).toHaveLength(0)
    expect(await resolve(s('was-dr'), true)).toMatchObject([{ target: s('ax13') }])
  })

  it('a page without state counts as published', async () => {
    expect(await resolve(s('kare'), false)).toHaveLength(1)
  })

  it('slug.aliasTarget follows the same rule', async () => {
    expect(await ask('slug.aliasTarget', { route: '/events/', slug: s('was-pub') }, false)).toEqual([{ slug: s('ax-13') }])
    expect(await ask('slug.aliasTarget', { route: '/events/', slug: s('was-dr') }, false)).toHaveLength(0)
    expect(await ask('slug.aliasTarget', { route: '/events/', slug: s('was-dr') }, true)).toEqual([{ slug: s('ax13') }])
    expect(await ask('slug.aliasTarget', { route: '/person/', slug: s('was-old') }, false)).toEqual([{ slug: s('kare') }])
    expect(await ask('slug.aliasTarget', { route: '/person/', slug: s('was-pub') }, false)).toHaveLength(0)   // the route counts
  })
})
