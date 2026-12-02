/**
 * The stations of the BOAC legs of the Balder transports (RAF Jurby, Croydon Airport), as a review bundle of their
 * own (#467, #493). They are accepted before the leg bundles that link to them: an accept refuses a link to an
 * entity that is not there yet.
 *
 *   node scripts/bundles/balder-stations.ts [--site=https://forestboys.pages.dev] [--out=data/balder/stations] [--production] [--write]
 *
 * A dry run unless --write: it reads the graph, says what would be created, and writes nothing. --write writes the
 * bundle to a file; `send-bundles` sends it, and nothing enters the graph without an accept. The graph is only read.
 * A station that is in the graph is left alone.
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { refOf, sourceRefText, validatePackage, type BundlePackage } from '../../functions/_lib/bundle-package.ts'
import { buildBundleBody } from '../../functions/_lib/bundle-from-package.ts'
import { validateBundle } from '../../functions/_lib/bundle-validate.ts'
import { diffPackage, type Match } from '../../functions/_lib/snapshot-diff.ts'
import { NEW_STATIONS, stationSnapshots } from '../lib/balder.ts'
import { loadEnv, WRITE } from '../lib/env.ts'
import { findNode } from '../lib/package-graph.ts'
import { neo4jDriver } from '../lib/person-sync.ts'

loadEnv()

const arg = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3)
const stop = (message: string): never => { console.error(message); process.exit(1) }
const site = (arg('site') ?? 'https://forestboys.pages.dev').replace(/\/$/, '')

const driver  = neo4jDriver()
const session = driver.session({ defaultAccessMode: neo4j.session.READ })
const matches = new Map<string, Match>()
let pkg: BundlePackage
let diff

try {
  const there = new Set<string>()
  for (const { slug } of NEW_STATIONS) {
    const found = await findNode(session, 'Station', slug, sourceRefText({ site, path: `/station/${slug}` }))
    if (found) there.add(found.key)
  }
  if (there.size) console.log(`  already in the graph, left alone: ${[...there].join(', ')}`)

  pkg = { schemaVersion: 1, origin: { site, madeAt: new Date().toISOString(), filter: 'Balder stations' }, entities: stationSnapshots(site, there) }
  const problems = validatePackage(pkg)
  if (problems.length) stop(`the package cannot be used:\n  ${problems.join('\n  ')}`)
  for (const s of pkg.entities) matches.set(refOf(s), { live: null, linked: false })
  diff = await diffPackage(pkg, s => matches.get(refOf(s))!)
} finally {
  await session.close()
  await driver.close()
}

for (const e of diff.entities) console.log(`  ${e.entityId}: ${e.ops.map(o => o.op === 'create-entity' ? `create (${o.edges.length} links)` : o.op).join('; ')}`)

const body = buildBundleBody(pkg, diff, new Date().toISOString())
if (!body) { console.log('\nNothing to do: the graph has the stations.'); process.exit(0) }
body.summary = `Balder: stasjonene RAF Jurby og Croydon Airport, for etappene Leuchars → Jurby → Croydon. Godkjennes før etappene.`
const checked = validateBundle(body)
if (typeof checked === 'string') stop(`ingest would refuse the bundle: ${checked}`)

const dir = resolve(arg('out') ?? 'data/balder/stations')
const out = join(dir, `${body.bundleId.replace(/:/g, '_')}.json`)
if (!WRITE) {
  console.log(`\n(dry run — pass --write to write ${out})`)
} else {
  mkdirSync(dir, { recursive: true })
  writeFileSync(out, `${JSON.stringify(body, null, 2)}\n`)
  console.log(`\nwritten: ${out}\nSend it with scripts/bundles/send-bundles.ts --dir=${dir} --url=<site>/api/proposals/ingest`)
}
