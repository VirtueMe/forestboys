/**
 * Sanity → graph sync of who was at a place (#553): `location.people[]` and `station.people[]` →
 * `(:Person)-[:STATIONED_AT]->(:Location | :Station)`. docs/SANITY-SYNC.md («Who was at a place»).
 *
 * Sanity says only that a person was there, so the sync compares (person, place) pairs:
 *   listed, not linked   one stay is made, as the first import made it (candidate, undated, default role)
 *   linked, not listed   every stay of the pair goes, with its note — Sanity is master (#548)
 *   both                 left alone: role, dates, sources, notes and extra periods exist only in the graph
 *
 * A pair is only removed when both ends have a Sanity document now: what was made in the app keeps its links. A person
 * or place deleted in Sanity is removed, with its links, by its own sync (#571).
 */

import { API } from './person-sync.ts'
import { defaultRoleForStation } from '../../src/utils/stationCategory.ts'

export type StayKind = 'location' | 'station'
export const STAY_KINDS: readonly { kind: StayKind; label: 'Location' | 'Station' }[] = [
  { kind: 'location', label: 'Location' },
  { kind: 'station',  label: 'Station' },
]

export interface SanityPlace { _id: string; people: (string | null)[] | null }

export interface GraphStays {
  /** Sanity ids of the people the graph has. */
  people: Set<string>
  /** Sanity id → the place; category and type only suggest a new link's role. */
  places: Map<string, { slug: string; category: unknown; type: unknown }>
  /** One per STATIONED_AT edge whose two ends came from Sanity. */
  stays:  { id: string; personId: string; placeId: string }[]
}

export interface NewStay { id: string; personId: string; placeId: string; role: 'training' | 'stationed'; sourceRef: string }

export interface StayPlan {
  create:     NewStay[]
  remove:     GraphStays['stays']
  /** Listed in Sanity, but the graph lacks the person or the place. */
  unresolved: string[]
  /** Listed in Sanity, but the person or place was deleted in the app (#519): not made again. */
  trashed:    number
}

const pair = (personId: string, placeId: string) => `${personId}|${placeId}`

export function planStays(
  kind: StayKind,
  docs: SanityPlace[],
  sanityPeople: Set<string>,
  graph: GraphStays,
  /** Sanity ids of what was deleted into the app's trash. */
  dead: Set<string> = new Set(),
  newId: () => string = () => crypto.randomUUID(),
): StayPlan {
  const plan: StayPlan = { create: [], remove: [], unresolved: [], trashed: 0 }
  const have = new Set(graph.stays.map(s => pair(s.personId, s.placeId)))
  const listed = new Set<string>()
  const documents = new Set<string>()

  for (const doc of docs) {
    documents.add(doc._id)
    const place = graph.places.get(doc._id)
    for (const personId of doc.people ?? []) {
      if (!personId || listed.has(pair(personId, doc._id))) continue
      listed.add(pair(personId, doc._id))
      if (dead.has(personId) || dead.has(doc._id)) { plan.trashed++; continue }
      if (!place || !graph.people.has(personId)) {
        plan.unresolved.push(`person ${personId} at ${kind} ${place?.slug ?? doc._id}`)
        continue
      }
      if (have.has(pair(personId, doc._id))) continue
      plan.create.push({
        id: newId(), personId, placeId: doc._id,
        role: kind === 'station' ? defaultRoleForStation(place.category, typeof place.type === 'string' ? place.type : null) : 'stationed',
        sourceRef: `sanity-migration:${doc._id}:${personId}`,
      })
    }
  }

  plan.remove = graph.stays.filter(s =>
    documents.has(s.placeId) && sanityPeople.has(s.personId) && !listed.has(pair(s.personId, s.placeId)))
  return plan
}

async function groq<T>(query: string): Promise<T> {
  const url = new URL(API)
  url.searchParams.set('query', query)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Sanity ${res.status}`)
  return (await res.json() as { result: T }).result
}

/** Every document of the kind, with and without people: an emptied list must be seen. */
export const fetchSanityStayPlaces = (kind: StayKind) =>
  groq<SanityPlace[]>(`*[_type == "${kind}" && !(_id in path("drafts.**"))] { _id, "people": people[]._ref }`)

export const fetchSanityPersonIds = async () =>
  new Set(await groq<string[]>(`*[_type == "person" && !(_id in path("drafts.**"))]._id`))

export const peopleQuery = `MATCH (p:Person) WHERE p.sanityId IS NOT NULL RETURN p.sanityId AS id`

export const placesQuery = (label: string) => `
  MATCH (pl:\`${label}\`) WHERE pl.sanityId IS NOT NULL
  RETURN pl.sanityId AS id, pl.slug AS slug, pl.category AS category, pl.type AS type`

export const staysQuery = (label: string) => `
  MATCH (p:Person)-[r:STATIONED_AT]->(pl:\`${label}\`) WHERE p.sanityId IS NOT NULL AND pl.sanityId IS NOT NULL
  RETURN r.id AS id, p.sanityId AS personId, pl.sanityId AS placeId`

export const createQuery = (label: string) => `
  UNWIND $rows AS row
  MATCH (p:Person {sanityId: row.personId})
  MATCH (pl:\`${label}\` {sanityId: row.placeId})
  CREATE (p)-[:STATIONED_AT {
    id: row.id, role: row.role, startDate: null, endDate: null, state: 'candidate', sourceRef: row.sourceRef
  }]->(pl)
  RETURN count(*) AS n`

/** What the removed stays held, for the backup: the edge, and each section of its note with the sources it names. */
export const backupQuery = (label: string) => `
  MATCH (p:Person)-[r:STATIONED_AT]->(pl:\`${label}\`) WHERE r.id IN $ids
  OPTIONAL MATCH (d:Description {stayId: r.id})
  WITH p, r, pl, collect(CASE WHEN d IS NULL THEN null ELSE {
    section:     properties(d),
    cites:       [(d)-[c:CITES]->(s:Source) | {sourceId: s.id, inline: c.inline}],
    sourcedFrom: [(d)-[:SOURCED_FROM]->(s:Source) | s.id]
  } END) AS notes
  RETURN p.sanityId AS personId, p.slug AS person, pl.sanityId AS placeId, pl.slug AS place, properties(r) AS stay, notes`

export const removeQuery = (label: string) => `
  MATCH (:Person)-[r:STATIONED_AT]->(:\`${label}\`) WHERE r.id IN $ids
  OPTIONAL MATCH (d:Description {stayId: r.id})
  WITH r, collect(d) AS notes
  FOREACH (d IN notes | DETACH DELETE d)
  DELETE r
  RETURN count(*) AS n`
