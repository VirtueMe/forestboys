/**
 * /api/neo4j/query — gone (#382). It ran whatever Cypher the browser sent, so no filter in the app could keep a draft
 * from a visitor. Reads are named queries now (`POST /api/neo4j/read`, docs/NAMED-QUERIES.md).
 *
 * The path answers 410 instead of being left to the static host, which would serve the app's shell for it: a page
 * from a cached older bundle then gets a clear error, not HTML. Every method gets it, and nothing here reaches Neo4j.
 */

export const onRequest: PagesFunction = () =>
  new Response(JSON.stringify({ error: 'Gone: free-form queries were removed. Use a named query (POST /api/neo4j/read).' }), {
    status: 410,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
