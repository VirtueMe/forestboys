/**
 * Apply the Sanity → graph sync of `links` for transports, locations, stations and outlines (#118, #301). The rules, and the
 * check that decides what is written, are in scripts/lib/link-sync.ts and docs/SANITY-SYNC.md («Links»).
 *
 * Sanity is master (#548): a node whose links differ gets Sanity's, one an editor added included. Nodes with no Sanity
 * document, and Sanity documents with no node, are left alone (a new node comes with its type's own sync).
 *
 * Before writing, the nodes it will change (stamp and links) are saved to data/sanity-delta/links-before-<type>-<time>.json.
 *
 * Usage: node scripts/sync/sync-link.ts --type=transport|location|station|outline|all [--production] [--write]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j, neo4jDriver } from '../lib/person-sync.ts'
import {
  LINK_KINDS, applyQuery, backupQuery, classifyLinks, fetchSanityLinks, graphQuery, sanityLinkSources, stampsFor,
  type GraphLinks, type LinkKind, type LinkVerdict,
} from '../lib/link-sync.ts'
loadEnv()

const write = process.argv.includes('--write')
const typeArg = process.argv.find(a => a.startsWith('--type='))?.slice('--type='.length)
const BATCH = 100
const OUT = resolve(process.cwd(), 'data', 'sanity-delta')
const kinds: LinkKind[] = typeArg === 'all' ? Object.values(LINK_KINDS) : typeArg && LINK_KINDS[typeArg] ? [LINK_KINDS[typeArg]] : []
if (!kinds.length) {
  console.error(`--type=<${[...Object.keys(LINK_KINDS), 'all'].join('|')}> is required.`)
  process.exit(2)
}

const asInt = (v: unknown): number => (neo4j.isInt(v) ? v.toNumber() : (v as number))

async function syncKind(kind: LinkKind, driver: ReturnType<typeof neo4jDriver>): Promise<boolean> {
  const read = driver.session({ defaultAccessMode: neo4j.session.READ })
  const [docs, graphRows] = await Promise.all([fetchSanityLinks(kind), read.run(graphQuery(kind))])
  await read.close()
  const graph = new Map<string, GraphLinks>(graphRows.records.map(r => [
    r.get('sanityId') as string,
    { sanityId: r.get('sanityId'), slug: r.get('slug'), links: r.get('links'), stamp: r.get('stamp') ?? undefined },
  ]))

  const count: Record<LinkVerdict, number> = { unchanged: 0, clean: 0, already: 0 }
  const rows: { id: string; links: unknown[]; prune: boolean; stamps: Record<string, string> }[] = []
  const changes: string[] = []
  const skipped: string[] = []
  let noNode = 0
  for (const d of docs) {
    const g = graph.get(d._id)
    if (!g) { noNode++; continue }
    if (kind.skip?.has(d._id)) { skipped.push(`${g.slug} (${kind.skip.get(d._id)})`); continue }
    const v = classifyLinks(g, d)
    count[v]++
    if (v === 'unchanged') continue
    const links = v === 'already' ? [] : sanityLinkSources(d)
    if (v === 'clean') {
      const have = new Set(g.links)
      const added = links.filter(l => !have.has(l.url)).length
      const dropped = g.links.filter(u => !links.some(l => l.url === u)).length
      changes.push(`${g.slug} (${v}): +${added} -${dropped}`)
    }
    rows.push({ id: d._id, links, prune: v === 'clean', stamps: stampsFor(d) })
  }
  console.log(`\n${kind.label}: ${docs.length} in Sanity, ${graph.size} in the graph`)
  console.log(`  clean ${count.clean} · already ${count.already} · unchanged ${count.unchanged}`)
  console.log(`  no node for ${noNode} Sanity document(s)`)
  for (const k of skipped) console.log(`  skipped: ${k}`)
  console.log(`  To write: ${changes.length} node(s) with link changes, ${rows.length - changes.length} stamp only`)
  for (const c of changes.slice(0, 40)) console.log(`    ${c}`)
  if (changes.length > 40) console.log(`    … and ${changes.length - 40} more`)
  mkdirSync(OUT, { recursive: true })
  writeFileSync(resolve(OUT, `links-sync-${kind.key}-plan.json`), JSON.stringify({
    generatedAt: new Date().toISOString(), counts: count, noNode, changes,
    rows: rows.map(r => ({ id: r.id, prune: r.prune, links: (r.links as { url: string }[]).map(l => l.url) })),
  }, null, 2) + '\n')

  if (!write) return true
  if (!rows.length) { console.log('  nothing to write'); return true }

  const rs = driver.session({ defaultAccessMode: neo4j.session.READ })
  let snap: Record<string, unknown>[]
  try { snap = (await rs.run(backupQuery(kind), { ids: rows.map(r => r.id) })).records.map(r => r.toObject()) } finally { await rs.close() }
  const file = resolve(OUT, `links-before-${kind.key}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  writeFileSync(file, JSON.stringify(snap) + '\n')
  console.log(`  Backup of ${snap.length} nodes: ${file}`)

  const ws = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try {
    for (let i = 0; i < rows.length; i += BATCH) {
      const batch = rows.slice(i, i + BATCH)
      const n = asInt((await ws.executeWrite(tx => tx.run(applyQuery(kind), { rows: batch }))).records[0].get('n'))
      if (n !== batch.length) {
        console.error(`  Batch at ${i}: ${n} of ${batch.length} nodes matched — stopping.`)
        process.exitCode = 1
        return false
      }
    }
    const newest = docs.map(d => d._updatedAt).reduce((a, b) => (b > a ? b : a), '')
    await ws.run(`MERGE (s:SyncState {source: 'sanity', type: $type}) SET s.importedUpTo = $newest, s.at = datetime()`,
      { type: `${kind.key}-links`, newest })
    console.log(`  Applied: ${rows.length} node(s). SyncState ${kind.key}-links.importedUpTo = ${newest}`)
    return true
  } finally { await ws.close() }
}

async function main() {
  const driver = await connectNeo4j()
  try {
    for (const kind of kinds) if (!(await syncKind(kind, driver))) break
    if (!write) console.log('\n(dry run — pass --write to apply)')
  } finally { await driver.close() }
}
main().catch(e => { console.error(e); process.exit(1) })
