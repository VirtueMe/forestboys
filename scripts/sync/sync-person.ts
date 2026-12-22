/**
 * Apply the Sanity → graph sync for people (docs/SANITY-SYNC.md).
 *
 * Sanity is master (#548): a field where the graph differs from what the rule
 * makes of Sanity is overwritten, an editor's change too; a field the graph
 * already holds only gets its stamp.
 *
 * Slug changes follow Sanity: the graph app isn't live, while the live site
 * already uses Sanity's slugs (and Jan reuses freed slugs — the Reidulf
 * Larsen split). All renames run first, in one transaction, via temporary
 * slugs so chains can't trip the unique constraint; description ids follow.
 *
 * New people — created with the original rule (scripts/lib/person-rule.ts):
 * node + claims, RANK (the known rank), type, links, gallery, description.
 * The rank history (HELD_RANK) is Jan's and never synced (docs/PERSON-RANKS.md).
 *
 * Every applied field is stamped (`<field>_sha`, `<field>_graphSha`).
 * On a clean run, `(:SyncState {source: 'sanity', type: 'person'})` is set
 * to the newest `_updatedAt` seen.
 *
 * Refuses to write unless every new person resolves (slug free, rank exists).
 * One transaction per person. Before writing, the affected people's
 * properties and RANK / HELD_RANK / REFERENCED_IN / HAS_IMAGE / HAS_CONTENT edges
 * are saved to data/sanity-delta/person-before-<time>.json, so the run can
 * be undone.
 *
 * People deleted in Sanity are listed with what deleting them would do
 * (scripts/lib/person-deletions.ts): their event edges move to the person
 * Jan merged them into, where the Sanity event shows one; the rest goes.
 * Only the people named in --accept-delete are deleted.
 *
 * Usage: node scripts/sync/sync-person.ts [--production] [--write] [--accept-delete=<slug>,…]
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j, { type ManagedTransaction } from 'neo4j-driver'
import { loadEnv } from '../lib/env.ts'
import { preformattedFromSanity } from '../lib/preformatted-blocks.ts'
import {
  FIELDS, classify, fetchGraphPeople, fetchSanityPeople, connectNeo4j,
  slugCollisions, stampFor, str, type Doc, type GraphPerson,
} from '../lib/person-sync.ts'
import { imageSources, isTakableSlug, importableLinks, linkSource, parsePerson, personClaims, rankEdge, sanMigRef } from '../lib/person-rule.ts'
import { deletionStmts, deletionSummary, planDeletions } from '../lib/person-deletions.ts'
import { PERSON_RENAME_ALIASES, DROP_DANGLING_ALIASES, dropShadowedAliases } from '../../functions/_lib/slug-alias-cypher.ts'
import { isSanityImage } from '../lib/sanity-image.ts'
import { tombstonedIds } from '../lib/tombstones.ts'
loadEnv()

const write = process.argv.includes('--write')
const acceptDelete = new Set(
  (process.argv.find(a => a.startsWith('--accept-delete='))?.slice('--accept-delete='.length) ?? '')
    .split(',').map(x => x.trim()).filter(Boolean))
const OUT   = resolve(process.cwd(), 'data', 'sanity-delta', 'person-apply-plan.json')

type Stmt = { text: string; params: Record<string, unknown> }
interface Plan { sanityId: string; slug: string; summary: string[]; stmts: Stmt[] }
interface Rename { id: string; from: string; to: string }

const fieldByName = new Map(FIELDS.map(f => [f.name, f]))

function hasText(blocks: unknown): boolean {
  return Array.isArray(blocks) && blocks.some(b =>
    ((b as { children?: { text?: string }[] }).children ?? []).some(c => (c.text ?? '').trim()))
}

// ── Statement builders (all MATCH the person by sanityId) ──

const P = 'MATCH (p:Person {sanityId: $id})'

function scalarStmt(id: string, field: 'home' | 'secretName' | 'birthYear', value: unknown): Stmt {
  if (value === undefined || value === null || value === '') {
    return { text: `${P} REMOVE p.${field}, p.${field}_state, p.${field}_sourceRef`, params: { id } }
  }
  return {
    text: `${P} SET p.${field} = $value, p.${field}_state = 'candidate', p.${field}_sourceRef = $ref`,
    params: { id, value, ref: sanMigRef('person', id, field) },
  }
}

/** Name: canonicalName (when it differs), and the parts the rule derives from it. Where the name states a rank or a
 *  status, the graph takes it; where it states none, only the migration's own claim goes — a rank, type or status set in
 *  the editor is nothing Sanity holds. */
function nameStmts(id: string, name: string, setCanonical: boolean, g: GraphPerson, summary: string[]): Stmt[] {
  const parsed = parsePerson(name)
  const out: Stmt[] = []
  if (setCanonical) out.push({ text: `${P} SET p.canonicalName = $v REMOVE p.canonicalName_sourceRef, p.canonicalName_state`, params: { id, v: parsed.canonicalName } })

  const migrationRank = !!g.knownRank?.sourceRef?.startsWith('sanity-migration:')
  const want = rankEdge(id, parsed)
  const rankIsSanitys = !!parsed.rank || migrationRank
  if (rankIsSanitys && g.knownRank?.rankSlug !== want.rankSlug) {
    out.push({
      text: `${P}
             MATCH (rk:Rank {slug: $rank})
             OPTIONAL MATCH (p)-[k:RANK]->() DELETE k
             WITH DISTINCT p, rk
             CREATE (p)-[:RANK {state: 'candidate', sourceRef: $ref}]->(rk)`,
      params: { id, rank: want.rankSlug, ref: want.sourceRef },
    })
    summary.push(`rank ${g.knownRank?.rankSlug ?? 'none'} → ${want.rankSlug}`)
  }

  if (parsed.status && g.status !== parsed.status.value) {
    out.push({ text: `${P} SET p.status = $v, p.status_state = 'candidate', p.status_sourceRef = $ref`,
               params: { id, v: parsed.status.value, ref: sanMigRef('person', id, `name-marker:${parsed.status.marker}`) } })
    summary.push(`status → ${parsed.status.value}`)
  } else if (!parsed.status && g.statusSourceRef?.startsWith('sanity-migration:')) {
    out.push({ text: `${P} REMOVE p.status, p.status_sourceRef SET p.status_state = 'unknown'`, params: { id } })
    summary.push('status removed')
  }

  // Type follows the rank: a parsed rank makes a soldier, the Menig default a civilian.
  const wantType = parsed.rank ? 'soldier' : 'civilian'
  if (g.type !== wantType && (parsed.rank || (migrationRank && g.typeSourceRef !== 'admin-edit'))) {
    out.push({ text: `${P} SET p.type = $v REMOVE p.type_sourceRef`, params: { id, v: wantType } })
    summary.push(`type → ${wantType}`)
  }

  if (parsed.rank && g.serviceClass !== 'military') {
    out.push({ text: `${P} SET p.serviceClass = 'military', p.serviceClass_state = 'candidate', p.serviceClass_sourceRef = $ref`,
               params: { id, ref: sanMigRef('person', id, 'rank-parsed-from-name') } })
    summary.push('serviceClass → military')
  } else if (!parsed.rank && g.serviceClassSourceRef?.endsWith(':rank-parsed-from-name')) {
    out.push({ text: `${P} REMOVE p.serviceClass, p.serviceClass_state, p.serviceClass_sourceRef`, params: { id } })
    summary.push('serviceClass removed')
  }
  return out
}

/** Replace the person's REFERENCED_IN edges with Sanity's links. */
function linksStmt(id: string, d: Doc): Stmt {
  const sources = importableLinks(d.links).map(l => linkSource(l.url, l.title))
  return {
    text: `${P}
           OPTIONAL MATCH (p)-[r:REFERENCED_IN]->(s:Source) WHERE NOT s.id IN $ids DELETE r
           WITH DISTINCT p
           UNWIND $sources AS src
           MERGE (s:Source {id: src.id})
             ON CREATE SET s += src, s.state = 'published'
           MERGE (p)-[:REFERENCED_IN]->(s)`,
    params: { id, ids: sources.map(s => s.id), sources },
  }
}

/** Replace the person's Sanity-CDN HAS_IMAGE edges with Sanity's gallery, in Sanity's order. */
function galleryStmt(id: string, d: Doc): Stmt {
  const images = imageSources(d.gallery).map(i => ({ ...i, caption: i.caption ?? null }))
  return {
    text: `${P}
           OPTIONAL MATCH (p)-[r:HAS_IMAGE]->(s:Source)
             WHERE ${isSanityImage('s')} AND NOT s.id IN $ids
           DELETE r
           WITH DISTINCT p
           UNWIND $images AS img
           MERGE (s:Source {id: img.id})
             ON CREATE SET s.type = 'photograph', s.url = img.url, s.sanityAssetRef = img.assetRef, s.state = 'published'
           MERGE (p)-[h:HAS_IMAGE]->(s)
           SET h.order = img.order, h.caption = img.caption`,
    params: { id, ids: images.map(i => i.id), images },
  }
}

function descriptionStmt(id: string, slug: string, d: Doc): Stmt {
  return {
    text: `${P}
           OPTIONAL MATCH (p)-[:HAS_CONTENT]->(old:Description) DETACH DELETE old
           WITH DISTINCT p
           FOREACH (_ IN CASE WHEN $content IS NULL THEN [] ELSE [1] END |
             CREATE (p)-[:HAS_CONTENT]->(:Description {id: $descId, order: 1, content: $content}))
           SET p.description_sourceRef = $ref, p.description_state = 'candidate',
               p.description_sanityUpdatedAt = $updatedAt`,
    params: { id, descId: `desc:person:${slug}:1`, content: hasText(d.description) ? JSON.stringify(preformattedFromSanity(d.description)) : null,
              ref: sanMigRef('person', id, 'description'), updatedAt: d._updatedAt },
  }
}

function stampStmt(id: string, stamps: Record<string, string>): Stmt {
  return { text: `${P} SET p += $stamps`, params: { id, stamps } }
}

// ── Plans ──

function planChanged(g: GraphPerson, s: Doc, renames: Rename[], held: string[]): Plan | null {
  const verdicts = classify(g, s)
  const plan: Plan = { sanityId: g.sanityId, slug: g.slug, summary: [], stmts: [] }
  const stamps: Record<string, string> = {}
  const sanitySlug = str((s.slug as { current?: string } | undefined)?.current).trim()
  const finalSlug = verdicts.some(v => v.field === 'slug' && v.verdict === 'clean') && isTakableSlug(sanitySlug) ? sanitySlug : g.slug
  const name = str(s.name).trim()

  // The rank, status and type the name states are checked whether or not the name itself differs.
  if (name) {
    const setCanonical = verdicts.some(v => v.field === 'name' && v.verdict === 'clean')
    plan.stmts.push(...nameStmts(g.sanityId, str(s.name), setCanonical, g, plan.summary))
    if (setCanonical) plan.summary.push('name')
  }

  for (const { field, verdict } of verdicts) {
    const f = fieldByName.get(field)!
    // An empty name in Sanity would blank the page, and an empty or malformed slug its address: never taken.
    if ((field === 'name' && !name) || (field === 'slug' && verdict === 'clean' && !isTakableSlug(sanitySlug))) {
      held.push(`${g.slug}: ${field} «${field === 'name' ? '' : sanitySlug}»`)
      continue
    }
    Object.assign(stamps, stampFor(f, s))
    if (verdict !== 'clean' || field === 'name') continue
    if (field === 'slug') {
      renames.push({ id: g.sanityId, from: g.slug, to: sanitySlug })
      plan.summary.push(`slug ${g.slug} → ${sanitySlug}`)
      continue
    }
    if (field === 'home' || field === 'secretName' || field === 'birthYear') plan.stmts.push(scalarStmt(g.sanityId, field, s[field]))
    if (field === 'links')       plan.stmts.push(linksStmt(g.sanityId, s))
    if (field === 'gallery')     plan.stmts.push(galleryStmt(g.sanityId, s))
    if (field === 'description') plan.stmts.push(descriptionStmt(g.sanityId, finalSlug, s))
    plan.summary.push(field)
  }
  if (Object.keys(stamps).length) plan.stmts.push(stampStmt(g.sanityId, stamps))
  return plan.stmts.length ? plan : null
}

/** Two phases so a chain (A → B while B → C) never holds a slug twice. */
function renameStmts(renames: Rename[]): Stmt[] {
  const phase = (to: (r: Rename) => string): Stmt => ({
    text: `UNWIND $renames AS r
           MATCH (p:Person {sanityId: r.id})
           SET p.slug = r.to
           WITH p
           MATCH (p)-[:HAS_CONTENT]->(d:Description)
           SET d.id = 'desc:person:' + p.slug + ':' + toString(coalesce(d.order, 1))`,
    params: { renames: renames.map(r => ({ id: r.id, to: to(r) })) },
  })
  return [
    phase(r => `__renaming__${r.id}`), phase(r => r.to),
    // The old slug stays as an alias (#96); one that another person has taken over in this run is theirs.
    { text: PERSON_RENAME_ALIASES, params: { renames: renames.map(r => ({ id: r.id, from: r.from })), at: new Date().toISOString() } },
    { text: dropShadowedAliases('Person', '/person/'), params: {} },
  ]
}

function planNew(s: Doc): Plan {
  const id = s._id
  const slug = str((s.slug as { current?: string } | undefined)?.current)
  const parsed = parsePerson(str(s.name))
  const rank = rankEdge(id, parsed)
  const stamps = Object.assign({}, ...FIELDS.map(f => stampFor(f, s))) as Record<string, string>
  const stmts: Stmt[] = [
    {
      text: `CREATE (p:Person {sanityId: $id}) SET p += $props, p.state = 'published', p.id = randomUUID()
             WITH p MATCH (rk:Rank {slug: $rank})
             CREATE (p)-[:RANK {state: 'candidate', sourceRef: $rankRef}]->(rk)`,
      params: {
        id, rank: rank.rankSlug, rankRef: rank.sourceRef,
        props: {
          slug, canonicalName: parsed.canonicalName, sanityUpdatedAt: s._updatedAt,
          // A parsed rank makes a soldier; the Menig default does not (the rule of the one-shot that set Person.type).
          type: parsed.rank ? 'soldier' : 'civilian',
          ...personClaims(id, s, parsed),
          ...stamps,
        },
      },
    },
    linksStmt(id, s),
    galleryStmt(id, s),
  ]
  if (hasText(s.description)) stmts.push(descriptionStmt(id, slug, s))
  return { sanityId: id, slug, summary: ['new'], stmts }
}

// ── Main ──

async function main() {
  const [sanityDocs, graph] = await Promise.all([fetchSanityPeople(), fetchGraphPeople()])
  const sanity = new Map(sanityDocs.map(d => [d._id, d]))

  const driver = await connectNeo4j()
  const errors: string[] = []
  try {
    const renames: Rename[] = []
    const held: string[] = []
    const changed = [...graph.values()]
      .map(g => sanity.get(g.sanityId) ? planChanged(g, sanity.get(g.sanityId)!, renames, held) : null)
      .filter((p): p is Plan => !!p)
    const dead = await tombstonedIds(driver)   // deleted into the trash (#519): not made again
    const created = sanityDocs.filter(d => !graph.has(d._id) && !dead.has(d._id)).map(planNew)
    const deletions = await planDeletions(driver, new Map([...graph.values()].map(g => [g.sanityId, g.slug])), sanity)
    const deleted = deletions.filter(d => acceptDelete.has(d.slug))
    for (const slug of acceptDelete) {
      const d = deletions.find(x => x.slug === slug)
      if (!d) errors.push(`--accept-delete: ${slug} is not deleted in Sanity`)
      else if (d.blockers.length) errors.push(`--accept-delete: ${slug} has graph edits: ${d.blockers.join('; ')}`)
    }
    // New people must resolve.
    const session = driver.session({ defaultAccessMode: neo4j.session.READ })
    // Every Person slug after the renames, plus the new people, must be unique.
    const all = await session.run(`MATCH (p:Person) RETURN p.slug AS slug, coalesce(p.sanityId, elementId(p)) AS id`)
    const owner = new Map<string, string>(all.records.map(rec => [rec.get('id') as string, rec.get('slug') as string]))
    errors.push(...slugCollisions(
      [...owner].map(([id, slug]) => ({ id, slug })),
      renames,
      created.map(c => ({ id: c.sanityId, slug: c.slug })),
      deleted.map(d => d.sanityId),
    ))
    const ranks = [...new Set(created.map(c => c.stmts[0].params.rank as string))]
    const rr = await session.run(`UNWIND $ranks AS r OPTIONAL MATCH (k:Rank {slug: r}) RETURN r, k IS NOT NULL AS ok`, { ranks })
    for (const rec of rr.records) if (!rec.get('ok')) errors.push(`rank missing: ${rec.get('r')}`)
    for (const c of created) if (!c.slug) errors.push(`no slug: ${c.sanityId}`)
    await session.close()

    const fieldCounts: Record<string, number> = {}
    for (const p of changed) for (const s of p.summary) fieldCounts[s.split(' ')[0]] = (fieldCounts[s.split(' ')[0]] ?? 0) + 1
    console.log(`\nChanged people to apply: ${changed.length}`)
    for (const [k, n] of Object.entries(fieldCounts).sort()) console.log(`  ${k.padEnd(12)} ${n}`)
    console.log(`Slug renames: ${renames.length}`)
    if (held.length) console.log(`Not taken from Sanity (empty or malformed): ${held.length}\n  ${held.join('\n  ')}`)
    console.log(`New people: ${created.length} (${created.filter(c => c.stmts.length === 4).length} with description)`)
    console.log(`Deleted in Sanity: ${deletions.length} (${deleted.length} accepted)`)
    for (const d of deletions) console.log(`  ${acceptDelete.has(d.slug) ? '✓' : ' '} ${deletionSummary(d)}`)
    if (errors.length) console.log(`\nErrors (${errors.length}):\n  ${errors.join('\n  ')}`)

    mkdirSync(resolve(OUT, '..'), { recursive: true })
    writeFileSync(OUT, JSON.stringify({
      generatedAt: new Date().toISOString(), errors, held, renames,
      changed: changed.map(p => ({ slug: p.slug, summary: p.summary })),
      deletions: deletions.map(d => ({ ...d, accepted: acceptDelete.has(d.slug) })),
      created: created.map(p => ({ slug: p.slug, name: p.stmts[0].params.props && (p.stmts[0].params.props as { canonicalName: string }).canonicalName, rank: p.stmts[0].params.rank })),
    }, null, 2) + '\n')
    console.log(`Plan: ${OUT}`)

    if (!write) { console.log('\n(dry run — pass --write to apply)'); return }
    if (errors.length) {
      console.error('\nRefusing to write: there are errors.')
      process.exitCode = 1
      return
    }

    const ws = driver.session()
    const snap = await ws.run(`
      UNWIND $ids AS id
      MATCH (p:Person {sanityId: id})
      RETURN id, properties(p) AS props,
             [(p)-[h:RANK|HELD_RANK]->(k) | {type: type(h), rank: k.slug, props: properties(h)}] AS ranks,
             [(p)-[h:REFERENCED_IN]->(s) | {id: s.id, props: properties(h)}] AS links,
             [(p)-[h:HAS_IMAGE]->(s) | {id: s.id, props: properties(h)}] AS images,
             [(p)-[:HAS_CONTENT]->(d) |
               {props: properties(d), edges: [(d)-[c]-(o) | {type: type(c), out: startNode(c) = d, other: coalesce(o.slug, o.id), props: properties(c)}]}] AS descriptions`,
      { ids: changed.map(c => c.sanityId) })
    const snapDeleted = await ws.run(`
      UNWIND $ids AS id
      MATCH (p:Person {sanityId: id})
      RETURN id, properties(p) AS props,
             [(p)-[r]-(o) | {type: type(r), out: startNode(r) = p, other: coalesce(o.slug, o.id), otherSanityId: o.sanityId, props: properties(r)}] AS edges,
             [(p)-[:HAS_CONTENT]->(d) | properties(d)] AS descriptions`,
      { ids: deleted.map(d => d.sanityId) })
    const snapFile = resolve(OUT, '..', `person-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(snapFile, JSON.stringify({
      created: created.map(c => c.sanityId),
      changed: snap.records.map(r => r.toObject()),
      deleted: snapDeleted.records.map(r => r.toObject()),
    }, null, 2) + '\n')
    console.log(`\nSnapshot of ${snap.records.length} changed, ${snapDeleted.records.length} deleted people: ${snapFile}`)

    let done = 0
    try {
      for (const d of deleted) {
        await ws.executeWrite(async (tx: ManagedTransaction) => {
          for (const s of deletionStmts(d)) await tx.run(s.text, s.params)
        })
      }
      if (deleted.length) console.log(`Deleted ${deleted.length} people.`)
      if (renames.length) {
        await ws.executeWrite(async (tx: ManagedTransaction) => {
          for (const s of renameStmts(renames)) await tx.run(s.text, s.params)
        })
        console.log(`Renamed ${renames.length} slugs.`)
      }
      for (const plan of [...changed, ...created]) {
        await ws.executeWrite(async (tx: ManagedTransaction) => {
          for (const s of plan.stmts) await tx.run(s.text, s.params)
        })
        done++
      }
      // A slug a new person took over, or the alias of a person who is gone, is no alias any more (#96).
      await ws.run(dropShadowedAliases('Person', '/person/'))
      await ws.run(DROP_DANGLING_ALIASES)
      const newest = sanityDocs.map(d => d._updatedAt).reduce((a, b) => (b > a ? b : a))
      await ws.run(`
        MERGE (s:SyncState {source: 'sanity', type: 'person'})
        SET s.importedUpTo = $newest, s.at = datetime()`, { newest })
      console.log(`\nApplied ${done} people. SyncState person.importedUpTo = ${newest}`)
    } catch (e) {
      console.error(`\nStopped after ${done} people:`, e)
      process.exitCode = 1
    } finally {
      await ws.close()
    }
  } finally {
    await driver.close()
  }
}
void main().catch(e => { console.error(e); process.exit(1) })
