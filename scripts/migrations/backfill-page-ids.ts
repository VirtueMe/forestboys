/**
 * Give every existing page a permanent `id` (#545; docs/SCHEMA.md «Page id»).
 *
 * Prints, per label, how many pages there are and how many have no id, before and (with --write) after. A page that has
 * an id keeps it, so a second run changes nothing. Exits 1 if, after the write, a page is still without one or two share one.
 * Run `add-page-id-constraints.cypher` afterwards.
 *
 * Order: merge and deploy first (Pages, and the sync runs from main), then backfill. A page made by the old code after the
 * backfill has no id, and the constraint does not refuse a missing one. Running it again is safe and gives it one.
 *
 * Usage: node scripts/migrations/backfill-page-ids.ts [--production] [--write]
 */

import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j } from '../lib/person-sync.ts'
import { backfillIds, countIds, type IdRow } from '../lib/page-id-backfill.ts'
loadEnv()

const write = process.argv.includes('--write')

function print(title: string, rows: IdRow[]) {
  console.log(`\n${title}`)
  console.log(`  ${'label'.padEnd(14)} ${'total'.padStart(7)} ${'no id'.padStart(7)} ${'shared'.padStart(7)}`)
  for (const r of rows) console.log(`  ${r.label.padEnd(14)} ${String(r.total).padStart(7)} ${String(r.without).padStart(7)} ${String(r.shared).padStart(7)}`)
}

async function main() {
  const driver = await connectNeo4j()
  const session = driver.session({ defaultAccessMode: write ? neo4j.session.WRITE : neo4j.session.READ })
  try {
    const before = await countIds(session)
    print('Before', before)
    const toSet = before.reduce((n, r) => n + r.without, 0)
    if (!write) { console.log(`\n${toSet} pages would get an id (dry run — pass --write to apply)`); return }

    const set = Object.values(await backfillIds(session)).reduce((a, b) => a + b, 0)
    const after = await countIds(session)
    print('After', after)
    console.log(`\nSet an id on ${set} pages`)
    const bad = after.filter(r => r.without > 0 || r.shared > 0)
    if (bad.length) { console.error(`✗ still without an id or sharing one: ${bad.map(r => r.label).join(', ')}`); process.exitCode = 1 }
  } finally {
    await session.close()
    await driver.close()
  }
}
void main().catch(e => { console.error(e); process.exit(1) })
