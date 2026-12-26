/**
 * Names — `(:Station)-[:HAS_NAME]->(:Name)`, the other names a place went by
 * (docs/SCHEMA.md, "Name"). `canonicalName` stays the one display name; a
 * Name is a former name, a later one, or a plain alias.
 *
 * Node properties: `id` (stable across saves), `order` (position in the
 * editor list), `value`, `type` (`former` | `later` | `alias`), `from` / `to`
 * (partial dates, see ./period.ts, each end optional), `fromAbout` /
 * `toAbout` (the date is approximate — "omkring"), `sourceRefs` (evidence,
 * ./source-refs.ts).
 *
 * Saved to the Station's working copy and written on publish (#585); a Station is the only owner so far.
 */

import { runCypher, type CypherStatement, type Neo4jEnv } from './neo4j.ts'
import { stableSha } from './stable-sha.ts'
import { DATE_RE, periodError } from './period.ts'
import { parseSourceRefs } from './source-refs.ts'

import { NAME_TYPES, type CleanName, type NameType } from './name-types.ts'
export { NAME_TYPES, type CleanName, type NameType }

export const MAX_NAMES = 50
export const MAX_NAME_LENGTH = 200

type Raw = Record<string, unknown>

function dateOrNull(v: unknown): string | null | undefined {
  if (v === undefined || v === null || v === '') return null
  return typeof v === 'string' && DATE_RE.test(v) ? v : undefined
}

/** Norwegian error for a bad list, or the cleaned names (order kept). */
export function validateNames(v: unknown): { names: CleanName[] } | { error: string } {
  if (!Array.isArray(v)) return { error: 'names må være en liste' }
  if (v.length > MAX_NAMES) return { error: `For mange navn (maks ${MAX_NAMES})` }

  const names: CleanName[] = []
  const seen = new Set<string>()
  for (const raw of v as Raw[]) {
    if (!raw || typeof raw !== 'object') return { error: 'Ugyldig navn' }

    const value = typeof raw.value === 'string' ? raw.value.trim() : ''
    if (!value) return { error: 'Navnet kan ikke være tomt' }
    if (value.length > MAX_NAME_LENGTH) return { error: `Navnet er for langt (maks ${MAX_NAME_LENGTH} tegn): ${value.slice(0, 30)}…` }

    if (!(NAME_TYPES as readonly unknown[]).includes(raw.type)) {
      return { error: `Ugyldig type for «${value}»: bruk ${NAME_TYPES.join(', ')}` }
    }
    const type = raw.type as NameType

    const from = dateOrNull(raw.from)
    const to   = dateOrNull(raw.to)
    if (from === undefined || to === undefined) {
      return { error: `Ugyldig dato for «${value}» — bruk ÅÅÅÅ, ÅÅÅÅ-MM eller ÅÅÅÅ-MM-DD` }
    }
    const period = periodError(from, to)
    if (period) return { error: `«${value}»: ${period}` }
    for (const k of ['fromAbout', 'toAbout'] as const) {
      if (raw[k] !== undefined && raw[k] !== null && typeof raw[k] !== 'boolean') {
        return { error: `Ugyldig ${k} for «${value}»` }
      }
    }

    const refs = parseSourceRefs(raw.sourceRefs)
    if ('error' in refs) return { error: `«${value}»: ${refs.error}` }

    if (raw.id !== undefined && raw.id !== null && (typeof raw.id !== 'string' || !raw.id)) {
      return { error: `Ugyldig id for «${value}»` }
    }

    const key = `${type}\u0000${value.toLowerCase()}`
    if (seen.has(key)) return { error: `«${value}» er oppgitt to ganger` }
    seen.add(key)

    names.push({
      id:         typeof raw.id === 'string' ? raw.id : null,
      value, type, from, to,
      // "About" only means something when there is a date to be about.
      fromAbout:  from !== null && raw.fromAbout === true,
      toAbout:    to   !== null && raw.toAbout   === true,
      sourceRefs: refs.refs,
    })
  }
  return { names }
}

/** The Station's names as the graph holds them, in the editor's order. */
export async function readNames(env: Neo4jEnv, slug: string): Promise<CleanName[]> {
  const rows = await runCypher<CleanName>(env, `
    MATCH (:Station {slug: $slug})-[:HAS_NAME]->(n:Name)
    RETURN n.id AS id, n.value AS value, n.type AS type, n.from AS from, coalesce(n.fromAbout, false) AS fromAbout,
           n.to AS to, coalesce(n.toAbout, false) AS toAbout, coalesce(n.sourceRefs, []) AS sourceRefs
    ORDER BY coalesce(n.order, 0), n.value`, { slug }, 'Read')
  return rows
}

/** The same list gives the same sha, whatever order an object's keys come in. */
export const namesSha = (names: readonly CleanName[]): Promise<string> =>
  stableSha(names.map(n => [n.id, n.value, n.type, n.from, n.fromAbout, n.to, n.toAbout, n.sourceRefs]))

/** Replace every Name on the Station; the list is kept in the order given. */
export function nameStatements(slug: string, names: readonly CleanName[]): CypherStatement[] {
  const parameters = { slug, items: names.map((n, i) => ({ ...n, order: i + 1 })) }
  return [
    { statement: `MATCH (:Station {slug: $slug})-[:HAS_NAME]->(n:Name) DETACH DELETE n`, parameters },
    {
      statement: `
        MATCH (s:Station {slug: $slug})
        UNWIND $items AS n
        CREATE (s)-[:HAS_NAME]->(:Name {
          id: n.id, order: n.order, value: n.value, type: n.type,
          from: n.from, fromAbout: n.fromAbout, to: n.to, toAbout: n.toAbout,
          sourceRefs: n.sourceRefs
        })`,
      parameters,
    },
  ]
}
