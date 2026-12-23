/**
 * GET /api/admin/search?q=…&kinds=person,transport,event,outline — free-text search for the admin (#555).
 *
 * Searches the names, titles and description sections of the chosen kinds; drafts too. Not a named query: the
 * match is made on the plain text of the Portable Text, which Cypher cannot read out of the stored JSON.
 *
 * → { hits: SearchHit[] }, in name order within each kind.
 */

import { requireAdmin } from '~/_lib/require-admin.ts'
import { runCypher, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { isSearchKind, searchPages, SEARCH_KINDS } from '~/_lib/admin-search.ts'
import { termPattern } from '~/_lib/text-search.ts'

interface Env extends Neo4jEnv {
  SESSION_SECRET: string
}

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const url = new URL(request.url)
  const term = (url.searchParams.get('q') ?? '').trim()
  if (term.length < 2 || term.length > 100) return json({ error: 'Søk med 2 til 100 tegn' }, 400)
  const pattern = termPattern(term)
  if (!pattern) return json({ error: 'Søk på bokstaver eller tall' }, 400)

  const asked = url.searchParams.get('kinds')?.split(',').filter(Boolean) ?? [...SEARCH_KINDS]
  if (!asked.every(isSearchKind)) return json({ error: 'Ukjent type' }, 400)

  try {
    const hits = await searchPages(
      (cypher) => runCypher(env, cypher, {}, 'Read'),
      pattern,
      asked,
    )
    return json({ hits })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  })
}
