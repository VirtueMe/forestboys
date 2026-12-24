/**
 * What Sanity has deleted goes from the graph (#571): Sanity is master until the cutover, so links, notes and anything
 * else entered in the app is no reason to keep a node. Every sync that makes nodes from Sanity documents calls this with
 * the nodes whose document is gone. A node made in the app has no `sanityId` and is never among them.
 *
 * The nodes are first saved to data/sanity-delta/<name>-removed-<time>.json, which the daily job keeps as an artifact.
 * No tombstone is written: a document that comes back in Sanity is made again.
 *
 * A large clean-up in Sanity goes through. A run that would remove more than half of a kind is taken for a bad answer
 * from Sanity: it stops, and `--allow-mass-delete` lets it through when it is meant.
 */

import { writeFileSync, mkdirSync } from 'node:fs'
import { resolve } from 'node:path'
import neo4j, { type Driver } from 'neo4j-driver'
import { ABOUT_EDGES, OWNED_EDGES } from '../../functions/_lib/entity-owned.ts'
import { DROP_STRAY_CREW } from '../../functions/_lib/event-crew-cypher.ts'
import { DROP_DANGLING_ALIASES } from '../../functions/_lib/slug-alias-cypher.ts'

/** Below this a kind is too small for its share to say anything. */
const MASS_DELETE_FLOOR = 10

const edgesOf = (n: string) => `[(${n})-[r]-(o) | {type: type(r), out: startNode(r) = ${n}, labels: labels(o),
  other: coalesce(o.slug, o.id), otherSanityId: o.sanityId, props: properties(r)}]`

/** A node with its links, and the texts and names that go with it. `label` may be `A|B`. */
export const removedBackupQuery = (label: string) => `
  MATCH (n:${label}) WHERE n.sanityId IN $ids
  CALL { WITH n
    OPTIONAL MATCH (n)-[:${OWNED_EDGES}]->(o) WHERE o:Description OR o:Name
    RETURN collect(DISTINCT o) AS owned }
  CALL { WITH n
    OPTIONAL MATCH (a:Description)-[:${ABOUT_EDGES}]->(n)
    RETURN collect(DISTINCT a) AS about }
  RETURN labels(n) AS labels, properties(n) AS props, ${edgesOf('n')} AS edges,
         [x IN owned + [a IN about WHERE NOT a IN owned] | {labels: labels(x), props: properties(x), edges: ${edgesOf('x')}}] AS owned,
         [(c:CrewAssignment)--(n) | {props: properties(c), edges: ${edgesOf('c')}}] AS crew`

const removeOwnedQuery = (label: string) => `
  MATCH (n:${label} {sanityId: $id})
  OPTIONAL MATCH (n)-[:${OWNED_EDGES}]->(o) WHERE o:Description OR o:Name
  WITH n, collect(DISTINCT o) AS owned
  OPTIONAL MATCH (a:Description)-[:${ABOUT_EDGES}]->(n)
    WHERE NOT EXISTS { (a)-[:${ABOUT_EDGES}]->(m) WHERE m <> n }
  WITH owned, collect(DISTINCT a) AS about
  UNWIND owned + about AS x
  WITH DISTINCT x
  DETACH DELETE x`

export async function removeDeleted(driver: Driver, opts: {
  /** For the backup file and the log. */
  name: string
  label: string
  ids: string[]
  /** How many documents Sanity answered with: none is a failed read, and nothing is removed on it. */
  inSanity: number
  outDir?: string
}): Promise<void> {
  const { name, label, ids, inSanity, outDir = resolve(process.cwd(), 'data', 'sanity-delta') } = opts
  if (!ids.length) return
  if (!inSanity) throw new Error(`Sanity answered with no ${name} documents — nothing removed`)

  const session = driver.session({ defaultAccessMode: neo4j.session.WRITE })
  try {
    const total = Number((await session.run(`MATCH (n:${label}) WHERE n.sanityId IS NOT NULL RETURN count(n) AS n`)).records[0].get('n'))
    if (ids.length > MASS_DELETE_FLOOR && ids.length > total / 2 && !process.argv.includes('--allow-mass-delete')) {
      throw new Error(`${name}: ${ids.length} of ${total} would be removed — nothing written. Pass --allow-mass-delete if this is meant.`)
    }
    const snap = (await session.run(removedBackupQuery(label), { ids })).records.map(r => r.toObject())
    mkdirSync(outDir, { recursive: true })
    const file = resolve(outDir, `${name}-removed-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
    writeFileSync(file, JSON.stringify(snap) + '\n')
    console.log(`Backup of ${snap.length} removed node(s): ${file}`)

    for (const id of ids) {
      await session.executeWrite(async tx => {
        await tx.run(removeOwnedQuery(label), { id })
        await tx.run(`MATCH (n:${label} {sanityId: $id}) DETACH DELETE n`, { id })
      })
    }
    await session.run(DROP_STRAY_CREW)
    await session.run(DROP_DANGLING_ALIASES)
    console.log(`Removed ${snap.length} ${name} node(s) that Sanity has deleted`)
  } finally {
    await session.close()
  }
}
