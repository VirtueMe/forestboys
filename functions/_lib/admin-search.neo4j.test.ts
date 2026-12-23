import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { searchPages, SEARCH_KINDS } from './admin-search.ts'
import { termPattern } from './text-search.ts'

const env: Neo4jEnv = {
  NEO4J_URI:      process.env.NEO4J_URI      ?? 'bolt://localhost:7687',
  NEO4J_USERNAME: process.env.NEO4J_USERNAME ?? 'neo4j',
  NEO4J_PASSWORD: process.env.NEO4J_PASSWORD ?? 'milorg-local',
}

const mark = `zz555-${Date.now()}`
// The term is split over two spans, as bold text or a link would split it.
const split = JSON.stringify([{ _type: 'block', _key: 'b', children: [
  { _type: 'span', _key: 's1', text: 'Var i Zzq' }, { _type: 'span', _key: 's2', text: '.D i 1944' },
] }])

describe.runIf(process.env.NEO4J_TEST)('admin text search (real Neo4j)', () => {
  beforeAll(async () => {
    await runCypher(env, `
      CREATE (:Person {slug: $mark + '-p', canonicalName: 'Zz Person', state: 'draft'})
             -[:HAS_CONTENT]->(:Description {id: $mark + '-d', order: 1, content: $split})
      CREATE (:Transport {slug: $mark + '-t', canonicalName: 'Zz Båt'})
      CREATE (:Incident {slug: $mark + '-i', title: 'Slipp til Zzq D'})
      CREATE (:Outline {slug: $mark + '-o', canonicalName: 'Zz Outline'})-[:HAS_NAME]->(:Name {value: 'ZzqD', id: $mark + '-n'})
    `, { mark, split }, 'Write')
  })

  afterAll(async () => {
    await runCypher(env, `
      MATCH (n) WHERE n.slug STARTS WITH $mark
      OPTIONAL MATCH (n)-[:HAS_CONTENT|HAS_NAME]->(part)
      DETACH DELETE n, part
    `, { mark }, 'Write')
  })

  const search = async (kinds: Parameters<typeof searchPages>[2]) =>
    (await searchPages(c => runCypher(env, c, {}, 'Read'), termPattern('Zzq.D')!, kinds))
      .filter(h => h.slug.startsWith(mark))

  it('finds names, titles and split text in the four kinds, drafts too', async () => {
    const hits = await search(SEARCH_KINDS)
    expect(hits.map(h => h.kind)).toEqual(['person', 'event', 'outline'])
    expect(hits[0]).toMatchObject({ name: 'Zz Person', path: `/person/${mark}-p`, snippet: { match: 'Zzq.D' } })
  })

  it('searches only the kinds asked for', async () => {
    expect((await search(['event'])).map(h => h.kind)).toEqual(['event'])
  })
})
