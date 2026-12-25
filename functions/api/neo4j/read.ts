/**
 * POST /api/neo4j/read — the browser's read access to the graph, by query name.
 *
 * Body: { name: string, params?: object } → { rows: object[] }
 *
 * The server owns the Cypher (`functions/_queries/`), so it can decide from the
 * session what a request may see: `$drafts` is true for admins and editors only
 * and is added here, never taken from the body. A request cannot send Cypher.
 * Design: docs/NAMED-QUERIES.md.
 *
 * Public queries run for everyone; `access: 'editor'` needs admin or editor.
 * Bounded: time and rows, which a query may lower.
 */

import { runCypher, Neo4jError, type Neo4jEnv } from '~/_lib/neo4j.ts'
import { resolveUser, type UserEnv } from '~/_lib/current-user.ts'
import { getQuery } from '~/_queries/registry.ts'
import { ParamError, validateParams } from '~/_queries/define.ts'
import { decorateNames } from '~/_lib/working-names.ts'

const MAX_ROWS = 50_000
const TIMEOUT  = 20_000

type Env = Neo4jEnv & UserEnv & { WORKING: R2Bucket }

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const missing = (['NEO4J_URI', 'NEO4J_USERNAME', 'NEO4J_PASSWORD'] as const).filter(k => !env[k])
  if (missing.length) return json({ error: `Neo4j is not configured in this environment (${missing.join(', ')} missing)` }, 500)

  const body = await request.json<{ name?: unknown; params?: unknown }>().catch(() => null)
  if (!body || typeof body.name !== 'string' || !body.name) return json({ error: 'name required' }, 400)

  const query = getQuery(body.name)
  if (!query) return json({ error: `Unknown query «${body.name}»` }, 404)

  const user = await resolveUser(request, env)
  const isEditor = user?.role === 'admin' || user?.role === 'editor'
  if (query.access === 'editor' && !isEditor) {
    return json({ error: user ? 'Editors only' : 'Not authenticated' }, user ? 403 : 401)
  }

  let params: Record<string, unknown>
  try {
    params = { ...validateParams(query.params, body.params), drafts: isEditor }
  } catch (e) {
    if (e instanceof ParamError) return json({ error: e.message }, 400)
    throw e
  }

  const maxRows = query.maxRows ?? MAX_ROWS
  const timeout = query.timeoutMs ?? TIMEOUT
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const rows = await Promise.race([
      runCypher(env, query.cypher, params, 'Read'),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('query timed out')), timeout) }),
    ])
    if (rows.length > maxRows) return json({ error: `more than ${maxRows} rows` }, 413)
    if (isEditor && query.workingNames) for (const names of [query.workingNames].flat()) await decorateNames(env, env.WORKING, rows, names, params)
    return json({ rows })
  } catch (e) {
    if (e instanceof Neo4jError) return json({ error: e.message, code: e.code }, e.code.startsWith('Neo.ClientError') ? 400 : 502)
    const msg = (e as Error).message
    return json({ error: msg }, msg === 'query timed out' ? 504 : 502)
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

/** The same body for the same name and parameters differs between an editor and a visitor: never cached. */
function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  })
}
