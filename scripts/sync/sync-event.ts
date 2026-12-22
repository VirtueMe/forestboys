/**
 * Apply the Sanity → graph sync for events (docs/SANITY-SYNC.md, "Events").
 * A plain bridge: it carries Jan's edits over and makes no judgements —
 * classification and structure are separate analysis jobs that propose
 * bundles.
 *
 * Sanity is master (#548): a field where the graph differs is overwritten with
 * the import's rule (scripts/lib/event-rule.ts), an editor's change too; what was
 * there is in the backup below. A field the graph already holds only gets its stamp.
 * New events are created as Operations. Events deleted in Sanity are
 * listed; `--accept-delete=<slug>,…` deletes them, unless something was
 * added to them in the graph.
 *
 * Every applied event is stamped (`<field>_sha` for every field). Before writing,
 * the affected events (node, edges, description) are saved to
 * data/sanity-delta/event-before-<time>.json.
 *
 * Usage: node scripts/sync/sync-event.ts [--production] [--write] [--accept-delete=<slug>,…]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j, { type ManagedTransaction } from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { connectNeo4j, type Doc } from '../lib/person-sync.ts'
import { EVENT_FIELDS, classifyEvent, fetchGraphEvents, fetchSanityEvents, stampsFor, type EventVerdict, type GraphEvent } from '../lib/event-sync.ts'
import {
  PARTICIPANT_EDGE, SINGLE, descriptionProps, eventImages, eventLinks, loadLookups, planEvent, ref, refs, slugOf, str,
  writeEvent, type Lookups,
} from '../lib/event-rule.ts'
import { DROP_STRAY_CREW } from '../../functions/_lib/event-crew-cypher.ts'
import { isSanityImage } from '../lib/sanity-image.ts'
import { isTakableSlug } from '../lib/person-rule.ts'
import { renameAliases, dropShadowedAliases } from '../../functions/_lib/slug-alias-cypher.ts'
import { tombstonedIds } from '../lib/tombstones.ts'
loadEnv()

const write = process.argv.includes('--write')
const acceptDelete = new Set(
  (process.argv.find(a => a.startsWith('--accept-delete='))?.slice('--accept-delete='.length) ?? '')
    .split(',').map(x => x.trim()).filter(Boolean))
const OUT = resolve(process.cwd(), 'data', 'sanity-delta', 'event-sync-plan.json')

type Stmt = { text: string; params: Record<string, unknown> }
const E = 'MATCH (e {sanityId: $id}) WHERE e:Operation OR e:Incident'

/** Statements that make the graph hold Sanity's value for one field. */
function applyField(field: string, g: GraphEvent, d: Doc, l: Lookups): Stmt[] {
  const id = g.sanityId
  const single = SINGLE.find(s => s.field === field)
  if (single) {
    const target = l[single.label as keyof Lookups].get(ref(d[field]))
    return [{
      text: `${E}
             OPTIONAL MATCH (e)-[r:\`${single.type}\`]->() DELETE r
             WITH DISTINCT e
             OPTIONAL MATCH (t:\`${single.label}\` {slug: $target})
             FOREACH (_ IN CASE WHEN t IS NULL THEN [] ELSE [1] END | MERGE (e)-[:\`${single.type}\`]->(t))`,
      params: { id, target: target ?? null },
    }]
  }
  switch (field) {
    case 'title': {
      const prop = g.label === 'Operation' ? 'codeName' : 'title'
      return [{ text: `${E} SET e.${prop} = $v`, params: { id, v: str(d.title) } }]
    }
    case 'slug':
      // The old address keeps working, as after any rename (#96).
      return [
        { text: `${E} SET e.slug = $v`, params: { id, v: slugOf(d).trim() } },
        { text: renameAliases(g.label, '/events/'), params: { renames: [{ id, from: g.slug }], at: new Date().toISOString() } },
        { text: dropShadowedAliases(g.label, '/events/'), params: {} },
      ]
    case 'date':
      return [{ text: `${E} SET e.date = $v`, params: { id, v: str(d.date) || null } }]
    case 'people': {
      const edge = g.label === 'Operation' ? 'PARTICIPATED_IN' : 'INVOLVED_IN'
      const slugs = refs(d.people).map(x => l.Person.get(x)).filter((x): x is string => !!x)
      return [{
        text: `${E}
               OPTIONAL MATCH (p:Person)-[r:PARTICIPATED_IN|INVOLVED_IN]->(e)
                 WHERE p.sanityId IS NOT NULL AND NOT p.slug IN $slugs
               DELETE r
               WITH DISTINCT e
               UNWIND range(0, size($slugs) - 1) AS i
               MATCH (p:Person {slug: $slugs[i]})
               MERGE (p)-[r:\`${edge}\`]->(e) ON CREATE SET r = $edge
               SET r.order = i + 1`,
        params: { id, slugs, edge: PARTICIPANT_EDGE },
      }]
    }
    case 'transport': {
      const slugs = refs(d.transport).map(x => l.Transport.get(x)).filter((x): x is string => !!x)
      return [{
        text: `${E}
               OPTIONAL MATCH (e)-[r:USED]->(t:Transport) WHERE t.sanityId IS NOT NULL AND NOT t.slug IN $slugs DELETE r
               WITH DISTINCT e
               UNWIND range(0, size($slugs) - 1) AS i
               MATCH (t:Transport {slug: $slugs[i]}) MERGE (e)-[r:USED]->(t) SET r.order = i + 1`,
        params: { id, slugs },
      }]
    }
    case 'gallery': {
      const images = eventImages(d)
      return [{
        text: `${E}
               OPTIONAL MATCH (e)-[r:HAS_IMAGE]->(s:Source)
                 WHERE ${isSanityImage('s')} AND NOT s.id IN $ids
               DELETE r
               WITH DISTINCT e
               UNWIND $images AS img
               MERGE (s:Source {id: img.id}) ON CREATE SET s.type = 'photograph', s.url = img.url, s.sanityAssetRef = img.assetRef, s.state = 'published'
               MERGE (e)-[h:HAS_IMAGE]->(s) SET h.order = img.order, h.caption = img.caption`,
        params: { id, ids: images.map(i => i.id), images },
      }]
    }
    case 'links': {
      const links = eventLinks(d)
      return [{
        text: `${E}
               OPTIONAL MATCH (e)-[r:REFERENCED_IN]->(s:Source)
                 WHERE NOT s.id IN $ids
               DELETE r
               WITH DISTINCT e
               UNWIND $links AS src
               MERGE (s:Source {id: src.id}) ON CREATE SET s += src, s.state = 'published'
               MERGE (e)-[:REFERENCED_IN]->(s)`,
        params: { id, ids: links.map(s => s.id), links },
      }]
    }
    case 'description': {
      const props = descriptionProps(d)
      return [{
        // Sanity's text is the whole description: every section goes, both shapes.
        text: `${E}
               OPTIONAL MATCH (e)-[:HAS_CONTENT]->(a:Description)
               OPTIONAL MATCH (b:Description {id: 'desc:event:' + $id})-[:ABOUT]->(e)
               DETACH DELETE a, b
               WITH DISTINCT e
               FOREACH (_ IN CASE WHEN $props IS NULL THEN [] ELSE [1] END |
                 CREATE (e)-[r:HAS_CONTENT]->(d:Description) SET d = $props, r.order = $props.order)`,
        params: { id, props },
      }]
    }
  }
  throw new Error(`no apply rule for ${field}`)
}

interface Plan { id: string; slug: string; summary: string[]; stmts: Stmt[] }

async function main() {
  const [sanityDocs, graph] = await Promise.all([fetchSanityEvents(), fetchGraphEvents()])
  const sanity = new Map(sanityDocs.map(d => [d._id, d]))
  const driver = await connectNeo4j()
  const read = driver.session({ defaultAccessMode: neo4j.session.READ })
  const errors: string[] = []
  try {
    const l = await loadLookups(read)
    // Where the graph differs from Sanity, or the stamp is behind.
    const changed: Plan[] = []
    const held: string[] = []
    const verdictCount: Record<string, Record<EventVerdict, number>> = {}
    for (const g of graph.values()) {
      const s = sanity.get(g.sanityId)
      if (!s) continue
      const fields = classifyEvent(g, s, l)
      if (!fields.length) continue
      const plan: Plan = { id: g.sanityId, slug: g.slug, summary: [], stmts: [] }
      const notTaken = new Set<string>()
      for (const { field, verdict } of fields) {
        // An empty title would blank the page, and an empty or malformed slug its address: never taken.
        if (verdict === 'clean' && ((field === 'title' && !str(s.title).trim()) || (field === 'slug' && !isTakableSlug(slugOf(s).trim())))) {
          held.push(`${g.slug}: ${field} (empty or malformed in Sanity)`)
          notTaken.add(`${field}_sha`)
          continue
        }
        ;(verdictCount[field] ??= { already: 0, clean: 0 })[verdict]++
        if (verdict === 'clean') { plan.stmts.push(...applyField(field, g, s, l)); plan.summary.push(field) }
      }
      const stamps = Object.fromEntries(Object.entries(stampsFor(s, l)).filter(([k]) => !notTaken.has(k)))
      plan.stmts.push({ text: `${E} SET e += $stamps, e.sanityUpdatedAt = $at`, params: { id: g.sanityId, stamps, at: s._updatedAt } })
      changed.push(plan)
    }

    // New in Sanity.
    const dead = await tombstonedIds(driver)   // deleted into the trash (#519): not made again
    const created = sanityDocs.filter(d => !graph.has(d._id) && !dead.has(d._id)).map(d => ({ doc: d, plan: planEvent(d, l) }))
    const taken = new Set((await read.run(`MATCH (e) WHERE e:Operation OR e:Incident RETURN e.slug AS slug`)).records.map(r => r.get('slug') as string))
    for (const c of created) if (taken.has(slugOf(c.doc))) errors.push(`slug taken: ${slugOf(c.doc)}`)

    // Deleted in Sanity: what the graph added to them blocks a delete.
    const deleted = [...graph.values()].filter(g => !sanity.has(g.sanityId))
    const additions = new Map<string, string[]>()
    for (const g of deleted) {
      const r = await read.run(`
        ${E}
        MATCH (e)-[r]-(o)
        WHERE NOT (
          (type(r) IN ['PARTICIPATED_IN', 'INVOLVED_IN'] AND coalesce(r.sourceRef, '') STARTS WITH 'sanity') OR
          (type(r) IN ['ABOUT', 'HAS_CONTENT'] AND coalesce(o.id, '') = 'desc:event:' + $id) OR
          (type(r) IN ['ORCHESTRATED_BY','IN_DISTRICT','FROM','TO','FROM_STATION','TO_STATION','USED','HAS_IMAGE'] AND startNode(r) = e) OR
          (type(r) = 'REFERENCED_IN' AND coalesce(r.sourceRef, '') <> 'admin-edit'))
        RETURN type(r) + ' ' + coalesce(o.slug, o.id) AS what`, { id: g.sanityId })
      additions.set(g.sanityId, r.records.map(x => x.get('what') as string))
    }
    for (const slug of acceptDelete) {
      const g = deleted.find(x => x.slug === slug)
      if (!g) errors.push(`--accept-delete: ${slug} is not deleted in Sanity`)
      else if (additions.get(g.sanityId)?.length) errors.push(`--accept-delete: ${slug} has graph additions: ${additions.get(g.sanityId)!.join('; ')}`)
    }

    // ── Report ──
    console.log(`\nTo write: ${changed.filter(c => c.summary.length).length} event(s) with values, ${changed.filter(c => !c.summary.length).length} stamp only`)
    for (const [f, v] of Object.entries(verdictCount).sort()) console.log(`  ${f.padEnd(13)} ${Object.entries(v).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ')}`)
    if (held.length) console.log(`Not taken from Sanity: ${held.length}\n  ${held.join('\n  ')}`)
    console.log(`New in Sanity: ${created.length}`)
    for (const c of created) console.log(`  + ${slugOf(c.doc)} — ${str(c.doc.title).slice(0, 70)}${c.plan.unresolved.length ? ` (${c.plan.unresolved.length} unresolved refs)` : ''}`)
    console.log(`Deleted in Sanity: ${deleted.length}`)
    for (const g of deleted) {
      const add = additions.get(g.sanityId) ?? []
      console.log(`  ${acceptDelete.has(g.slug) ? '✓' : ' '} ${g.slug} — ${g.name ?? ''}${add.length ? `  BLOCKED: ${add.join('; ')}` : ''}`)
    }
    if (errors.length) console.log(`\nErrors (${errors.length}):\n  ${errors.join('\n  ')}`)

    mkdirSync(resolve(OUT, '..'), { recursive: true })
    writeFileSync(OUT, JSON.stringify({
      generatedAt: new Date().toISOString(), errors, held,
      changed: changed.map(c => ({ slug: c.slug, summary: c.summary })),
      created: created.map(c => ({ slug: slugOf(c.doc), title: c.doc.title, unresolved: c.plan.unresolved })),
      deleted: deleted.map(g => ({ slug: g.slug, name: g.name, additions: additions.get(g.sanityId) ?? [], accepted: acceptDelete.has(g.slug) })),
    }, null, 2) + '\n')
    console.log(`Plan: ${OUT}`)

    if (!write) { console.log('\n(dry run — pass --write to apply)'); return }
    if (errors.length) {
      console.error('\nRefusing to write: there are errors.')
      process.exitCode = 1
      return
    }

    // ── Backup ──
    const touched = [...changed.map(c => c.id), ...deleted.filter(g => acceptDelete.has(g.slug)).map(g => g.sanityId)]
    const snap = await read.run(`
      UNWIND $ids AS id MATCH (e {sanityId: id}) WHERE e:Operation OR e:Incident
      RETURN labels(e) AS labels, properties(e) AS props,
             [(e)-[r]-(o) | {type: type(r), out: startNode(r) = e, other: coalesce(o.slug, o.id), props: properties(r)}] AS edges,
             [(e)-[:HAS_CONTENT]->(d:Description) |
               {props: properties(d), edges: [(d)-[c]-(o) | {type: type(c), out: startNode(c) = d, other: coalesce(o.slug, o.id), props: properties(c)}]}]
               + [(d:Description)-[:ABOUT]->(e) WHERE d.id = 'desc:event:' + id | {props: properties(d), edges: []}] AS descriptions,
             [(a:CrewAssignment)-[:ON_EVENT]->(e) | {props: properties(a), person: head([(p)-[:SERVED_AS]->(a) | p.slug]),
               transport: head([(a)-[:ABOARD]->(t) | t.slug])}] AS crew`, { ids: touched })
    const file = resolve(OUT, '..', `event-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(file, JSON.stringify({ created: created.map(c => c.doc._id), events: snap.records.map(r => r.toObject()) }) + '\n')
    console.log(`\nBackup of ${snap.records.length} events: ${file}`)

    const ws = driver.session({ defaultAccessMode: neo4j.session.WRITE })
    try {
      for (const p of changed) {
        await ws.executeWrite(async (tx: ManagedTransaction) => { for (const s of p.stmts) await tx.run(s.text, s.params) })
      }
      for (const c of created) {
        await ws.executeWrite(tx => writeEvent(tx, c.plan, stampsFor(c.doc, l)))
      }
      for (const g of deleted.filter(x => acceptDelete.has(x.slug))) {
        await ws.executeWrite(tx => tx.run(`
          ${E}
          OPTIONAL MATCH (e)-[:HAS_CONTENT]->(a:Description {id: 'desc:event:' + $id})
          OPTIONAL MATCH (b:Description {id: 'desc:event:' + $id})-[:ABOUT]->(e)
          DETACH DELETE a, b, e`, { id: g.sanityId }))
      }
      // People and transport taken off an event take their crew assignments with them.
      await ws.run(DROP_STRAY_CREW)
      const newest = sanityDocs.map(d => d._updatedAt).reduce((a, b) => (b > a ? b : a))
      await ws.run(`MERGE (s:SyncState {source: 'sanity', type: 'event'}) SET s.importedUpTo = $newest, s.at = datetime()`, { newest })
      console.log(`Applied: ${changed.length} changed, ${created.length} new, ${acceptDelete.size} deleted. SyncState event.importedUpTo = ${newest}`)
    } finally {
      await ws.close()
    }
  } finally {
    await read.close()
    await driver.close()
  }
}

// Fields with an apply rule must match the compared fields.
for (const f of EVENT_FIELDS) if (!['title', 'slug', 'date', 'people', 'transport', 'gallery', 'links', 'description', ...SINGLE.map(s => s.field)].includes(f.name)) {
  throw new Error(`EVENT_FIELDS has ${f.name} without an apply rule`)
}
main().catch(e => { console.error(e); process.exit(1) })
