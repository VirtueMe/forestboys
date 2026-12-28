/**
 * The working copies in R2 (#538). Format: src/utils/workingCopy.ts.
 *
 * A write says which copy it was made from, by ETag, or that there was none. R2 refuses it when that is no longer true,
 * also when the copy has been deleted since (published, discarded, or removed by the sync), so a save never silently
 * overwrites another and never brings a removed copy back.
 */

import type { R2Bucket } from '@cloudflare/workers-types'   // the scripts' project has no global one
import { WORKING_PREFIX, fromMetadata, toMetadata, workingKey, type WorkingCopy, type WorkingCopySummary, type WorkingKind } from '../../src/utils/workingCopy.ts'

export async function readWorkingCopy(bucket: R2Bucket, kind: WorkingKind, id: string): Promise<{ copy: WorkingCopy, etag: string } | null> {
  const o = await bucket.get(workingKey(kind, id))
  return o ? { copy: await o.json<WorkingCopy>(), etag: o.etag } : null
}

/**
 * Write a working copy. `etag` is the one it was read with, or null for the first save of an entity. Returns the new ETag,
 * or null when the store has moved on and nothing was written.
 */
export async function writeWorkingCopy(bucket: R2Bucket, copy: WorkingCopy, etag: string | null): Promise<string | null> {
  const written = await bucket.put(workingKey(copy.kind, copy.id), JSON.stringify(copy), {
    onlyIf:         etag === null ? { etagDoesNotMatch: '*' } : { etagMatches: etag },
    httpMetadata:   { contentType: 'application/json' },
    customMetadata: toMetadata(copy),
  })
  return written?.etag ?? null
}

/** Remove a working copy, whatever it holds. R2 has no conditional delete. */
export const removeWorkingCopy = (bucket: R2Bucket, kind: WorkingKind, id: string): Promise<void> => bucket.delete(workingKey(kind, id))

/** Every working copy, from the metadata alone: no body is read. */
export async function listWorkingCopies(bucket: R2Bucket): Promise<WorkingCopySummary[]> {
  const out: WorkingCopySummary[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix: WORKING_PREFIX, cursor, include: ['customMetadata'] })
    for (const o of page.objects) {
      const summary = fromMetadata(o.customMetadata)
      if (summary) out.push(summary)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return out
}

/** A publish or a delete that has not finished in this long is taken to have died. */
const HELD_MS = 2 * 60 * 1000

/** True while a publish or a delete holds the copy. */
export const isHeld = (c: WorkingCopy): boolean => !!c.publishing && Date.now() - Date.parse(c.publishing) < HELD_MS

export interface Hold {
  /** The copy as it was, null when there was none. */
  copy:    WorkingCopy | null
  release: () => Promise<void>
  remove:  () => Promise<void>
}

/**
 * Hold a page's copy while the page is deleted: until it is released or removed, no save or publish goes through. Also when
 * there is no copy yet, so that a first save cannot slip in. Null when something else holds it or has just written it.
 */
export async function holdCopy(bucket: R2Bucket, kind: WorkingKind, id: string): Promise<Hold | null> {
  const stored = await readWorkingCopy(bucket, kind, id)
  if (stored && isHeld(stored.copy)) return null
  const copy = stored?.copy ?? null
  const locked = await writeWorkingCopy(bucket, {
    ...(copy ?? { schemaVersion: 1, kind, id, name: id, ops: [], editors: [] }), publishing: new Date().toISOString(),
  }, stored?.etag ?? null)
  if (!locked) return null
  return {
    copy,
    release: async () => {
      if (!copy) return removeWorkingCopy(bucket, kind, id)
      const back = { ...copy }
      delete back.publishing
      await writeWorkingCopy(bucket, back, locked)
    },
    remove: () => removeWorkingCopy(bucket, kind, id),
  }
}
