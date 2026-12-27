/** The `set-crew` ops of a working copy (#584), apart from the graph: their sha, and what goes when someone does. */

import { stableSha } from './stable-sha.ts'
import type { BundleOp } from './bundle-validate.ts'

/** People by their ids, so a renamed person is no change. */
export const crewSha = (crew: readonly { id: string; person: string; role: string | null }[]): Promise<string> =>
  stableSha(crew.map(c => [c.id, c.person, c.role ?? null]))

/**
 * The ops without the crew places of `gone`, people and transports by their refs. A list that is then what is published
 * is no change.
 */
export async function withoutCrew(ops: BundleOp[], gone: ReadonlySet<string>): Promise<BundleOp[]> {
  if (!gone.size) return ops
  const out: BundleOp[] = []
  for (const op of ops) {
    if (op.op !== 'set-crew') { out.push(op); continue }
    if (gone.has(op.transport)) continue
    const crew = op.crew.filter(c => !gone.has(c.person))
    if (crew.length === op.crew.length) out.push(op)
    else if (await crewSha(crew) !== op.expectedSha) out.push({ ...op, crew })
  }
  return out
}
