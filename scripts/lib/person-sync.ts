/**
 * The verdicts of the person sync (scripts/sync/sync-person.ts).
 * docs/SANITY-SYNC.md, "Sync".
 *
 * Every field is reduced to a comparable string. Sanity is master until the
 * cutover (#548): a field where the graph differs is overwritten, an editor's
 * change too. `<field>_sha` on the Person is the hash of the Sanity value last
 * taken in, `<field>_graphSha` of what the rule made of it.
 */

import { createHash } from 'node:crypto'
import neo4j, { Neo4jError, type Driver } from 'neo4j-driver'
import { stableJson } from './sanity-sha.ts'
import { preformattedFromSanity } from './preformatted-blocks.ts'
import { asBucketLinks } from './image-backfill.ts'
import { galleryValue, importableLinks, parsePerson } from './person-rule.ts'
import { blocksToText, type SanityBlock } from '../../src/utils/portableText.ts'
import { isSanityImage, sanityImageKey } from './sanity-image.ts'

export const API      = 'https://7r6kqtqy.api.sanity.io/v2021-08-31/data/query/production'

export type Doc = Record<string, unknown> & { _id: string; _updatedAt: string }

export interface GraphPerson {
  sanityId:        string
  sanityUpdatedAt: string | null
  slug:            string
  canonicalName:   string | null
  secretName:      string | null
  home:            string | null
  birthYear:       number | null
  status:          string | null
  statusSourceRef: string | null
  serviceClass:    string | null
  serviceClassSourceRef: string | null
  /** civilian | soldier — follows the known rank; `typeSourceRef` says when it was chosen in the editor. */
  type:            string | null
  typeSourceRef:   string | null
  links:           string[]
  linkIds:         string[]
  images:          string[]
  imageIds:        string[]
  /** The known rank — `(Person)-[:RANK]->(Rank)`, docs/PERSON-RANKS.md. The history is not synced. */
  knownRank:       { rankSlug: string; sourceRef: string | null } | null
  content:         string[]
  stamps:          Record<string, string>
  rels:            number
  graphOnlyRels:   number
}

// ── Comparable forms ──

const ws  = (s: string) => s.replace(/\s+/g, ' ').trim()
export const str = (v: unknown): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : '')
export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const sortedJoin = (xs: string[]) => [...new Set(xs)].sort().join('\n')

export const sanityLinks = (d: Doc) => importableLinks(d.links).map(l => l.url)

export interface Field {
  name: string
  /** Comparable form of the Sanity value. */
  fromSanity: (d: Doc) => string
  /** Comparable form of the graph value — what the rule makes of `fromSanity`. */
  fromGraph:  (g: GraphPerson) => string
  /** Comparable form of what the rule would make of a Sanity doc, when it isn't `fromSanity` (name). */
  ruleOf?:    (d: Doc) => string
}

/** A description as compared: '' when it has no text, else its stable JSON with the photo links as the copy leaves them. */
const textValue = (blocks: unknown): string =>
  Array.isArray(blocks) && blocksToText(blocks as SanityBlock[]).trim() ? asBucketLinks(stableJson(blocks)) : ''

export const FIELDS: Field[] = [
  { name: 'name',
    fromSanity: d => ws(str(d.name)),
    fromGraph:  g => g.canonicalName ?? '',
    ruleOf:     d => parsePerson(str(d.name)).canonicalName },
  { name: 'secretName', fromSanity: d => ws(str(d.secretName)), fromGraph: g => ws(g.secretName ?? '') },
  { name: 'home',       fromSanity: d => ws(str(d.home)),       fromGraph: g => ws(g.home ?? '') },
  { name: 'birthYear',  fromSanity: d => str(d.birthYear),      fromGraph: g => String(g.birthYear ?? '') },
  { name: 'slug',
    fromSanity: d => String((d.slug as { current?: string } | undefined)?.current ?? '').trim(),
    fromGraph:  g => g.slug.trim() },
  { name: 'links',
    fromSanity: d => sortedJoin(sanityLinks(d)),
    fromGraph:  g => sortedJoin(g.links) },
  { name: 'gallery',
    fromSanity: d => galleryValue(d.gallery),
    fromGraph:  g => g.images.join('\n') },
  { name: 'description',
    fromSanity: d => stableJson(d.description ?? null),
    // The tables are marked on the way in (#260): the graph is compared with that, the stamp follows Sanity's own text.
    ruleOf:     d => textValue(preformattedFromSanity(d.description ?? null)),
    // Sections concatenate back into one block list; a single imported section is unchanged by this.
    fromGraph:  g => textValue(g.content.flatMap(c => { try { return JSON.parse(c) as unknown[] } catch { return [] } })) },
]

/** What the graph should hold if it took `d` in. */
export const ruleValue = (f: Field, d: Doc) => (f.ruleOf ?? f.fromSanity)(d)

/** Stamp values to write after a field is applied or imported. */
export function stampFor(f: Field, d: Doc): Record<string, string> {
  const out: Record<string, string> = { [`${f.name}_sha`]: sha(f.fromSanity(d)) }
  const graphSha = sha(ruleValue(f, d))
  if (graphSha !== out[`${f.name}_sha`]) out[`${f.name}_graphSha`] = graphSha
  return out
}

// ── Verdicts ──

export type Verdict = 'already' | 'clean'

export interface FieldVerdict { field: string; verdict: Verdict }

/**
 * The fields of one person that need a write or a stamp:
 *   clean    the graph differs from what the rule makes of Sanity → written
 *   already  the graph holds it and the stamp does not say so → the stamp moves
 */
export function classify(g: GraphPerson, s: Doc): FieldVerdict[] {
  const out: FieldVerdict[] = []
  for (const f of FIELDS) {
    if (f.fromGraph(g) !== ruleValue(f, s)) out.push({ field: f.name, verdict: 'clean' })
    else if (g.stamps[`${f.name}_sha`] !== sha(f.fromSanity(s))) out.push({ field: f.name, verdict: 'already' })
  }
  return out
}

// ── Data ──

export async function fetchSanityPeople(): Promise<Doc[]> {
  const out: Doc[] = []
  let lastId = ''
  for (;;) {
    const url = new URL(API)
    url.searchParams.set('query',
      `*[_type == "person" && !(_id in path("drafts.**")) && _id > $lastId] | order(_id asc) [0...1000]`)
    url.searchParams.set('$lastId', JSON.stringify(lastId))
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Sanity ${res.status}`)
    const page = (await res.json() as { result: Doc[] }).result
    out.push(...page)
    if (page.length < 1000) return out
    lastId = page[page.length - 1]._id
  }
}

export function neo4jDriver() {
  return neo4j.driver(
    process.env.NEO4J_URI!,
    neo4j.auth.basic(process.env.NEO4J_USERNAME!, process.env.NEO4J_PASSWORD!),
    { disableLosslessIntegers: true },
  )
}

/** The waits between tries, about a minute in all. */
const CONNECT_WAITS_MS = [2_000, 5_000, 10_000, 20_000, 30_000]

interface ConnectOptions {
  open?:  () => Driver
  waits?: readonly number[]
  sleep?: (ms: number) => Promise<void>
}

/**
 * A driver that has reached the database. Aura sometimes drops a new connection during the TLS handshake ("Client network
 * socket disconnected before secure TLS connection was established", #282), which the driver calls retriable: wait and try
 * again with a fresh driver. Anything else, a wrong password say, is thrown at once.
 */
export async function connectNeo4j({ open = neo4jDriver, waits = CONNECT_WAITS_MS, sleep = ms => new Promise(r => setTimeout(r, ms)) }: ConnectOptions = {}): Promise<Driver> {
  for (let attempt = 0; ; attempt++) {
    const driver = open()
    try {
      await driver.verifyConnectivity()
      return driver
    } catch (e) {
      await driver.close()
      const wait = waits[attempt]
      if (wait === undefined || !(e instanceof Neo4jError && e.retriable)) throw e
      console.error(`Neo4j not reachable (${(e as Error).message.split('.')[0]}); trying again in ${wait / 1000} s`)
      await sleep(wait)
    }
  }
}

export async function fetchGraphPeople(): Promise<Map<string, GraphPerson>> {
  const driver = await connectNeo4j()
  const session = driver.session({ defaultAccessMode: neo4j.session.READ })
  try {
    const r = await session.run(`
      MATCH (p:Person) WHERE p.sanityId IS NOT NULL
      CALL {
        WITH p
        OPTIONAL MATCH (p)-[:REFERENCED_IN]->(s:Source)
        RETURN [u IN collect(s.url) WHERE u IS NOT NULL] AS links, collect(s.id) AS linkIds
      }
      CALL {
        WITH p
        OPTIONAL MATCH (p)-[h:HAS_IMAGE]->(i:Source) WHERE ${isSanityImage('i')}
        WITH h, i ORDER BY h.order
        RETURN [x IN collect(${sanityImageKey('i')} + '|' + coalesce(h.caption, '')) WHERE x IS NOT NULL] AS images, collect(i.id) AS imageIds
      }
      CALL {
        WITH p
        OPTIONAL MATCH (p)-[k:RANK]->(rk:Rank)
        RETURN head(collect(CASE WHEN rk IS NULL THEN NULL ELSE {rankSlug: rk.slug, sourceRef: k.sourceRef} END)) AS knownRank
      }
      CALL {
        WITH p
        OPTIONAL MATCH (p)-[:HAS_CONTENT]->(d:Description)
        WITH d ORDER BY coalesce(d.order, 1)
        RETURN [c IN collect(d.content) WHERE c IS NOT NULL] AS content
      }
      CALL {
        WITH p
        OPTIONAL MATCH (p)-[r]-()
        RETURN count(r) AS rels,
               count(CASE WHEN r.sourceRef IS NULL OR NOT r.sourceRef STARTS WITH 'sanity' THEN 1 END) AS graphOnlyRels
      }
      RETURN p.sanityId AS sanityId, p.sanityUpdatedAt AS sanityUpdatedAt, p.slug AS slug,
             p.canonicalName AS canonicalName, p.secretName AS secretName, p.home AS home,
             p.birthYear AS birthYear, p.status AS status, p.status_sourceRef AS statusSourceRef,
             p.serviceClass AS serviceClass, p.serviceClass_sourceRef AS serviceClassSourceRef, p.type AS type, p.type_sourceRef AS typeSourceRef,
             [k IN keys(p) WHERE k ENDS WITH '_sha' OR k ENDS WITH '_graphSha' | [k, p[k]]] AS stampPairs,
             links, linkIds, images, imageIds, knownRank, content, rels, graphOnlyRels
    `)
    return new Map(r.records.map(rec => {
      const { stampPairs, ...rest } = rec.toObject() as Omit<GraphPerson, 'stamps'> & { stampPairs: [string, string][] }
      const g: GraphPerson = { ...rest, stamps: Object.fromEntries(stampPairs) }
      return [g.sanityId, g]
    }))
  } finally {
    await session.close()
    await driver.close()
  }
}

/** Every Person slug after the sync must be unique: the graph's slugs, then the renames and new people, minus the accepted deletions (applied first). */
export function slugCollisions(
  graph: Iterable<{ id: string; slug: string }>,
  renames: { id: string; to: string }[],
  created: { id: string; slug: string }[],
  deletedIds: Iterable<string>,
): string[] {
  const owner = new Map<string, string>([...graph].map(g => [g.id, g.slug]))
  for (const id of deletedIds) owner.delete(id)
  for (const r of renames) if (owner.has(r.id)) owner.set(r.id, r.to)
  for (const c of created) owner.set(c.id, c.slug)
  const seen = new Map<string, string>()
  const out: string[] = []
  for (const [id, slug] of owner) {
    if (seen.has(slug)) out.push(`slug held twice after sync: ${slug} (${seen.get(slug)}, ${id})`)
    seen.set(slug, id)
  }
  return out
}
