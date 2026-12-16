/**
 * Give every existing entity `state: 'published'` (#372; docs/SCHEMA.md «Publication state»).
 *
 * Prints, per kind, how many nodes are without a state, published, draft or hold some other value, before and (with
 * --write) after. Only a node with no `state` is changed; `draft`, `published` and any other value stay as they are,
 * so a second run changes nothing. Exits 1 if, after the write, a node is still without a state or a count moved.
 *
 * Usage: node scripts/migrations/set-entity-state.ts [--production] [--write]
 */

import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j } from '../lib/person-sync.ts'
import { backfillStates, countStates, problems, summarise, type StateRow } from '../lib/entity-state-backfill.ts'
loadEnv()

const write = process.argv.includes('--write')

function print(title: string, rows: StateRow[]) {
  console.log(`\n${title}`)
  console.log(`  ${'kind'.padEnd(14)} ${'total'.padStart(7)} ${'none'.padStart(7)} ${'published'.padStart(10)} ${'draft'.padStart(6)} ${'other'.padStart(6)}`)
  for (const r of rows) {
    console.log(`  ${r.kind.padEnd(14)} ${String(r.total).padStart(7)} ${String(r.none).padStart(7)} ${String(r.published).padStart(10)} ${String(r.draft).padStart(6)} ${String(r.other).padStart(6)}`)
  }
}

async function main() {
  const driver = await connectNeo4j()
  const session = driver.session({ defaultAccessMode: write ? neo4j.session.WRITE : neo4j.session.READ })
  try {
    const before = summarise(await countStates(session))
    print('Before', before)
    const odd = before.filter(r => r.other > 0)
    if (odd.length) console.log(`\n«other» is a state that is neither draft nor published; it is left as it is: ${odd.map(r => `${r.kind} ${r.other}`).join(', ')}`)
    const toSet = before.reduce((n, r) => n + r.none, 0) // a node with two of these labels counts under each

    if (!write) { console.log(`\n${toSet} nodes would get state «published» (dry run — pass --write to apply)`); return }

    const changed = await backfillStates(session)
    const set = Object.values(changed).reduce((a, b) => a + b, 0)
    const after = summarise(await countStates(session))
    print('After', after)
    console.log(`\nSet «published» on ${set} nodes`)
    const bad = problems(before, after)
    if (bad.length) { for (const b of bad) console.error(`✗ ${b}`); process.exitCode = 1 }
  } finally {
    await session.close()
    await driver.close()
  }
}
void main().catch(e => { console.error(e); process.exit(1) })
