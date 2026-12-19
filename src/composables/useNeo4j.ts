/**
 * Read-only graph queries from the browser.
 *
 * Runs through POST /api/neo4j/read — a Pages Function that holds the
 * credentials and the Cypher (functions/_queries/) and executes in a READ
 * transaction, so Neo4j refuses any write. The browser has no database credentials (Aura Free has a single,
 * admin user — it can't ship in the bundle).
 *
 * Writes (editors, review approve/reject) go through the /api/admin/*
 * Pages Functions.
 */

import { bearerHeader } from './authToken.ts'

/**
 * A named query (functions/_queries/): the server owns the Cypher and decides from the
 * session what the request may see, drafts included. Docs: docs/NAMED-QUERIES.md.
 */
export async function readQuery<T = Record<string, unknown>>(
  name: string,
  params: Record<string, unknown> = {},
): Promise<T[]> {
  // The bearer token goes along: a direct login is a token and no cookie, and without it the server reads the
  // request as a visitor's and refuses an editor-only query with «Not authenticated».
  const res = await fetch('/api/neo4j/read', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json', ...bearerHeader() },
    body:    JSON.stringify({ name, params }),
  })
  const body = await res.json().catch(() => ({})) as { rows?: T[]; error?: string }
  if (!res.ok || !body.rows) throw new Error(body.error ?? `Query «${name}» failed (HTTP ${res.status})`)
  return body.rows
}
