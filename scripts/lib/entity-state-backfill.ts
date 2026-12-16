/**
 * Give every existing entity `state: 'published'` (#372). Only a node with no `state` at all is touched: one that is
 * already `draft` or `published` stays as it is, and so does one that holds some other value (it is counted as «other»
 * and listed, not guessed at). A second run changes nothing.
 */
import neo4j, { type QueryResult } from 'neo4j-driver'
import { ENTITY_STATE_KINDS } from '../../src/utils/entityState.ts'

/** A session or a transaction: both run a query. */
export interface Runner { run(cypher: string): Promise<QueryResult> }

/** Per kind: how many nodes hold each state; `(none)` is a node without one. */
export type StateCounts = Record<string, Record<string, number>>

/** The labels come from a fixed list, never from input: a label cannot be a query parameter. */
const label = (kind: string) => `\`${kind}\``

export const countQuery = (kind: string) =>
  `MATCH (n:${label(kind)}) RETURN coalesce(toString(n.state), '(none)') AS state, count(*) AS n`

export const backfillQuery = (kind: string) =>
  `MATCH (n:${label(kind)}) WHERE n.state IS NULL SET n.state = 'published' RETURN count(n) AS n`

const num = (v: unknown): number => (neo4j.isInt(v) ? v.toNumber() : Number(v))

export async function countStates(session: Runner, kinds: readonly string[] = ENTITY_STATE_KINDS): Promise<StateCounts> {
  const out: StateCounts = {}
  for (const kind of kinds) {
    const r = await session.run(countQuery(kind))
    out[kind] = Object.fromEntries(r.records.map(x => [x.get('state') as string, num(x.get('n'))]))
  }
  return out
}

/** Sets `published` where there is no state. The number of nodes it changed, per kind. */
export async function backfillStates(session: Runner, kinds: readonly string[] = ENTITY_STATE_KINDS): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  for (const kind of kinds) out[kind] = num((await session.run(backfillQuery(kind))).records[0]?.get('n') ?? 0)
  return out
}

export interface StateRow { kind: string; total: number; none: number; published: number; draft: number; other: number }

export function summarise(counts: StateCounts): StateRow[] {
  return Object.entries(counts).map(([kind, by]) => {
    const get = (s: string) => by[s] ?? 0
    const total = Object.values(by).reduce((a, b) => a + b, 0)
    return { kind, total, none: get('(none)'), published: get('published'), draft: get('draft'), other: total - get('(none)') - get('published') - get('draft') }
  })
}

/** What is wrong after a write: a node still without a state, or a total that moved. Empty when all is well. */
export function problems(before: StateRow[], after: StateRow[]): string[] {
  const out: string[] = []
  for (const a of after) {
    const b = before.find(x => x.kind === a.kind)
    if (a.none > 0) out.push(`${a.kind}: ${a.none} still without a state`)
    if (b && b.total !== a.total) out.push(`${a.kind}: ${b.total} nodes before, ${a.total} after`)
    if (b && a.draft !== b.draft) out.push(`${a.kind}: drafts changed from ${b.draft} to ${a.draft}`)
    if (b && a.other !== b.other) out.push(`${a.kind}: «other» changed from ${b.other} to ${a.other}`)
  }
  return out
}
