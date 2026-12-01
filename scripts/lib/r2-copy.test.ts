import type { R2Bucket } from '@cloudflare/workers-types'
import { describe, expect, it } from 'vitest'
import { readObject, writeObject } from './r2-copy.ts'

/** The two calls the copy makes, over a Map. */
function memoryBucket(): R2Bucket {
  const objects = new Map<string, { data: ArrayBuffer; httpMetadata?: unknown; customMetadata?: unknown }>()
  return {
    get(key: string) {
      const o = objects.get(key)
      return Promise.resolve(o ? { ...o, arrayBuffer: () => Promise.resolve(o.data) } : null)
    },
    put(key: string, data: ArrayBuffer, options?: { httpMetadata?: unknown; customMetadata?: unknown }) {
      objects.set(key, { data, ...options })
      return Promise.resolve()
    },
  } as unknown as R2Bucket
}

const KEY = 'proposals/by-entity/Person:ola-test/bundle-1.json'
const data = new TextEncoder().encode('{}').buffer

describe('copying an object between buckets', () => {
  it('keeps the content, content type and custom metadata', async () => {
    const source = memoryBucket(), target = memoryBucket()
    const object = { data, contentType: 'application/json', customMetadata: { status: 'pending', props: '["name"]' } }
    await writeObject(source, KEY, object)

    await writeObject(target, KEY, (await readObject(source, KEY))!)

    expect(await readObject(target, KEY)).toEqual(object)
  })

  it('gives null for a key the source does not have', async () => {
    expect(await readObject(memoryBucket(), KEY)).toBeNull()
  })
})
