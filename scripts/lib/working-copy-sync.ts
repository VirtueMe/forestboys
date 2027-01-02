/**
 * Sanity is master until the cutover, so a sync that writes a change to a person, a unit, a place, an event, a transport, an organization or an outline drops its working copy: the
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
import { WORKING_PREFIX, workingKey, type WorkingKind } from '../../src/utils/workingCopy.ts'

export interface CopyStore {
  listKeys: (prefix: string) => Promise<string[]>
  delete:   (key: string) => Promise<void>
}

/**
 * The links a copy can hold, per kind (functions/_lib/entity-working-relations.ts): a person's lead from the person, a
 * unit's and a place's lead to it, an event's go both ways.
 */
const COPIES: { kind: WorkingKind; label: string; linked: (label: string) => string }[] = [
  { kind: 'person', label: 'Person', linked: label => `MATCH (e:Person)-[:MEMBER_OF|ATTENDED|PARTICIPATED_IN|INVOLVED_IN|STATIONED_AT|HELD_RANK|RANK]->(n:${label})` },
  { kind: 'unit',   label: 'Unit',   linked: label => `MATCH (e:Unit)<-[:MEMBER_OF|ATTENDED]-(n:${label})` },
  { kind: 'location', label: 'Location', linked: label => `MATCH (e:Location)<-[:STATIONED_AT]-(n:${label})` },
  { kind: 'station',  label: 'Station',  linked: label => `MATCH (e:Station)<-[:STATIONED_AT]-(n:${label})` },
  { kind: 'event',    label: 'Operation|Incident', linked: label => `MATCH (e:Operation|Incident)-[:PARTICIPATED_IN|INVOLVED_IN|ORCHESTRATED_BY|RELATED_TO|FROM|TO|FROM_STATION|TO_STATION|AT|AT_STATION|USED]-(n:${label})` },
  { kind: 'transport', label: 'Transport', linked: label => `MATCH (e:Transport)<-[:CREW_OF]-(n:${label})` },
  // No sync writes equipment; a removed node could still have been paired with it.
  { kind: 'equipment', label: 'EquipmentType', linked: label => `MATCH (e:EquipmentType)-[:PAIRED_WITH]-(n:${label})` },
  { kind: 'organization', label: 'Organization', linked: label => `MATCH (e:Organization)<-[:PART_OF|ORCHESTRATED_BY]-(n:${label})` },
  { kind: 'outline', label: 'Outline', linked: label => `MATCH (e:Outline)-[:MENTIONS]->(n:${label})` },
]

export interface Touched {
  /** People the run writes to, by their Sanity id. */
  people?: string[]
  /** Units (districts) the run writes to, by their Sanity id. */
  units?: string[]
  /** Places the run writes to, by their Sanity id. */
  locations?: string[]
  stations?: string[]
  /** Events the run writes to, by their Sanity id. */
  events?: string[]
  transports?: string[]
  organizations?: string[]
  outlines?: string[]
  /** Nodes the run removes: what was linked to them loses the link. */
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
  const written: Record<WorkingKind, string[]> = {
    person: touched.people ?? [], unit: touched.units ?? [], location: touched.locations ?? [], station: touched.stations ?? [],
    event: touched.events ?? [], transport: touched.transports ?? [], equipment: [],
    organization: touched.organizations ?? [], outline: touched.outlines ?? [],
  }
  const removed = (touched.removed ?? []).filter(r => r.ids.length)
  if (!Object.values(written).some(ids => ids.length) && !removed.length) return NONE
  try {
    const bucket = store()
    if (!bucket) return NONE
    // Nearly always there are none, and then the graph is not asked anything.
    const held = new Set(await bucket.listKeys(WORKING_PREFIX))
    if (!held.size) return NONE

    const session = driver.session({ defaultAccessMode: neo4j.session.READ })
    const hit: { key: string; slug: string }[] = []
    try {
      for (const { kind, label, linked } of COPIES) {
        const found = new Map<string, string>()   // id → slug
        const take = async (query: string, ids: string[]) => {
          for (const r of (await session.run(query, { ids })).records) found.set(r.get('id') as string, r.get('slug') as string)
        }
        const RETURN = 'RETURN e.id AS id, e.slug AS slug'
        if (written[kind].length) await take(`MATCH (e:${label}) WHERE e.sanityId IN $ids ${RETURN}`, written[kind])
        for (const r of removed) {
          if (r.label.split('|').some(l => label.split('|').includes(l))) await take(`MATCH (e:${label}) WHERE e.sanityId IN $ids ${RETURN}`, r.ids)
          await take(`${linked(r.label)} WHERE n.sanityId IN $ids ${RETURN}`, r.ids)
        }
        // A copy that was emptied stays in R2 (it counts as none): it goes too, and is listed with the rest.
        for (const [id, slug] of found) if (held.has(workingKey(kind, id))) hit.push({ key: workingKey(kind, id), slug })
      }
    } finally {
      await session.close()
    }

    if (!hit.length) return NONE
    const slugs = hit.map(h => h.slug).sort()
    console.log(`Unpublished edits ${write ? 'that this run drops' : 'that a write would drop'}: ${slugs.length}: ${slugs.join(', ')}`)
    return {
      slugs,
      drop: async () => {
        if (!write) return
        try {
          for (const { key } of hit) await bucket.delete(key)
          console.log(`Dropped ${hit.length} working cop${hit.length === 1 ? 'y' : 'ies'}`)
        } catch (e) { failed('dropped', e) }
      },
    }
  } catch (e) {
    failed('checked', e)
    return NONE
  }
}
