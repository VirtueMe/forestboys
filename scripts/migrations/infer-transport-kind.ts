/**
 * One-shot: give each Transport a `kind` (`aircraft` or `vessel`) from its free-text
 * `type` (#458), so crew roles can be checked against it.
 *
 * - Only a transport without a `kind` is looked at, so a kind an editor has set
 *   is never overwritten and the script can run again.
 * - A type that does not say which it is («Transport/Passenger», «Troop transport»)
 *   is left without a kind, and listed below: the editor sets it on the transport.
 * - The Sanity sync does not write `kind`.
 *
 * Usage: node scripts/migrations/infer-transport-kind.ts [--production] [--write]
 */

import neo4j from 'neo4j-driver'
import { loadEnv, WRITE } from '../lib/env.ts'
import { inferKind } from '../../src/utils/transportKind.ts'

const env = loadEnv()

async function main() {
  const driver = neo4j.driver(
    process.env.NEO4J_URI!,
    neo4j.auth.basic(process.env.NEO4J_USERNAME!, process.env.NEO4J_PASSWORD!),
    { disableLosslessIntegers: true },
  )
  console.log(`Target: ${env.host}`)
  const session = driver.session()
  try {
    const r = await session.run(`
      MATCH (t:Transport) WHERE t.kind IS NULL
      RETURN t.type AS type, collect(t.slug) AS slugs`)
    const groups = r.records.map(rec => rec.toObject() as { type: string | null; slugs: string[] })

    const sets: { slug: string; kind: string }[] = []
    const unclear = new Map<string, number>()
    let noType = 0
    for (const g of groups) {
      const kind = inferKind(g.type)
      if (kind) sets.push(...g.slugs.map(slug => ({ slug, kind })))
      else if (g.type) unclear.set(g.type, (unclear.get(g.type) ?? 0) + g.slugs.length)
      else noType += g.slugs.length
    }

    const count = (k: string) => sets.filter(s => s.kind === k).length
    console.log(`Transport without kind: ${groups.reduce((n, g) => n + g.slugs.length, 0)}`)
    console.log(`  aircraft: ${count('aircraft')}   vessel: ${count('vessel')}`)
    console.log(`  no type, left alone: ${noType}`)
    console.log(`  type unclear, left alone: ${[...unclear.values()].reduce((a, b) => a + b, 0)}`)
    for (const [type, n] of [...unclear].sort((a, b) => b[1] - a[1])) console.log(`    ${n}  ${type}`)

    if (!WRITE) { console.log('\n(dry run — pass --write to set the kinds)'); return }

    await session.executeWrite(tx => tx.run(`
      UNWIND $sets AS s
      MATCH (t:Transport {slug: s.slug}) WHERE t.kind IS NULL
      SET t.kind = s.kind`, { sets }))
    const check = await session.run(`MATCH (t:Transport) RETURN t.kind AS kind, count(*) AS n ORDER BY kind`)
    console.log('\nAfter:', check.records.map(c => `${c.get('kind') ?? 'none'}: ${c.get('n')}`).join(' · '))
  } finally {
    await session.close()
    await driver.close()
  }
}
void main().catch(e => { console.error(e); process.exit(1) })
