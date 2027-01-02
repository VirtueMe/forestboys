/**
 * Named queries — the definitions and the helpers every query file uses.
 * Design: docs/NAMED-QUERIES.md. The server owns the browser's Cypher, so a
 * draft can be hidden from a visitor (#371, #377).
 *
 * A query file calls `defineQueries('<area>', { <what>: { … } })`; the
 * registry (`registry.ts`) collects the areas and the endpoint looks a name up.
 */

export type Scalar = 'string' | 'string?' | 'int' | 'int?' | 'bool' | 'bool?'

/** What a request may send for one parameter. */
export type ParamType =
  | Scalar
  | { list: 'string' | 'int'; max: number }
  | { enum: readonly string[] }

export type ParamSchema = Record<string, ParamType>

export type Access = 'public' | 'editor'

export interface WorkingNames {
  /** The kind of page the columns name; people when left out. */
  kind?: 'unit' | 'location' | 'station' | 'event' | 'transport' | 'equipment' | 'organization' | 'outline'
  slug: string
  name: string
  /** What the query puts before a page's slug and after its name, where one list holds two kinds (`station:<slug>`). */
  prefix?: string
  suffix?: string
  /** The column holding a list in each row: the names are in its items (an entity's events). */
  within?: string
  /** `false` where the row is not the page named, as an event naming its district: it gets the name and no `changed`. */
  mark?: false
  /** In a list of several kinds: the column and value of the rows that are this kind. */
  only?: { column: string; values: string[] }
  /** A column with the birth year, shown after the name as the query itself shows it. */
  year?: string
  /** A column with the date an incident's name is shown with, as the query itself shows it. */
  date?: string
  /** The query sorts by name, so the rows are sorted again once the copies' names are in. */
  sort?: boolean
  /** A search: a page whose working copy's name matches the parameter is a hit too, within the same limit. */
  search?: { param: string; limit: number }
}

/** The people of a relation list and of a page, as their queries spell the columns. */
export const TARGET_NAMES: WorkingNames = { slug: 'targetSlug', name: 'targetName' }
export const PERSON_NAMES: WorkingNames = { slug: 'slug', name: 'name' }
export const CREW_NAMES: WorkingNames = { slug: 'personSlug', name: 'personName' }
/** Units, in a list of targets and in a list of their own. */
export const UNIT_TARGET_NAMES: WorkingNames = { ...TARGET_NAMES, kind: 'unit' }
export const UNIT_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'unit' }
/** The two kinds of place, under `<kind>:<slug>` as a list of both names them. */
export const PLACE_TARGET_NAMES: WorkingNames[] = [
  { ...TARGET_NAMES, kind: 'location', prefix: 'location:' },
  { ...TARGET_NAMES, kind: 'station', prefix: 'station:' },
]
/** Events, whose name a row holds under `name`, `title` or `targetName` (#584, #610). */
export const EVENT_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'event' }
export const EVENT_TITLES: WorkingNames = { kind: 'event', slug: 'slug', name: 'title' }
export const EVENT_TARGET_NAMES: WorkingNames = { ...TARGET_NAMES, kind: 'event' }

/** Transport and equipment, in a list of their own and in a list of targets (#626). */
export const TRANSPORT_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'transport' }
export const TRANSPORT_TARGET_NAMES: WorkingNames = { ...TARGET_NAMES, kind: 'transport' }
export const EQUIPMENT_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'equipment' }
export const EQUIPMENT_TARGET_NAMES: WorkingNames = { ...TARGET_NAMES, kind: 'equipment' }

/** Organizations, the same two ways (#627). */
export const ORGANIZATION_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'organization' }
export const ORGANIZATION_TARGET_NAMES: WorkingNames = { ...TARGET_NAMES, kind: 'organization' }

/** Outlines, in a list of their own (#628). */
export const OUTLINE_NAMES: WorkingNames = { ...PERSON_NAMES, kind: 'outline' }

/** The district an event row names (#592). */
export const DISTRICT_NAMES: WorkingNames = { kind: 'unit', slug: 'districtSlug', name: 'district', mark: false }

export interface QueryDef {
  access: Access
  /** Every parameter the request may send. Anything else is refused. */
  params: ParamSchema
  cypher: string
  /**
   * A public query must use `$drafts` (through `visible()`). One that returns
   * nothing an editor could hide says so here, with the reason; the registry
   * test accepts that instead.
   */
  draftRule?: { none: string }
  /**
   * The columns that name a person or a unit. For an editor, a row whose page has a working copy gets the copy's name, and
   * `changed` when a published page has edits waiting (#543). A visitor's request never reads the copies.
   */
  workingNames?: WorkingNames | WorkingNames[]
  /** Lower than the endpoint's 50 000 rows / 20 s, for a query that should never need them. */
  maxRows?: number
  timeoutMs?: number
}

export interface NamedQuery extends QueryDef {
  /** `<area>.<what>`, e.g. `source.byId`. */
  name: string
}

/** Names the server sets itself; a request that sends one is refused. */
export const RESERVED_PARAMS: readonly string[] = ['drafts']

export const MAX_STRING = 500
const INT_LIMIT = 2 ** 31

const AREA_RE = /^[a-z][a-z0-9]*$/
const WHAT_RE = /^[a-z][A-Za-z0-9]*$/
const ALIAS_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

export function defineQueries<K extends string>(
  area: string,
  defs: Record<K, QueryDef>,
): Record<string, NamedQuery> {
  if (!AREA_RE.test(area)) throw new Error(`Query area «${area}» must be lower case letters and digits`)
  const out: Record<string, NamedQuery> = {}
  for (const what of Object.keys(defs) as K[]) {
    if (!WHAT_RE.test(what)) throw new Error(`Query «${area}.${what}»: the part after the dot must be lower camel case`)
    const name = `${area}.${what}`
    out[name] = { name, ...defs[what] }
  }
  return out
}

/**
 * The draft rule for one node alias, written once: an editor sees everything,
 * a visitor sees what is published. `coalesce` makes a node without `state`
 * (before #372's backfill) count as published.
 */
export function visible(alias: string): string {
  if (!ALIAS_RE.test(alias)) throw new Error(`visible(): «${alias}» is not a Cypher variable`)
  return `($drafts OR coalesce(${alias}.state, 'published') = 'published')`
}

/** The `$names` a Cypher text uses (without `$drafts` and the reserved ones). */
export function usedParams(cypher: string): string[] {
  const found = new Set<string>()
  for (const m of cypher.matchAll(/\$([A-Za-z_][A-Za-z0-9_]*)/g)) found.add(m[1])
  for (const r of RESERVED_PARAMS) found.delete(r)
  return [...found].sort()
}

export class ParamError extends Error {}

type Validated = string | number | boolean | null | string[] | number[]

function scalar(name: string, type: 'string' | 'int' | 'bool', v: unknown): string | number | boolean {
  if (type === 'string') {
    if (typeof v !== 'string' || v === '') throw new ParamError(`Parameter «${name}» must be a non-empty string`)
    if (v.length > MAX_STRING) throw new ParamError(`Parameter «${name}» is longer than ${MAX_STRING} characters`)
    return v
  }
  if (type === 'int') {
    if (typeof v !== 'number' || !Number.isInteger(v) || Math.abs(v) > INT_LIMIT) {
      throw new ParamError(`Parameter «${name}» must be an integer`)
    }
    return v
  }
  if (typeof v !== 'boolean') throw new ParamError(`Parameter «${name}» must be true or false`)
  return v
}

function one(name: string, type: ParamType, v: unknown): Validated {
  if (typeof type === 'string') {
    if (type.endsWith('?')) {
      if (v === undefined || v === null) return null
      return scalar(name, type.slice(0, -1) as 'string' | 'int' | 'bool', v)
    }
    return scalar(name, type as 'string' | 'int' | 'bool', v)
  }
  if ('enum' in type) {
    if (typeof v !== 'string' || !type.enum.includes(v)) {
      throw new ParamError(`Parameter «${name}» must be one of: ${type.enum.join(', ')}`)
    }
    return v
  }
  if (!Array.isArray(v)) throw new ParamError(`Parameter «${name}» must be a list`)
  if (v.length > type.max) throw new ParamError(`Parameter «${name}» has more than ${type.max} items`)
  return v.map((item) => scalar(name, type.list, item)) as string[] | number[]
}

/**
 * Check a request's parameters against a query's schema. The returned object
 * is the only thing that reaches Neo4j: a missing optional parameter is
 * `null`, an unknown or reserved one is refused, never ignored.
 */
export function validateParams(schema: ParamSchema, input: unknown): Record<string, Validated> {
  const given = input === undefined || input === null ? {} : input
  if (typeof given !== 'object' || Array.isArray(given)) throw new ParamError('Parameters must be an object')
  const obj = given as Record<string, unknown>

  for (const key of Object.keys(obj)) {
    if (RESERVED_PARAMS.includes(key)) throw new ParamError(`Parameter «${key}» is set by the server`)
    if (!Object.hasOwn(schema, key)) throw new ParamError(`Unknown parameter «${key}»`)
  }

  const out: Record<string, Validated> = {}
  for (const [name, type] of Object.entries(schema)) {
    out[name] = one(name, type, obj[name])
  }
  return out
}

const LABEL_RE = /^[A-Z][A-Za-z0-9]*$/
const KEY_RE = /^[a-z][A-Za-z0-9]*$/

/**
 * «The sections of this <label>»: the same Cypher for every entity that has
 * `HAS_CONTENT` descriptions. The label and the key are written in a query
 * file, never sent by a request. The entity itself is checked with
 * `visible()`: the sections of a draft are as hidden as the draft.
 */
export function sectionsOf(label: string, key: string, access: Access = 'public'): QueryDef {
  if (!LABEL_RE.test(label)) throw new Error(`sectionsOf(): «${label}» is not a label`)
  if (!KEY_RE.test(key)) throw new Error(`sectionsOf(): «${key}» is not a property name`)
  return {
    access,
    params: { [key]: 'string' },
    cypher: `
      MATCH (e:${label} {${key}: $${key}})-[:HAS_CONTENT]->(d:Description)
      WHERE ${visible('e')}
      RETURN coalesce(d.order, 1) AS \`order\`, d.content AS content
      ORDER BY \`order\``,
  }
}

/**
 * «The sections of this <label>» with their citations and the Source they are taken from: the editor model of the
 * Unit, Organization, Transport and Equipment pages. The label and the key are written in a query file, never sent
 * by a request; the entity, a cited Source and the sourced-from Source are each checked with `visible()`.
 */
export function citedSectionsOf(label: string, key: string): QueryDef {
  if (!LABEL_RE.test(label)) throw new Error(`citedSectionsOf(): «${label}» is not a label`)
  if (!KEY_RE.test(key)) throw new Error(`citedSectionsOf(): «${key}» is not a property name`)
  return {
    access: 'public',
    params: { [key]: 'string' },
    cypher: `
      MATCH (e:${label} {${key}: $${key}})-[:HAS_CONTENT]->(d:Description)
      WHERE ${visible('e')}
      OPTIONAL MATCH (d)-[:SOURCED_FROM]->(from:Source)
      WHERE ${visible('from')}
      WITH d, from
      OPTIONAL MATCH (d)-[cites:CITES]->(src:Source)
      WHERE ${visible('src')}
      WITH d, from,
           collect(CASE WHEN src IS NULL THEN NULL ELSE {
             inline:       coalesce(cites.inline, false),
             sourceId:     src.id,
             sourceTitle:  src.title,
             sourceUrl:    src.url,
             sourceAuthor: src.authorFreeText
           } END) AS rawCites
      RETURN coalesce(d.order, 1) AS \`order\`,
             d.content AS content,
             [x IN rawCites WHERE x IS NOT NULL] AS citations,
             CASE WHEN from IS NULL THEN NULL ELSE {
               id:             from.id,
               title:          from.title,
               url:            from.url,
               authorFreeText: from.authorFreeText,
               license:        from.license,
               attribution:    from.attribution
             } END AS sourcedFrom
      ORDER BY \`order\``,
  }
}
