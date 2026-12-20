/**
 * The Sanity ids of entities an editor deleted into the trash (#519): a `(:Tombstone {sanityId})` written by the delete.
 * The syncs match on `sanityId`, so without this a deleted person would be created again at the next run. A tombstone stays
 * when the entity is deleted for good; it goes with the syncs at the Sanity cutover.
 */
import neo4j, { type Driver } from 'neo4j-driver'

export const TOMBSTONED_IDS_QUERY = `MATCH (t:Tombstone) WHERE t.sanityId IS NOT NULL RETURN t.sanityId AS id`

export async function tombstonedIds(driver: Driver): Promise<Set<string>> {
  const session = driver.session({ defaultAccessMode: neo4j.session.READ })
  try {
    const res = await session.run(TOMBSTONED_IDS_QUERY)
    return new Set(res.records.map(r => r.get('id') as string))
  } finally {
    await session.close()
  }
}
