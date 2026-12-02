/**
 * How a recorded page finds its data again (#139). The pages get everything from `POST /api/neo4j/query`
 * (a Cypher query and its parameters in the body, `{ rows }` back), and CI has no graph, so a page is
 * recorded once from the local graph (record-fixtures.ts) and replayed (e2e/helpers/replay.ts). A request
 * is found again by its query, with the whitespace normalised, and its parameters, with the keys sorted:
 * the same call gives the same key however the code that made it is formatted. A named query
 * (`POST /api/neo4j/read`, #377) is found by its name and its parameters.
 *
 * Pure, so the recorder and the replay cannot disagree about a key, and the rule is tested.
 */

/**
 * The admin the edit-mode pages are recorded and replayed as (#140): what `/auth/me` answers. The page shows
 * its edit mode for role `admin` and asks nothing else of it. One definition, so the recording and the replay
 * agree about who is looking.
 */
export const STAND_IN_ADMIN = { id: 'e2e-admin', email: 'admin@example.org', name: 'Admin', role: 'admin' } as const

interface RecordedRows {
  params: Record<string, unknown>
  rows: unknown[]
  /** How many rows the graph answered, when the recording keeps fewer (see `capRows`). */
  truncatedFrom?: number
}

/** A Cypher query the page sent to `POST /api/neo4j/query` (the old way, until #382). */
export interface RecordedCypher extends RecordedRows { query: string }

/** A named query the page sent to `POST /api/neo4j/read` (#377): the server owns the Cypher, so the name is the key. */
export interface RecordedNamed extends RecordedRows { name: string }

export type RecordedQuery = RecordedCypher | RecordedNamed

/**
 * The app loads whole registries into its caches on start-up, with queries that have no parameters
 * (every person, every event, every location: thousands of rows, megabytes). They are about no page in
 * particular and no page renders them whole, so a recording keeps the first rows of such a query and
 * says how many there were. A query with parameters is about the page and is never cut.
 */
export const CAP_ROWS = 25

/**
 * Cut a registry-wide query to CAP_ROWS rows, and say so. Two things keep the recording honest:
 *  - the rows are put in a fixed order first (by their JSON), because the graph answers a query with no
 *    ORDER BY in any order it likes, and a recording that changes every time it is made hides real changes;
 *  - rows that mention `mustKeep` (the page's own slug) are kept as well, because a page may look itself up
 *    in a registry (the events route finds its event in the list of events) and must find itself.
 */
export function capRows(query: string, params: Record<string, unknown>, rows: unknown[], mustKeep = ''): RecordedCypher {
  return { query, ...capped(params, rows, mustKeep) }
}

/** The same for a named query. */
export function capNamedRows(name: string, params: Record<string, unknown>, rows: unknown[], mustKeep = ''): RecordedNamed {
  return { name, ...capped(params, rows, mustKeep) }
}

function capped(params: Record<string, unknown>, rows: unknown[], mustKeep: string): RecordedRows {
  const global = Object.keys(params).length === 0
  if (!global || rows.length <= CAP_ROWS) return { params, rows }
  const sorted = rows.map(row => ({ row, text: stableStringify(row) })).sort((a, b) => (a.text < b.text ? -1 : a.text > b.text ? 1 : 0))
  const kept = sorted.filter((r, i) => i < CAP_ROWS || (mustKeep !== '' && r.text.includes(mustKeep)))
  return { params, rows: kept.map(r => r.row), truncatedFrom: rows.length }
}

export interface PageRecording {
  /** The page it was recorded from, as a path. */
  path: string
  queries: RecordedQuery[]
}

export const normalizeQuery = (query: string) => query.replace(/\s+/g, ' ').trim()

/** JSON with the keys of every object in order, so equal values give equal text. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export const requestKey = (query: string, params: Record<string, unknown> = {}) =>
  `${normalizeQuery(query)}\u0000${stableStringify(params)}`

/** The key of a named query: its name and parameters. The «@» cannot start a Cypher text, so it can never equal `requestKey`'s. */
export const namedRequestKey = (name: string, params: Record<string, unknown> = {}) =>
  `@read:${name}\u0000${stableStringify(params)}`

/** The key a recording is found by, whichever way the page asked. */
export const recordedKey = (q: RecordedQuery) =>
  'name' in q ? namedRequestKey(q.name, q.params) : requestKey(q.query, q.params)

/** A short, readable form of a key, for a message about what was not found. */
export const describeNamed = (name: string, params: Record<string, unknown> = {}) =>
  `${name}  ${stableStringify(params).slice(0, 80)}`

export const describeRequest = (query: string, params: Record<string, unknown> = {}) => {
  const q = normalizeQuery(query)
  return `${q.length > 110 ? q.slice(0, 110) + '…' : q}  ${stableStringify(params).slice(0, 80)}`
}
