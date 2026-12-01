/**
 * What `pull:bundles` carries from one bucket to the other. The custom metadata is part of the object: an entity record
 * keeps its state there, and a record without it is skipped (functions/_lib/entity-records.ts).
 */
import type { R2Bucket } from '@cloudflare/workers-types'

export interface CopiedObject {
  data: ArrayBuffer
  contentType: string
  customMetadata?: Record<string, string>
}

export async function readObject(bucket: R2Bucket, key: string): Promise<CopiedObject | null> {
  const obj = await bucket.get(key)
  if (!obj) return null
  return { data: await obj.arrayBuffer(), contentType: obj.httpMetadata?.contentType ?? 'application/octet-stream', customMetadata: obj.customMetadata }
}

export async function writeObject(bucket: R2Bucket, key: string, { data, contentType, customMetadata }: CopiedObject): Promise<void> {
  await bucket.put(key, data, { httpMetadata: { contentType }, customMetadata })
}
