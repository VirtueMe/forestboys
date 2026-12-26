/**
 * Apply the Sanity → graph sync of who was at a location or station (#553). The rules are in scripts/lib/stay-sync.ts and
 * docs/SANITY-SYNC.md («Who was at a place»). Run it after the person, location and station syncs, which make the nodes.
 *
 * A dry run unless --write. Removed stays and their notes are first saved to data/sanity-delta/stays-before-<time>.json.
 *
 * Usage: node scripts/sync/sync-stay.ts [--production] [--write]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j } from '../lib/person-sync.ts'
import { tombstonedIds } from '../lib/tombstones.ts'
import {
  STAY_KINDS, backupQuery, createQuery, fetchSanityPersonIds, fetchSanityStayPlaces, peopleQuery, placesQuery, planStays,
  removeQuery, staysQuery, type GraphStays, type StayPlan,
} from '../lib/stay-sync.ts'
import { touchedCopies } from '../lib/working-copy-sync.ts'
loadEnv()

const write = process.argv.includes('--write')
const OUT = resolve(process.cwd(), 'data', 'sanity-delta')
const BATCH = 200
const asInt = (v: unknown): number => (neo4j.isInt(v) ? v.toNumber() : (v as number))

async function main() {
  const sanityPeople = await fetchSanityPersonIds()
  const fetched = await Promise.all(STAY_KINDS.map(async k => ({ ...k, docs: await fetchSanityStayPlaces(k.kind) })))
  // An answer with nobody anywhere is a failed read, not an emptied Sanity: nothing is removed on it.
  if (!sanityPeople.size || fetched.some(f => !f.docs.some(d => d.people?.length))) {
    throw new Error('Sanity answered with no people — stopping')
  }

  const driver = await connectNeo4j()
  const read = driver.session({ defaultAccessMode: neo4j.session.READ })
  try {
    const people = new Set((await read.run(peopleQuery)).records.map(r => r.get('id') as string))
    const dead = await tombstonedIds(driver)
    const plans: ((typeof STAY_KINDS)[number] & { plan: StayPlan })[] = []
    for (const { kind, label, docs } of fetched) {
      const graph: GraphStays = {
        people,
        places: new Map((await read.run(placesQuery(label))).records.map(r =>
          [r.get('id') as string, { slug: r.get('slug') as string, category: r.get('category'), type: r.get('type') }])),
        stays: (await read.run(staysQuery(label))).records.map(r => r.toObject() as GraphStays['stays'][number]),
      }
      const plan = planStays(kind, docs, sanityPeople, graph, dead)
      console.log(`${label}: ${docs.length} in Sanity, ${graph.stays.length} stays in the graph`)
      console.log(`  Missing, to link: ${plan.create.length}`)
      console.log(`  Not listed in Sanity, to remove: ${plan.remove.length}`)
      console.log(`  Listed, but the graph lacks the person or place: ${plan.unresolved.length}`)
      for (const u of plan.unresolved.slice(0, 30)) console.log(`    ${u}`)
      if (plan.trashed) console.log(`  Listed, but deleted in the app: ${plan.trashed}`)
      plans.push({ kind, label, plan })
    }

    mkdirSync(OUT, { recursive: true })
    writeFileSync(resolve(OUT, 'stay-sync-plan.json'), JSON.stringify({ generatedAt: new Date().toISOString(), plans }, null, 2) + '\n')

    const changed = (label: string) => plans.filter(p => p.label === label).flatMap(p => [...p.plan.create, ...p.plan.remove])
    const copies = await touchedCopies(driver, {
      people:    plans.flatMap(p => [...p.plan.create, ...p.plan.remove].map(s => s.personId)),
      locations: changed('Location').map(s => s.placeId),
      stations:  changed('Station').map(s => s.placeId),
    }, write)

    if (!write) { console.log('\n(dry run — pass --write to apply)'); return }
    if (!plans.some(p => p.plan.create.length || p.plan.remove.length)) { console.log('\nNothing to write.'); return }

    const removed = []
    for (const { label, plan } of plans) {
      removed.push(...(await read.run(backupQuery(label), { ids: plan.remove.map(s => s.id) })).records.map(r => r.toObject()))
    }
    const file = resolve(OUT, `stays-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(file, JSON.stringify({ created: plans.flatMap(p => p.plan.create.map(s => s.id)), removed }) + '\n')
    console.log(`\nBackup: ${file}`)

    const ws = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    try {
      for (const { label, plan } of plans) {
        const run = async (query: string, params: Record<string, unknown>, expected: number, what: string) => {
          const n = asInt((await ws.executeWrite(tx => tx.run(query, params))).records[0].get('n'))
          if (n !== expected) throw new Error(`${label} ${what}: ${n} of ${expected} — stopping`)
        }
        for (let i = 0; i < plan.create.length; i += BATCH) {
          const rows = plan.create.slice(i, i + BATCH)
          await run(createQuery(label), { rows }, rows.length, `create batch at ${i}`)
        }
        if (plan.remove.length) await run(removeQuery(label), { ids: plan.remove.map(s => s.id) }, plan.remove.length, 'remove')
        console.log(`${label}: ${plan.create.length} linked, ${plan.remove.length} removed`)
      }
      await copies.drop()
      await ws.run(`MERGE (s:SyncState {source: 'sanity', type: 'stay'}) SET s.at = datetime()`)
    } finally { await ws.close() }
  } finally {
    await read.close()
    await driver.close()
  }
}
main().catch(e => { console.error(e); process.exit(1) })
