/**
 * The page sync's writes against the local Neo4j (#535): create, overwrite, remove, and a second run that changes
 * nothing. Opt in with `npm run test:neo4j`.
 *
 * Safe by construction: localhost only, its own two pages with a slug starting `zz-test-<run>-`, card ids under those
 * pages only (every write matches page and card), and everything made is removed afterwards.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import neo4j from 'neo4j-driver'
import { neo4jDriver } from './person-sync.ts'
import { backupQuery, graphQuery, planPages, wantedCards, writesFor, type GraphCard, type PageDocs, type PageName } from './page-sync.ts'

const ENABLED = process.env.NEO4J_TEST === '1'
const RUN = Math.random().toString(36).slice(2, 8)
const P = `zz-test-${RUN}-`
const PAGES: Record<PageName, string> = { home: `${P}home`, about: `${P}about` }

const driver = ENABLED ? neo4jDriver() : (null as never)
async function run(cypher: string, params: Record<string, unknown> = {}) {
  const s = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try { return (await s.run(cypher, params)).records.map(r => r.toObject()) } finally { await s.close() }
}
const cleanup = () => run(`
  MATCH (p:Page) WHERE p.slug STARTS WITH 'zz-test-'
  OPTIONAL MATCH (p)-[:HAS_CARD]->(c:Card)
  OPTIONAL MATCH (c)-[:HAS_CONTENT]->(d:Description)
  DETACH DELETE d, c, p`).then(() => run(`MATCH (s:Source) WHERE s.id STARTS WITH 'img:sanity:image-ff00' DETACH DELETE s`))

const text = (t: string) => [{ _type: 'block', _key: 'k', style: 'normal', markDefs: [], children: [{ _type: 'span', text: t, marks: [] }] }]
const docs = (cards: { _key: string, title: string, description: unknown }[]): PageDocs => ({
  home:  { _id: 'home', _updatedAt: '', description: 'Tittel', topCards: cards.map(c => ({ ...c, image: { asset: { _ref: 'image-ff00-1x1-png' } } })), bottomCards: [] },
  about: { _id: 'aboutUs', _updatedAt: '', description: text('Om oss.') },
  partners: [{ _id: 'p1', _updatedAt: '', title: 'Partner', description: text('p') }],
})

async function sync(d: PageDocs) {
  const graph = (await run(graphQuery, { slugs: Object.values(PAGES) }))
    .map(o => ({ ...o, order: neo4j.isInt(o.order) ? o.order.toNumber() : o.order }) as GraphCard)
  const wanted = wantedCards(d)
  // The library names the two pages 'home' and 'about'; the graph rows carry the test's slugs.
  const named = graph.map(g => ({ ...g, page: g.page === PAGES.home ? 'home' : 'about' }))
  const plan = planPages(wanted, named)
  plan.remove = plan.remove.map(g => ({ ...g, page: PAGES[g.page as PageName] }))
  // Card ids are unique in the whole graph, so the test's cards are not `card:home:1`.
  plan.create = plan.create.map(c => ({ ...c, id: `${P}${c.id}` }))
  const s = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try { await s.executeWrite(async tx => { for (const w of writesFor(plan, PAGES)) await tx.run(w.query, { rows: w.rows }) }) } finally { await s.close() }
  return plan
}

const stored = () => run(`
  MATCH (p:Page {slug: $slug})-[:HAS_CARD]->(c:Card)
  RETURN c.title AS title, c.sanityKey AS key, size([(c)-[:HAS_CONTENT]->(d) | d]) AS sections,
         size([(c)-[:HAS_HERO_IMAGE]->(i) | i]) AS pictures
  ORDER BY c.order`, { slug: PAGES.home })
  .then(rows => rows.map(r => [r.title, r.key, Number(r.sections), Number(r.pictures)]))

describe.skipIf(!ENABLED)('page sync writes, against the local Neo4j', () => {
  beforeAll(async () => {
    const host = (process.env.NEO4J_URI ?? '').replace(/^[a-z0-9+.-]+:\/\//, '').replace(/[:/].*$/, '')
    if (!/^(localhost|127\.0\.0\.1|::1)$/.test(host)) throw new Error(`NEO4J_URI points at ${host}: this test only runs against localhost`)
    await cleanup()
    await run(`CREATE (:Page {slug: $home}), (:Page {slug: $about})`, PAGES)
  })
  afterAll(async () => { if (ENABLED) { await cleanup(); await driver.close() } })

  const first = [{ _key: 'a', title: 'En', description: text('a') }, { _key: 'b', title: 'To', description: text('b') }]

  it('makes the cards, with their text and picture, and a second run writes nothing', async () => {
    expect((await sync(docs(first))).create).toHaveLength(5)
    expect(await stored()).toEqual([['En', 'home:a', 1, 1], ['To', 'home:b', 1, 1], ['Tittel', 'home:description', 0, 0]])
    expect(await sync(docs(first))).toEqual({ update: [], create: [], remove: [], own: [] })
  })

  it('writes over an edit, removes what left Sanity, and backs up what was there', async () => {
    await run(`MATCH (:Page {slug: $slug})-[:HAS_CARD]->(c:Card {sanityKey: 'home:a'}) SET c.title = 'Endret'`, { slug: PAGES.home })
    const backup = await run(backupQuery, { slugs: [PAGES.home] })
    expect(backup).toHaveLength(3)

    await sync(docs([first[0]]))
    expect(await stored()).toEqual([['En', 'home:a', 1, 1], ['Tittel', 'home:description', 0, 0]])
  })
})
