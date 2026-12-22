/**
 * Duplicate an entity (#375): a new node of the same kind, a `draft`, with the scalar properties and the description
 * sections of the original. Relations, images and source links are not copied: a copy is wanted for the shape of an
 * entity, not for its connections.
 *
 * Pure parts (what is copied, the name and slug of the copy) are apart from the route so they can be tested without a
 * database; `duplicateEntity` is the one write.
 */

import { runCypher, type Neo4jEnv } from './neo4j.ts'
import { createEntity, type Actor, type Channel } from './entity-facade.ts'
import { routeOf, slugClaim, SLUG_RE } from './slug-alias.ts'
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

/**
 * The id of a copied Description. An entity's own descriptions are `desc:<kind>:<slug>:<order>` and follow the slug when it is
 * renamed (`slug-rename.ts`), so the original's slug is swapped for the copy's; an id of another shape gets the standard one.
 */
export function copiedDescriptionId(oldId: string | null, from: string, to: string, kind: string, order: number): string {
  if (oldId && oldId.includes(`:${from}:`)) return oldId.replace(`:${from}:`, `:${to}:`)
  return `desc:${kind}:${to}:${order}`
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

export type DuplicateResult =
  | { ok: true; slug: string; sections: number }
  | { ok: false; status: number; error: string }

export async function duplicateEntity(
  env: Neo4jEnv, kind: string, slug: string, by: { actor: Actor; via: Channel }, wanted?: string,
): Promise<DuplicateResult> {
  const allowed = Object.hasOwn(KIND_LABELS, kind) ? KIND_LABELS[kind] : undefined
  if (!allowed) return { ok: false, status: 400, error: `Unknown kind: ${kind}` }

  const [orig] = await runCypher<{ labels: string[]; props: Record<string, unknown> }>(env, `
    MATCH (n) WHERE n.slug = $slug AND any(l IN labels(n) WHERE l IN $allowed)
    RETURN labels(n) AS labels, properties(n) AS props LIMIT 1`, { slug, allowed }, 'Read')
  const label = orig?.labels.find(l => allowed.includes(l))
  if (!orig || !label) return { ok: false, status: 404, error: 'Not found' }

  const prop = nameProp(label)
  const oldName = typeof orig.props[prop] === 'string' ? (orig.props[prop]) : slug
  const name = copyName(oldName)

  let target: string | null
  if (wanted !== undefined) {
    if (!SLUG_RE.test(wanted) || wanted === 'new') return { ok: false, status: 400, error: 'slug må være små bokstaver, tall og bindestrek' }
    if (!(await slugIsFree(env, label, wanted))) return { ok: false, status: 409, error: `Slug finnes allerede: ${wanted}` }
    target = wanted
  } else {
    target = await freeSlug(env, label, suggestSlug(name))
    if (!target) return { ok: false, status: 409, error: 'Fant ingen ledig slug' }
  }

  const sections = await runCypher<{ id: string | null; order: number; content: string; edge: Record<string, unknown> }>(env, `
    MATCH (n {slug: $slug})-[r:HAS_CONTENT]->(d:Description) WHERE $label IN labels(n)
    RETURN d.id AS id, d.order AS order, d.content AS content, properties(r) AS edge ORDER BY d.order`, { slug, label }, 'Read')
  const payload = sections.map((s, i) => {
    const order = Number.isInteger(s.order) ? Number(s.order) : i + 1
    return { id: copiedDescriptionId(s.id, slug, target, kind, order), order, content: s.content, edge: s.edge ?? {} }
  })

  // The copy and its sections in the one transaction that logs it (#198); its first entry in the log names the original.
  const made = await createEntity(env, {
    label, slug: target, actor: by.actor, via: by.via, summary: [`copy-of:${label}:${slug}`],
    props: { ...copiedProps(orig.props), [prop]: name, state: 'draft' },
    extra: payload.length ? [{
      statement: `
        MATCH (n:\`${label}\` {slug: $slug})
        UNWIND $sections AS s
        CREATE (n)-[r:HAS_CONTENT]->(d:Description {id: s.id, order: s.order, content: s.content})
        SET r += s.edge`,
      parameters: { slug: target, sections: payload },
    }] : [],
  })
  if (!made) return { ok: false, status: 409, error: `Slug finnes allerede: ${target}` }
  return { ok: true, slug: target, sections: payload.length }
}

