/**
 * Read-only graph queries from the browser.
 *
 * Runs through POST /api/neo4j/query — a Pages Function that holds the
 * credentials and executes in a READ transaction, so Neo4j refuses any
 * write. The browser has no database credentials (Aura Free has a single,
 * admin user — it can't ship in the bundle).
 *
 * Writes (editors, review approve/reject) go through the /api/admin/*
 * Pages Functions.
 */

/**
 * A named query (functions/_queries/): the server owns the Cypher and decides from the
 * session what the request may see, drafts included. Docs: docs/NAMED-QUERIES.md.
 */
export async function readQuery<T = Record<string, unknown>>(
  name: string,
  params: Record<string, unknown> = {},
): Promise<T[]> {
  const res = await fetch('/api/neo4j/read', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ name, params }),
  })
  const body = await res.json().catch(() => ({})) as { rows?: T[]; error?: string }
  if (!res.ok || !body.rows) throw new Error(body.error ?? `Query «${name}» failed (HTTP ${res.status})`)
  return body.rows
}

/** The old way, a free-form query; replaced by readQuery area by area (#371), removed in #382. T describes the rows the query returns — as the driver's generic did, it is not checked. */
export async function neo4jQuery<T = Record<string, unknown>>(
  cypher: string,
  params: Record<string, unknown> = {},
): Promise<T[]> {
  const res = await fetch('/api/neo4j/query', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ query: cypher, params }),
  })
  const body = await res.json().catch(() => ({})) as { rows?: T[]; error?: string }
  if (!res.ok || !body.rows) throw new Error(body.error ?? `Neo4j query failed (HTTP ${res.status})`)
  return body.rows
}
