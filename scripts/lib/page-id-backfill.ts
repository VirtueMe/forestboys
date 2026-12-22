/** Give every page without one a permanent `id` (#545). Takes a session or a transaction, so a test can roll it back. */
import type { ManagedTransaction, Session, Transaction } from 'neo4j-driver'
import { PAGE_LABELS } from '../../functions/_lib/page-id.ts'

type Runner = Pick<Session | Transaction | ManagedTransaction, 'run'>

export interface IdRow { label: string; total: number; without: number; shared: number }

/** Per label: how many pages there are, how many have no id, and how many hold an id another page of the label holds too. */
export async function countIds(db: Runner): Promise<IdRow[]> {
  const rows: IdRow[] = []
  for (const label of PAGE_LABELS) {
    const r = await db.run(`
      MATCH (n:\`${label}\`)
      WITH count(n) AS total, count(n.id) AS withId, count(DISTINCT n.id) AS distinctIds
      RETURN total, total - withId AS without, withId - distinctIds AS shared`)
    const rec = r.records[0]
    rows.push({ label, total: Number(rec.get('total')), without: Number(rec.get('without')), shared: Number(rec.get('shared')) })
  }
  return rows
}

/** Sets an id where there is none; one that is there is never changed. Returns the number set per label. */
export async function backfillIds(db: Runner): Promise<Record<string, number>> {
  const set: Record<string, number> = {}
  for (const label of PAGE_LABELS) {
    const r = await db.run(`MATCH (n:\`${label}\`) WHERE n.id IS NULL SET n.id = randomUUID() RETURN count(n) AS n`)
    set[label] = Number(r.records[0].get('n'))
  }
  return set
}
