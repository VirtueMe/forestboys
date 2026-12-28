/**
 * Links that wait in one page's working copy and lead to another (#611): a new event's link from a person's page is one.
 * When the page at the far end is removed for good, or changes kind, those copies have to follow, or they cannot be published.
 */

import type { R2Bucket } from '@cloudflare/workers-types'
import { listWorkingCopies, readWorkingCopy, writeWorkingCopy } from './working-copies.ts'
import { changeKey } from './entity-working.ts'
import type { BundleOp } from './bundle-validate.ts'

/** Rewrite every copy but `id`'s own. `change` answers null for an op that is to go, and the op itself when it is not about `id`. */
async function rewrite(bucket: R2Bucket, id: string, change: (op: BundleOp) => BundleOp | null): Promise<void> {
  for (const c of await listWorkingCopies(bucket)) {
    if (c.id === id) continue
    // Once more if someone saved in between.
    for (let attempt = 0; attempt < 2; attempt++) {
      const stored = await readWorkingCopy(bucket, c.kind, c.id)
      if (!stored) break
      const self = `:${c.id}`
      const stamps = { ...stored.copy.stamps }
      let changed = false
      const ops = stored.copy.ops.flatMap((op) => {
        const next = change(op)
        if (next === op) return [op]
        changed = true
        const owner = op.op === 'add-edge' && op.from.endsWith(self) ? op.from : op.op === 'add-edge' ? op.to : ''
        const was = changeKey(op, owner)
        const stamp = stamps[was]
        delete stamps[was]
        if (next && stamp) stamps[changeKey(next, owner)] = stamp
        return next ? [next] : []
      })
      if (!changed) break
      const copy = { ...stored.copy, ops, stamps, editors: ops.length ? stored.copy.editors : [] }
      if (await writeWorkingCopy(bucket, copy, stored.etag)) break
    }
  }
}

const leadsTo = (ref: string | undefined, id: string) => !!ref && ref.endsWith(`:${id}`)

/** Take out every waiting link to a page that is gone for good, and the notes on those links. */
export const forgetLinks = (bucket: R2Bucket, id: string): Promise<void> => rewrite(bucket, id, (op) => {
  if ((op.op === 'add-edge' || op.op === 'remove-edge') && (leadsTo(op.from, id) || leadsTo(op.to, id))) return null
  if (op.op === 'set-note' && leadsTo(op.target, id)) return null
  return op
})

/** An event has changed between operation and incident: the waiting links to it are of the other type. */
export function turnLinks(bucket: R2Bucket, id: string, to: 'Operation' | 'Incident'): Promise<void> {
  const ref = (r: string) => leadsTo(r, id) ? `${to}:${id}` : r
  const [was, is] = to === 'Incident' ? ['PARTICIPATED_IN', 'INVOLVED_IN'] : ['INVOLVED_IN', 'PARTICIPATED_IN']
  return rewrite(bucket, id, (op) => {
    if ((op.op === 'add-edge' || op.op === 'remove-edge') && (leadsTo(op.from, id) || leadsTo(op.to, id))) {
      return { ...op, type: op.type === was ? is : op.type, from: ref(op.from), to: ref(op.to) }
    }
    if (op.op === 'set-note' && leadsTo(op.target, id)) return { ...op, note: to === 'Incident' ? 'incident' : 'operation', target: ref(op.target) }
    return op
  })
}
