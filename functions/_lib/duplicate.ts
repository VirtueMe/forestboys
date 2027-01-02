/**
 * What a duplicate of an entity takes (#375): the scalar properties and the description sections of the original, under a
 * name and slug of its own. Relations, images and source links are not copied: a copy is wanted for the shape of an
 * entity, not for its connections. The write is `duplicateStub` (entity-stub.ts).
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { routeOf, slugClaim } from './slug-alias.ts'
import { slugify } from '../../src/utils/slug.ts'

/** The URL kind → the labels a node of that kind may have. The label of the copy is read from the original and checked against this. */
export const KIND_LABELS: Record<string, readonly string[]> = {
  person:       ['Person'],
  unit:         ['Unit'],
  organization: ['Organization'],
  station:      ['Station'],
  transport:    ['Transport'],
  event:        ['Operation', 'Incident'],
  location:     ['Location'],
  equipment:    ['EquipmentType'],
  outline:      ['Outline'],
}

/** The property that holds the display name: an event has a code name, every other kind a canonical name. */
export const nameProp = (label: string): 'codeName' | 'canonicalName' =>
  label === 'Operation' || label === 'Incident' ? 'codeName' : 'canonicalName'

/** Suffix of the copy's name, so the two are told apart in the lists until the editor renames the copy. */
export const COPY_SUFFIX = ' (kopi)'

/**
 * What belongs to the original's history in the archive and not to its content, so the copy does not take it:
 * the identity (`slug`, `id`, `sanityId`), the state (the copy is a draft), the Sanity bookkeeping (`sanityUpdatedAt`, `*_sha`,
 * `*_graphSha`, `*_sanityUpdatedAt`), the provenance of a claim (`*_sourceRef`, `*_state`: how sure the archive is of the
 * original's value, which says nothing about the copy's) and the outline stamps (`originOutline`, `originSha`).
 */
export function isCopiedProp(key: string): boolean {
  if (['slug', 'id', 'state', 'sanityId', 'sanityUpdatedAt', 'sanityImportedAt', 'sanityRev', 'originOutline', 'originSha'].includes(key)) return false
  return !/_(sha|graphSha|sanityUpdatedAt|sourceRef|state)$/.test(key)
}

export function copiedProps(props: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(props).filter(([k, v]) => isCopiedProp(k) && v !== null && v !== undefined))
}

/** The name of the copy: the original's name with the suffix (once, even when a copy is copied). */
export function copyName(name: string): string {
  const base = name.trim()
  return base.endsWith(COPY_SUFFIX) ? base : base + COPY_SUFFIX
}

/** The slug a copy is given first, from its own name and never the original's: `ax-13-kopi` for «AX 13 (kopi)». */
export function suggestSlug(name: string): string {
  return slugify(name).replace(/^-+|-+$/g, '') || 'kopi'
}

/** Is `slug` free for a new `label`: no live node and no old address of another page on the same route. */
export async function slugIsFree(env: Neo4jEnv, label: string, slug: string): Promise<boolean> {
  const route = routeOf(label)
  if (route) return (await slugClaim(env, route, slug)) === null
  const [row] = await runCypher<{ c: number }>(env, `MATCH (n:\`${label}\` {slug: $slug}) RETURN count(n) AS c`, { slug }, 'Read')
  return Number(row?.c ?? 0) === 0
}

/** The first free slug starting from `base`: `base`, `base-2`, `base-3`, … */
export async function freeSlug(env: Neo4jEnv, label: string, base: string): Promise<string | null> {
  for (let i = 1; i <= 50; i++) {
    const candidate = i === 1 ? base : `${base}-${i}`
    if (await slugIsFree(env, label, candidate)) return candidate
  }
  return null
}
