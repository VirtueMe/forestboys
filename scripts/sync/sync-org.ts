/**
 * Apply the Sanity → graph sync of organizations and districts (#300, part of #156). The rules, and the hash check that
 * decides what is written, are in scripts/lib/org-sync.ts and docs/SANITY-SYNC.md («Organizations and districts»).
 *
 * Sanity is master: a field where the graph differs is overwritten, an editor's change too (#548).
 * A document new in Sanity gets a node by the import's rule (an organization with
 * the `NN-` sort prefix split off, a district as a Unit of type district). The slug is not changed by a rename. Nodes with
 * no Sanity document are removed (#571).
 *
 * Before writing, the nodes it will change are saved to data/sanity-delta/<type>-before-<time>.json.
 *
 * Usage: node scripts/sync/sync-org.ts --type=organization|district|all [--production] [--write]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j, neo4jDriver, type Doc } from '../lib/person-sync.ts'
import {
  DISTRICT, ORGANIZATION, applyQuery, backupQuery, classifyOrg, createQuery, fetchSanityOrgs, graphQuery, newOrgProps,
  newSlug, planOrg, sanityValue, slugsQuery, type GraphOrg, type OrgFieldName, type OrgKind, type OrgRow, type OrgVerdict,
} from '../lib/org-sync.ts'
import { tombstonedIds } from '../lib/tombstones.ts'
import { removeDeleted } from '../lib/removed-sync.ts'
import { touchedCopies } from '../lib/working-copy-sync.ts'
loadEnv()

const write = process.argv.includes('--write')
const typeArg = process.argv.find(a => a.startsWith('--type='))?.slice('--type='.length)
const BATCH = 100
const OUT = resolve(process.cwd(), 'data', 'sanity-delta')
const SLUG_RE = /^[a-z0-9-]+$/
const KINDS: Record<string, OrgKind> = { organization: ORGANIZATION, district: DISTRICT }
const kinds: OrgKind[] = typeArg === 'all' ? Object.values(KINDS) : typeArg && KINDS[typeArg] ? [KINDS[typeArg]] : []
if (!kinds.length) {
  console.error(`--type=<${[...Object.keys(KINDS), 'all'].join('|')}> is required.`)
  process.exit(2)
}

const asInt = (v: unknown): number => (neo4j.isInt(v) ? v.toNumber() : (v as number))
const name = (d: Doc) => (typeof d.name === 'string' ? d.name : '')

async function syncKind(kind: OrgKind, driver: ReturnType<typeof neo4jDriver>, errors: string[]): Promise<boolean> {
  const read = driver.session({ defaultAccessMode: neo4j.session.READ })
  let docs, graph: Map<string, GraphOrg>, taken: Set<string>
  try {
    docs = await fetchSanityOrgs(kind)
    graph = new Map((await read.run(graphQuery(kind))).records.map(r => {
      const o = r.toObject()
      const stamps = Object.fromEntries(Object.entries(o.stamps as Record<string, string | null>).filter(([, v]) => v))
      return [o.sanityId as string, { ...o, stamps } as GraphOrg]
    }))
    taken = new Set((await read.run(slugsQuery(kind))).records.map(r => r.get('slug') as string))
  } finally { await read.close() }
  const sanity = new Map(docs.map(d => [d._id, d]))

  // Where the graph differs from Sanity, or the stamp is behind.
  const count: Partial<Record<OrgFieldName, Record<OrgVerdict, number>>> = {}
  const held: string[] = []
  const rows: OrgRow[] = []
  for (const g of graph.values()) {
    const s = sanity.get(g.sanityId)
    if (!s) continue
    const verdicts = classifyOrg(kind, g, s)
    for (const v of verdicts) (count[v.field] ??= { clean: 0, already: 0 })[v.verdict]++
    const row = planOrg(kind, g, s, verdicts, held)
    if (row) rows.push(row)
  }

  // New in Sanity, and the slugs as they will be.
  const dead = await tombstonedIds(driver)   // deleted into the trash (#519): not made again
  const created = docs.filter(d => !graph.has(d._id) && !dead.has(d._id))
  const deleted = [...graph.values()].filter(g => !sanity.has(g.sanityId))
  const used = new Set(taken)
  for (const g of deleted) used.delete(g.slug)   // their slugs are free
  for (const d of created) {
    const slug = newSlug(kind, d)
    if (!slug) errors.push(`${kind.key}: no slug: ${d._id} («${name(d)}»)`)
    else if (!SLUG_RE.test(slug)) errors.push(`${kind.key}: odd slug: ${slug}`)
    else if (used.has(slug)) errors.push(`${kind.key}: slug taken: ${slug} (new ${d._id})`)
    used.add(slug)
    if (!sanityValue(kind, d, 'name').replace('|', '')) errors.push(`${kind.key}: no name: ${d._id}`)
  }

  // ── Report ──
  const stampOnly = rows.filter(r => !Object.keys(r.props).length).length
  console.log(`\n${kind.key}: ${docs.length} in Sanity, ${graph.size} in the graph`)
  console.log(`  To write: ${rows.length - stampOnly} node(s) with values, ${stampOnly} stamp only`)
  for (const [f, v] of Object.entries(count)) console.log(`    ${f.padEnd(6)} ${Object.entries(v).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(' · ')}`)
  console.log(`  New in Sanity: ${created.length}`)
  for (const d of created) console.log(`    + ${newSlug(kind, d)} — «${name(d)}»`)
  console.log(`  Deleted in Sanity, to remove: ${deleted.length}${deleted.length ? `: ${deleted.map(g => g.slug).join(', ')}` : ''}`)
  console.log(`  Left alone: ${held.length} field(s)`)
  for (const h of held.slice(0, 30)) console.log(`    ${h}`)
  if (held.length > 30) console.log(`    … and ${held.length - 30} more`)

  mkdirSync(OUT, { recursive: true })
  writeFileSync(resolve(OUT, `${kind.key}-sync-plan.json`), JSON.stringify({
    generatedAt: new Date().toISOString(), counts: count, held,
    rows: rows.filter(r => Object.keys(r.props).length).map(r => ({ slug: r.slug, props: r.props })),
    created: created.map(d => ({ slug: newSlug(kind, d), name: name(d) })),
    removed: deleted.map(g => g.slug),
  }, null, 2) + '\n')

  const copies = await touchedCopies(driver, {
    // A stamp alone changes nothing an editor could have edited.
    [kind.label === 'Unit' ? 'units' : 'organizations']: rows.filter(r => Object.keys(r.props).length).map(r => r.id),
    removed: [{ label: kind.label, ids: deleted.map(g => g.sanityId) }],
  }, write)

  if (!write) return true
  if (errors.length) return false
  if (!rows.length && !created.length && !deleted.length) { console.log('  Nothing to write.'); return true }

  await removeDeleted(driver, { name: kind.key, label: kind.label, ids: deleted.map(g => g.sanityId), inSanity: docs.length })

  // ── Backup ──
  const rs = driver.session({ defaultAccessMode: neo4j.session.READ })
  let snap: Record<string, unknown>[]
  try { snap = (await rs.run(backupQuery(kind), { ids: rows.map(r => r.id) })).records.map(r => r.toObject()) } finally { await rs.close() }
  const file = resolve(OUT, `${kind.key}-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, JSON.stringify({ created: created.map(d => d._id), nodes: snap }) + '\n')
  console.log(`  Backup of ${snap.length} nodes: ${file}`)

  const ws = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try {
    const run = async (query: string, batch: Record<string, unknown>[], what: string, i: number) => {
      const n = asInt((await ws.executeWrite(tx => tx.run(query, { rows: batch }))).records[0].get('n'))
      if (n !== batch.length) throw new Error(`${what} batch at ${i}: ${n} of ${batch.length} nodes matched — stopping`)
    }
    for (let i = 0; i < rows.length; i += BATCH) {
      await run(applyQuery(kind), rows.slice(i, i + BATCH).map(r => ({ id: r.id, props: r.props, stamps: r.stamps, at: r.at })), 'apply', i)
    }
    const news = created.map(d => ({ props: newOrgProps(kind, d) }))
    for (let i = 0; i < news.length; i += BATCH) await run(createQuery(kind), news.slice(i, i + BATCH), 'create', i)
    const newest = docs.map(d => d._updatedAt).reduce((a, b) => (b > a ? b : a), '')
    await ws.run(`MERGE (s:SyncState {source: 'sanity', type: $type}) SET s.importedUpTo = $newest, s.at = datetime()`, { type: kind.key, newest })
    await copies.drop()
    console.log(`  Applied: ${rows.length} node(s), ${created.length} created. SyncState ${kind.key}.importedUpTo = ${newest}`)
    return true
  } finally { await ws.close() }
}

async function main() {
  const driver = await connectNeo4j()
  try {
    const errors: string[] = []
    for (const kind of kinds) if (!(await syncKind(kind, driver, errors))) break
    if (errors.length) { console.error(`\nErrors (${errors.length}):\n  ${errors.join('\n  ')}`); process.exitCode = 1 }
    else if (!write) console.log('\n(dry run — pass --write to apply)')
  } finally { await driver.close() }
}
main().catch(e => { console.error(e); process.exit(1) })
