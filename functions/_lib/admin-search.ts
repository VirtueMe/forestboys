/** The pages the admin text search reads, and the match over them (#555). */

import { blocksToText } from '../../src/utils/portableText.ts'
import { snippetOf, type Snippet } from './text-search.ts'

export const SEARCH_KINDS = ['person', 'transport', 'event', 'outline'] as const
export type SearchKind = typeof SEARCH_KINDS[number]

export const isSearchKind = (k: string): k is SearchKind => (SEARCH_KINDS as readonly string[]).includes(k)

export interface SearchHit {
  kind:    SearchKind
  slug:    string
  name:    string
  path:    string
  /** Where the term was found first: the name, or a section of the description. */
  snippet: Snippet
}

interface PageRow { slug: string; names: (string | null)[]; contents: (string | null)[] }

const KIND: Record<SearchKind, { labels: string; names: string; path: string }> = {
  person:    { labels: 'Person',             path: '/person/',    names: '[n.canonicalName, n.secretName]' },
  transport: { labels: 'Transport',          path: '/transport/', names: '[n.canonicalName, n.name]' },
  event:     { labels: 'Operation|Incident', path: '/events/',    names: '[n.codeName, n.canonicalName, n.title]' },
  outline:   { labels: 'Outline',            path: '/outlines/',  names: '[n.canonicalName, n.title]' },
}

function cypherOf(kind: SearchKind): string {
  const { labels, names } = KIND[kind]
  return `
    MATCH (n:${labels}) WHERE n.slug IS NOT NULL
    OPTIONAL MATCH (n)-[:HAS_CONTENT]->(d:Description)
    WITH n, d ORDER BY coalesce(d.order, 1)
    WITH n, collect(d.content) AS contents
    RETURN n.slug AS slug,
           ${names} + [(n)-[:HAS_NAME]->(a:Name) | a.value] AS names,
           contents`
}

function textOf(content: string): string {
  try {
    return blocksToText(JSON.parse(content))
  } catch {
    return content   // not Portable Text: searched as it is stored
  }
}

function match(row: PageRow, pattern: RegExp): { name: string; snippet: Snippet } | null {
  const names = row.names.filter((n): n is string => !!n?.trim())
  const name = names[0] ?? row.slug
  for (const n of names) {
    const snippet = snippetOf(n, pattern)
    if (snippet) return { name, snippet }
  }
  for (const content of row.contents) {
    const snippet = content ? snippetOf(textOf(content), pattern) : null
    if (snippet) return { name, snippet }
  }
  return null
}

export async function searchPages(
  run: (cypher: string) => Promise<unknown[]>,
  pattern: RegExp,
  kinds: readonly SearchKind[],
): Promise<SearchHit[]> {
  const hits: SearchHit[] = []
  for (const kind of SEARCH_KINDS.filter(k => kinds.includes(k))) {
    const found: SearchHit[] = []
    for (const row of await run(cypherOf(kind)) as PageRow[]) {
      const hit = match(row, pattern)
      if (hit) found.push({ kind, slug: row.slug, path: KIND[kind].path + encodeURIComponent(row.slug), ...hit })
    }
    hits.push(...found.sort((a, b) => a.name.localeCompare(b.name, 'nb')))
  }
  return hits
}
