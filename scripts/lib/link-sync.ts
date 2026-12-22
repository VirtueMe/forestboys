/**
 * Sanity → graph sync of `links` for transports, locations, stations and outlines (#118, #301). Sanity is master until the
 * cutover (#548): a node's links are Sanity's links, one an editor added included. docs/SANITY-SYNC.md («Links»).
 *
 *   clean      the graph's links differ from Sanity's: Sanity's are written, the others' edges removed (the Source stays)
 *   already    the graph holds them and the stamp (`links_sha`) does not say so: the stamp moves
 *   unchanged  nothing
 */

import { API, sha, type Doc } from './person-sync.ts'
import { importableLinks, linkSource, type LinkSource } from './person-rule.ts'

export interface LinkKind {
  /** Used in the file names and the SyncState row. */
  key:        'transport' | 'location' | 'station' | 'outline'
  /** The graph label. */
  label:      'Transport' | 'Location' | 'Station' | 'Outline'
  /** The Sanity document type. */
  sanityType: string
  /** Sanity documents the sync leaves alone, by id, with the reason. */
  skip?:      ReadonlyMap<string, string>
}

export const LINK_KINDS: Record<string, LinkKind> = {
  transport: { key: 'transport', label: 'Transport', sanityType: 'transport' },
  location:  { key: 'location',  label: 'Location',  sanityType: 'location' },
  station:   { key: 'station',   label: 'Station',   sanityType: 'station' },
  // The bundles of the "N.O.R.I.C.(1) (LINGE) Medlemmer" outline were made by the earlier import: nothing to change there (#301).
  outline:   { key: 'outline',   label: 'Outline',   sanityType: 'outline',
               skip: new Map([['917b8cb9-6a12-4a96-91eb-8444691d6797', 'Linge members: its bundles are made']]) },
}

export interface GraphLinks {
  sanityId: string
  slug:     string
  /** The URLs of every REFERENCED_IN edge of the node. */
  links:    string[]
  /** `links_sha` on the node. */
  stamp:    string | undefined
}

export type LinkVerdict = 'unchanged' | 'clean' | 'already'

/** A set of URLs in the one form both sides are compared in. */
const setKey = (urls: string[]) => [...new Set(urls)].sort().join('\n')

export const sanityUrls = (d: Doc): string[] => importableLinks(d.links).map(l => l.url)
export const sanityLinkSources = (d: Doc): LinkSource[] => importableLinks(d.links).map(l => linkSource(l.url, l.title))
export const sanityValue = (d: Doc): string => setKey(sanityUrls(d))
export const graphValue = (g: GraphLinks): string => setKey(g.links)

export function classifyLinks(g: GraphLinks, d: Doc): LinkVerdict {
  const now = sanityValue(d)
  if (graphValue(g) !== now) return 'clean'
  return g.stamp === sha(now) ? 'unchanged' : 'already'
}

/** The properties that record what was taken in. */
export const stampsFor = (d: Doc) => ({ links_sha: sha(sanityValue(d)), links_sanityUpdatedAt: d._updatedAt })

/** Sanity's documents of a type, with their links. Reads current Sanity, not an export. */
export async function fetchSanityLinks(kind: LinkKind): Promise<Doc[]> {
  const out: Doc[] = []
  let lastId = ''
  for (;;) {
    const url = new URL(API)
    url.searchParams.set('query',
      `*[_type == $type && !(_id in path("drafts.**")) && _id > $lastId] | order(_id asc) [0...1000] { _id, _updatedAt, links }`)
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

/** The graph side, by Sanity id. */
export const graphQuery = (kind: LinkKind) => `
  MATCH (n:\`${kind.label}\`) WHERE n.sanityId IS NOT NULL
  RETURN n.sanityId AS sanityId, n.slug AS slug, n.links_sha AS stamp,
         [(n)-[r:REFERENCED_IN]->(s:Source) WHERE s.url IS NOT NULL | s.url] AS links`

/**
 * Make the node's links Sanity's: the Sources are merged by id and joined, and with `row.prune` the edges to a Source
 * Sanity does not list are deleted (the Source stays). The links are written in subqueries, so a node with none still counts.
 */
export const applyQuery = (kind: LinkKind) => `
  UNWIND $rows AS row
  MATCH (n:\`${kind.label}\` {sanityId: row.id})
  CALL (n, row) {
    OPTIONAL MATCH (n)-[r:REFERENCED_IN]->(old:Source)
      WHERE row.prune AND old.url IS NOT NULL AND NOT old.id IN [x IN row.links | x.id]
    DELETE r
  }
  CALL (n, row) {
    UNWIND row.links AS src
    MERGE (s:Source {id: src.id}) ON CREATE SET s += src, s.state = 'published'
    MERGE (n)-[:REFERENCED_IN]->(s)
  }
  SET n += row.stamps
  RETURN count(DISTINCT n) AS n`

/** What a node holds before a write, for the backup: its stamps and its links. */
export const backupQuery = (kind: LinkKind) => `
  MATCH (n:\`${kind.label}\`) WHERE n.sanityId IN $ids
  RETURN n.sanityId AS sanityId, n.slug AS slug, n.links_sha AS links_sha, n.links_sanityUpdatedAt AS links_sanityUpdatedAt,
         [(n)-[r:REFERENCED_IN]->(s:Source) | {source: s.id, edge: properties(r)}] AS links`
