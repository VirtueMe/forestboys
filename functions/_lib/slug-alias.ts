/**
 * Slug aliases (#96): when a page is renamed, its old slug stays as
 *
 *   (:SlugAlias {route, slug, kind, createdAt})-[:ALIAS_OF]->(n)
 *
 * A node of its own and not a property, so entities and the Sanity sync diff stay clean. `route` is the address space
 * (`/events/` for Operation and Incident alike), so an alias and a live slug can never meet on the same address.
 * An alias points straight at the entity, never at another alias: renaming twice gives two aliases, no chain.
 * A slug is taken when a live node or an alias has it in that address space (`slugClaim`).
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { KIND_ROUTES } from '../../src/utils/slugResolver.ts'

export const SLUG_RE = /^[a-z0-9-]+$/

/** The address space a kind of page lives in, or undefined for a kind with no route (it cannot be renamed). */
export const routeOf = (label: string): string | undefined => KIND_ROUTES[label]

/** Every label that shares `route` (Operation and Incident share `/events/`). */
export const labelsOnRoute = (route: string): string[] => Object.keys(KIND_ROUTES).filter(l => KIND_ROUTES[l] === route)

/** The aliases as slug rows for the link checker: `target` is the slug the alias now leads to. */
export const ALIAS_ROWS = `MATCH (a:SlugAlias)-[:ALIAS_OF]->(n) RETURN labels(n)[0] AS label, a.slug AS slug, n.slug AS target`

/** The same, for the sitemap: an alias whose target is a draft is left out, so the redirect does not point at a page that is not found (#374). */
export const PUBLIC_ALIAS_ROWS = `MATCH (a:SlugAlias)-[:ALIAS_OF]->(n) WHERE coalesce(n.state, 'published') = 'published' RETURN labels(n)[0] AS label, a.slug AS slug, n.slug AS target`

/** Where an old slug leads now, or null when `slug` is no alias on that route. */
export async function findAlias(env: Neo4jEnv, route: string, slug: string): Promise<{ label: string; slug: string } | null> {
  const [row] = await runCypher<{ label: string; slug: string }>(env, `
    MATCH (:SlugAlias {route: $route, slug: $slug})-[:ALIAS_OF]->(n)
    RETURN labels(n)[0] AS label, n.slug AS slug`, { route, slug }, 'Read')
  return row ?? null
}

/**
 * Who holds `slug` on `route`: a live node (`live`), an alias of some other entity (`alias`), or nobody (null).
 * An alias of `ownerSlug` itself does not count: an entity may take its old slug back.
 */
export async function slugClaim(env: Neo4jEnv, route: string, slug: string, ownerSlug?: string): Promise<'live' | 'alias' | null> {
  const labels = labelsOnRoute(route).map(l => `n:\`${l}\``).join(' OR ')
  const [live] = await runCypher<{ c: number }>(env, `MATCH (n) WHERE n.slug = $slug AND (${labels}) RETURN count(n) AS c`, { slug }, 'Read')
  if (Number(live?.c ?? 0) > 0) return 'live'
  const [alias] = await runCypher<{ c: number }>(env, `
    MATCH (a:SlugAlias {route: $route, slug: $slug})-[:ALIAS_OF]->(t)
    WHERE t.slug <> $owner
    RETURN count(a) AS c`, { route, slug, owner: ownerSlug ?? '' }, 'Read')
  if (Number(alias?.c ?? 0) > 0) return 'alias'
  // A deleted entity keeps its slug while it is in the trash, so a restore always fits (#519). It is claimed like an alias:
  // an address that is not free, though no live page has it.
  return (await inTrash(env, route, slug)) ? 'alias' : null
}

/** Is `slug` held by an entity in the trash on `route`? A tombstone that was purged for good holds nothing. */
export async function inTrash(env: Neo4jEnv, route: string, slug: string): Promise<boolean> {
  const [row] = await runCypher<{ c: number }>(env, `
    MATCH (t:Tombstone {route: $route, slug: $slug}) WHERE coalesce(t.purged, false) = false RETURN count(t) AS c`,
  { route, slug }, 'Read')
  return Number(row?.c ?? 0) > 0
}

/** True when `slug` is an old slug of some page on the address space `label` lives in (false for a kind with no route). */
export async function aliasTaken(env: Neo4jEnv, label: string, slug: string): Promise<boolean> {
  const route = routeOf(label)
  return route ? (await slugClaim(env, route, slug)) === 'alias' : false
}

/** What the answer to a create with a taken slug says, in the editors' words. */
export const aliasTakenMessage = (slug: string) => `Slug er et gammelt navn på en annen side, eller ligger i papirkurven: ${slug}`

// The statements the Sanity sync runs live in slug-alias-cypher.ts: pure strings, so a script can import them without the Worker code.
export { PERSON_RENAME_ALIASES, DROP_DANGLING_ALIASES, dropShadowedAliases } from './slug-alias-cypher.ts'
