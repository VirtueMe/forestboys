import { describe, expect, it } from 'vitest'
import { onRequest } from './query.ts'

const call = (method: string, body?: unknown) =>
  (onRequest as unknown as (c: unknown) => Response)({
    request: new Request('https://x.test/api/neo4j/query', { method, body: body === undefined ? undefined : JSON.stringify(body) }),
    env: {},
  })

describe('/api/neo4j/query (#382)', () => {
  it('is gone for every method, and runs nothing: a visitor can no longer run their own Cypher', async () => {
    for (const method of ['POST', 'GET', 'PUT']) {
      const res = call(method, method === 'GET' ? undefined : { query: 'MATCH (n) RETURN n', params: {} })
      expect(res.status).toBe(410)
      expect(res.headers.get('Cache-Control')).toBe('no-store')
      expect(await res.json()).not.toHaveProperty('rows')
    }
  })
})
