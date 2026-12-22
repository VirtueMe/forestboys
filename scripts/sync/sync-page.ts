/**
 * Apply the Sanity → graph sync of the start page and the about page (#535). The rules are in scripts/lib/page-sync.ts
 * and docs/SANITY-SYNC.md («Site pages and partners»). Sanity wins over the admin pages until the cutover.
 *
 * Before writing, both pages' cards are saved to data/sanity-delta/pages-before-<time>.json.
 *
 * Usage: node scripts/sync/sync-page.ts [--production] [--write]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j } from '../lib/person-sync.ts'
import { backupQuery, fetchSanityPages, graphQuery, planPages, wantedCards, writesFor, type GraphCard, type PageName } from '../lib/page-sync.ts'
loadEnv()

const write = process.argv.includes('--write')
const PAGES: Record<PageName, string> = { home: 'home', about: 'about' }
const OUT = resolve(process.cwd(), 'data', 'sanity-delta')

async function main() {
  const docs = await fetchSanityPages()
  const driver = await connectNeo4j()
  try {
    const read = driver.session({ defaultAccessMode: neo4j.session.READ })
    let graph: GraphCard[], snapshot: Record<string, unknown>[]
    try {
      graph = (await read.run(graphQuery, { slugs: Object.values(PAGES) })).records.map(r => {
        const o = r.toObject()
        return { ...o, order: neo4j.isInt(o.order) ? o.order.toNumber() : o.order } as GraphCard
      })
      snapshot = (await read.run(backupQuery, { slugs: Object.values(PAGES) })).records.map(r => r.toObject())
    } finally { await read.close() }

    const wanted = wantedCards(docs)
    const plan = planPages(wanted, graph)
    const changed = plan.update.filter(u => u.changes.length)
    console.log(`\nPages: ${wanted.length} cards in Sanity, ${graph.length} in the graph`)
    console.log(`  To overwrite: ${changed.length}`)
    for (const u of changed) console.log(`    ~ ${u.id} «${u.wanted.title}»: ${u.changes.join(', ')}`)
    console.log(`  New: ${plan.create.length}`)
    for (const c of plan.create) console.log(`    + ${c.id} «${c.wanted.title}»`)
    console.log(`  Gone from Sanity, to remove: ${plan.remove.length}`)
    for (const g of plan.remove) console.log(`    - ${g.id} «${g.title ?? ''}»`)
    console.log(`  Stamp only: ${plan.update.length - changed.length}`)
    console.log(`  Own cards, left alone: ${plan.own.length}${plan.own.length ? `: ${plan.own.map(g => g.id).join(', ')}` : ''}`)

    mkdirSync(OUT, { recursive: true })
    writeFileSync(resolve(OUT, 'page-sync-plan.json'), JSON.stringify({ generatedAt: new Date().toISOString(), ...plan }, null, 2) + '\n')

    if (!write) { console.log('\n(dry run — pass --write to apply)'); return }
    const writes = writesFor(plan, PAGES)
    if (!writes.length) { console.log('  Nothing to write.'); return }

    const file = resolve(OUT, `pages-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(file, JSON.stringify(snapshot) + '\n')
    console.log(`  Backup of ${snapshot.length} cards: ${file}`)

    const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    try {
      await session.executeWrite(async tx => { for (const w of writes) await tx.run(w.query, { rows: w.rows }) })
      const newest = [docs.home, docs.about, ...docs.partners].map(d => d._updatedAt).reduce((a, b) => (b > a ? b : a))
      await session.run(`MERGE (s:SyncState {source: 'sanity', type: 'page'}) SET s.importedUpTo = $newest, s.at = datetime()`, { newest })
      console.log(`  Applied: ${changed.length} overwritten, ${plan.create.length} created, ${plan.remove.length} removed.`)
    } finally { await session.close() }
  } finally { await driver.close() }
}
main().catch(e => { console.error(e); process.exit(1) })
