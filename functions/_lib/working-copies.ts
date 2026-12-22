/**
 * The working copies in R2 (#538). Format: src/utils/workingCopy.ts.
 *
 * A write says which copy it was made from, by ETag, or that there was none. R2 refuses it when that is no longer true,
 * also when the copy has been deleted since (published, discarded, or removed by the sync), so a save never silently
 * overwrites another and never brings a removed copy back.
 */

import type { R2Bucket } from '@cloudflare/workers-types'   // the scripts' project has no global one
import { WORKING_PREFIX, fromMetadata, toMetadata, workingKey, type WorkingCopy, type WorkingCopySummary, type WorkingKind } from '../../src/utils/workingCopy.ts'

export async function readWorkingCopy(bucket: R2Bucket, kind: WorkingKind, slug: string): Promise<{ copy: WorkingCopy, etag: string } | null> {
  const o = await bucket.get(workingKey(kind, slug))
  return o ? { copy: await o.json<WorkingCopy>(), etag: o.etag } : null
}

/**
 * Write a working copy. `etag` is the one it was read with, or null for the first save of an entity. Returns the new ETag,
 * or null when the store has moved on and nothing was written.
 */
export async function writeWorkingCopy(bucket: R2Bucket, copy: WorkingCopy, etag: string | null): Promise<string | null> {
  const written = await bucket.put(workingKey(copy.kind, copy.slug), JSON.stringify(copy), {
    onlyIf:         etag === null ? { etagDoesNotMatch: '*' } : { etagMatches: etag },
    httpMetadata:   { contentType: 'application/json' },
    customMetadata: toMetadata(copy),
  })
  return written?.etag ?? null
}

/** Remove a working copy, whatever it holds. R2 has no conditional delete. */
export const removeWorkingCopy = (bucket: R2Bucket, kind: WorkingKind, slug: string): Promise<void> => bucket.delete(workingKey(kind, slug))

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
