/**
 * Sanity → graph sync of descriptions for the types that never had theirs imported
 * (#99: transports, stations, locations). Docs/SANITY-SYNC.md has the bridge; this is its
 * description-only form, with the stamp on the parent node as for people (`description_sha`).
 *
 * One description per node, in the shape the editor writes
 * (functions/api/admin/<kind>/[slug]/sections.ts) and the person import wrote:
 *
 *   (n)-[:HAS_CONTENT]->(Description {id: 'desc:<kind>:<slug>:1', order: 1, content})
 *
 * `content` is Sanity's Portable Text with its AIR 27 references made links
 * (src/utils/archiveRefs.ts, #106), so a description is stored the same way for every type.
 *
 * Sanity is master until the cutover (#548): a graph text that differs is overwritten, whether Sanity changed or not, and a
 * text split into sections is compared as a whole. The stamp is the hash of the value last taken in from Sanity:
 *   description_sha, description_sourceRef, description_state, description_sanityUpdatedAt.
 *   unchanged  the graph holds Sanity's text (or both are empty) and the stamp says so
 *   new        nothing in the graph, text in Sanity: import it
 *   clean      the graph differs: Sanity's text is written (none in Sanity: the graph's goes)
 *   already    the graph holds Sanity's text and the stamp does not say so: only the stamp moves
 */

import { stableJson } from './sanity-sha.ts'
import { API, sha, type Doc } from './person-sync.ts'
import { linkArchiveBlocks } from '../../src/utils/archiveRefs.ts'
import { blocksToText } from '../../src/utils/portableText.ts'
import { preformattedFromSanity } from './preformatted-blocks.ts'
import { asBucketLinks } from './image-backfill.ts'

export interface DescriptionKind {
  /** Used in ids, provenance and the SyncState row. */
  key:        string
  /** The graph label. */
  label:      string
  /** The Sanity document type. */
  sanityType: string
  /** The kind in a Description id, when it is not `key` (outlines were imported as `desc:Outline:<slug>:1`). */
  idKey?:     string
  /** Take Sanity's blocks as they are, without making AIR 27 references links (outlines were imported so, and their text is hashed). */
  plainBlocks?: true
  /** Sanity documents the sync leaves alone, by id, with the reason. */
  skip?:      ReadonlyMap<string, string>
}

export const KINDS: Record<string, DescriptionKind> = {
  transport: { key: 'transport', label: 'Transport', sanityType: 'transport' },
  station:   { key: 'station',   label: 'Station',   sanityType: 'station' },
  location:  { key: 'location',  label: 'Location',  sanityType: 'location' },
  // The bundles of the "N.O.R.I.C.(1) (LINGE) Medlemmer" outline were made by the earlier import: nothing to change there (#301).
  outline:   { key: 'outline',   label: 'Outline',   sanityType: 'outline', idKey: 'Outline', plainBlocks: true,
               skip: new Map([['917b8cb9-6a12-4a96-91eb-8444691d6797', 'Linge members: its bundles are made']]) },
}

/**
 * Does any block hold text? Boxes and table cells are read too (#314): a description an editor gave a table has
 * text, and a sync that took it for empty would write Sanity's text over it.
 */
export function hasText(blocks: unknown): boolean {
  return Array.isArray(blocks) && blocksToText(blocks).trim() !== ''
}

/** The blocks the graph should hold for `d`: Sanity's, with AIR 27 references linked and the tables marked (#260). Null when there is no text. */
export function importedBlocks(d: Doc, kind?: DescriptionKind): unknown[] | null {
  if (!hasText(d.description)) return null
  return preformattedFromSanity(kind?.plainBlocks ? d.description as unknown[] : linkArchiveBlocks(d.description as unknown[]))
}

/** What is compared and stamped: the imported blocks as stable JSON, or '' for no text. */
export const sanityValue = (d: Doc, kind?: DescriptionKind): string => { const b = importedBlocks(d, kind); return b ? asBucketLinks(stableJson(b)) : '' }

/** The same for what the graph holds: the `content` strings of the node's Descriptions, in order, as one text. */
export function graphValue(contents: readonly string[]): string {
  const blocks = contents.flatMap((c): unknown[] => {
    try { const v = JSON.parse(c); return Array.isArray(v) ? v : [v] } catch { return [{ _type: 'unreadable', raw: c }] }
  })
  return hasText(blocks) || blocks.some(b => (b as { _type?: string })._type === 'unreadable') ? asBucketLinks(stableJson(blocks)) : ''
}

export interface GraphDescription {
  sanityId: string
  slug:     string
  /** `description_sha` on the node: the hash of what was last taken in from Sanity. */
  stamp:    string | undefined
  /** `content` of the node's Descriptions, in order. */
  contents: string[]
}

export type DescriptionVerdict = 'unchanged' | 'new' | 'clean' | 'already'

export function classifyDescription(g: GraphDescription, d: Doc, kind?: DescriptionKind): DescriptionVerdict {
  const now = sanityValue(d, kind), graph = graphValue(g.contents)
  if (graph !== now) return graph === '' ? 'new' : 'clean'
  if (g.stamp === sha(now) || (g.stamp === undefined && now === '')) return 'unchanged'
  return 'already'
}

/** The properties that record what was taken in, following the person descriptions' pattern. */
export const stampsFor = (kind: DescriptionKind, d: Doc) => ({
  description_sha:             sha(sanityValue(d, kind)),
  description_sourceRef:       `sanity-migration:${kind.key}:${d._id}:description`,
  description_state:           'candidate',
  description_sanityUpdatedAt: d._updatedAt,
})

/** The id of the order-1 Description the editor and this sync share. */
export const descriptionId = (kind: DescriptionKind, slug: string) => `desc:${kind.idKey ?? kind.key}:${slug}:1`

/** The Sanity documents of a type, with their description. Reads current Sanity, not an export. */
export async function fetchSanityDescriptions(kind: DescriptionKind): Promise<Doc[]> {
  const out: Doc[] = []
  let lastId = ''
  for (;;) {
    const url = new URL(API)
    url.searchParams.set('query',
      `*[_type == $type && !(_id in path("drafts.**")) && _id > $lastId] | order(_id asc) [0...1000] { _id, _updatedAt, description }`)
    url.searchParams.set('$type', JSON.stringify(kind.sanityType))
    url.searchParams.set('$lastId', JSON.stringify(lastId))
    const res = await fetch(url)
    if (!res.ok) throw new Error(`Sanity ${res.status}`)
    const page = (await res.json() as { result: Doc[] }).result
    out.push(...page)
    if (page.length < 1000) return out
    lastId = page[page.length - 1]._id
  }
}

/** The graph side, by Sanity id: the stamp and the Descriptions' content, in order. */
export const GRAPH_QUERY = (kind: DescriptionKind) => `
  MATCH (n:\`${kind.label}\`) WHERE n.sanityId IS NOT NULL
  CALL (n) {
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    WITH d ORDER BY coalesce(d.order, 1), d.id
    RETURN [c IN collect(d.content) WHERE c IS NOT NULL] AS contents
  }
  RETURN n.sanityId AS sanityId, n.slug AS slug, n.description_sha AS stamp, contents`

/**
 * Put `row.content` in the order-1 Description, drop the node's other sections, and record the stamp. An order-1
 * Description that is there keeps its node, id and edges (CITES and SOURCED_FROM stay): only the text changes.
 */
export const UPSERT_QUERY = (kind: DescriptionKind) => `
  UNWIND $rows AS row
  MATCH (n:\`${kind.label}\` {sanityId: row.id})
  OPTIONAL MATCH (n)-[:HAS_CONTENT]->(old:Description) WHERE old.order = 1
  WITH n, row, head(collect(old)) AS old
  CALL (n, old) {
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(other:Description) WHERE old IS NULL OR other <> old
    DETACH DELETE other
  }
  FOREACH (o IN CASE WHEN old IS NULL THEN [] ELSE [old] END | SET o.content = row.content)
  FOREACH (_ IN CASE WHEN old IS NULL THEN [1] ELSE [] END |
    CREATE (n)-[:HAS_CONTENT]->(:Description {id: row.descId, order: 1, content: row.content}))
  SET n += row.stamps
  RETURN count(DISTINCT n) AS n`

/** Sanity has no text: the node's Descriptions go, with their edges. */
export const REMOVE_QUERY = (kind: DescriptionKind) => `
  UNWIND $rows AS row
  MATCH (n:\`${kind.label}\` {sanityId: row.id})
  OPTIONAL MATCH (n)-[:HAS_CONTENT]->(old:Description)
  DETACH DELETE old
  WITH DISTINCT n, row
  SET n += row.stamps
  RETURN count(DISTINCT n) AS n`

/** Only the stamp moves (the graph already holds the text). */
export const STAMP_QUERY = (kind: DescriptionKind) => `
  UNWIND $rows AS row
  MATCH (n:\`${kind.label}\` {sanityId: row.id}) SET n += row.stamps
  RETURN count(n) AS n`
