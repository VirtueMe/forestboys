/**
 * Sanity is master until the cutover, so a sync that writes a change to a person drops that person's working copy: the
 * saved, unpublished edits (#541, src/utils/workingCopy.ts). A run asks before it writes which copies it will touch, and
 * drops them after the writes went through; a dry run only lists them.
 *
 * Only production's copies can be reached: they are in the `milorg-working` bucket, over R2's S3 API with the R2_*
 * credentials of scripts/README.md. A local run has its copies inside `dev:worker`, and leaves them.
 *
 * A bucket that cannot be read or written does not stop the sync: the step fails, and publishing such a copy is still
 * refused where the graph has changed under it.
 */

import type { Driver } from 'neo4j-driver'
import neo4j from 'neo4j-driver'
import { PRODUCTION } from './env.ts'
import { S3Bucket, s3ConfigFromEnv } from './s3-bucket.ts'
import { workingKey } from '../../src/utils/workingCopy.ts'

export interface CopyStore {
  listKeys: (prefix: string) => Promise<string[]>
  delete:   (key: string) => Promise<void>
}

/** The links of a person that a copy can hold (functions/_lib/person-working-relations.ts). */
const COPY_EDGES = 'MEMBER_OF|ATTENDED|PARTICIPATED_IN|INVOLVED_IN|STATIONED_AT|HELD_RANK|RANK'

export interface Touched {
  /** People the run writes to, by their Sanity id. */
  people?: string[]
  /** Nodes the run removes: the people linked to them lose the link. */
  removed?: { label: string; ids: string[] }[]
}

export interface TouchedCopies {
  slugs: string[]
  /** Delete them. Call it after the writes; does nothing on a dry run. */
  drop(): Promise<void>
}

const NONE: TouchedCopies = { slugs: [], drop: () => Promise.resolve() }

/** The store of production's copies; null on a local run. */
function productionStore(): CopyStore | null {
  if (!PRODUCTION) return null
  const s3 = new S3Bucket({ ...s3ConfigFromEnv({ R2_IMAGES_BUCKET: 'unused', ...process.env }), bucket: process.env.R2_WORKING_BUCKET || 'milorg-working' })
  return { listKeys: prefix => s3.listKeys(prefix), delete: key => s3.delete(key) }
}

function failed(what: string, e: unknown): void {
  console.error(`Working copies could not be ${what}: ${(e as Error).message}`)
  process.exitCode = 1
}

export async function touchedCopies(
  driver: Driver, touched: Touched, write: boolean, store: () => CopyStore | null = productionStore,
): Promise<TouchedCopies> {
  const people = touched.people ?? []
  const removed = (touched.removed ?? []).filter(r => r.ids.length)
  if (!people.length && !removed.length) return NONE
  try {
    const bucket = store()
    if (!bucket) return NONE
    // Nearly always there are none, and then the graph is not asked anything.
    const held = new Set(await bucket.listKeys(workingKey('person', '').replace(/\.json$/, '')))
    if (!held.size) return NONE

    const session = driver.session({ defaultAccessMode: neo4j.session.READ })
    const found = new Map<string, string>()   // id → slug
    const take = async (query: string, ids: string[]) => {
      for (const r of (await session.run(query, { ids })).records) found.set(r.get('id') as string, r.get('slug') as string)
    }
    try {
      if (people.length) await take(`MATCH (p:Person) WHERE p.sanityId IN $ids RETURN p.id AS id, p.slug AS slug`, people)
      for (const r of removed) {
        await take(`MATCH (p:Person) WHERE p.sanityId IN $ids AND '${r.label}' = 'Person' RETURN p.id AS id, p.slug AS slug`, r.ids)
        await take(`MATCH (p:Person)-[:${COPY_EDGES}]->(n:${r.label}) WHERE n.sanityId IN $ids RETURN p.id AS id, p.slug AS slug`, r.ids)
      }
    } finally {
      await session.close()
    }

    // A copy that was emptied stays in R2 (it counts as none): it goes too, and is listed with the rest.
    const hit = [...found].filter(([id]) => held.has(workingKey('person', id)))
    if (!hit.length) return NONE
    const slugs = hit.map(([, slug]) => slug).sort()
    console.log(`Unpublished edits ${write ? 'that this run drops' : 'that a write would drop'}: ${slugs.length}: ${slugs.join(', ')}`)
    return {
      slugs,
      drop: async () => {
        if (!write) return
        try {
          for (const [id] of hit) await bucket.delete(workingKey('person', id))
          console.log(`Dropped ${hit.length} working cop${hit.length === 1 ? 'y' : 'ies'}`)
        } catch (e) { failed('dropped', e) }
      },
    }
  } catch (e) {
    failed('checked', e)
    return NONE
  }
}
