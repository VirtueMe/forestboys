import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { NamedQuery } from '~/_queries/define.ts'

vi.mock('~/_lib/neo4j.ts', () => ({
  runCypher: vi.fn(),
  Neo4jError: class Neo4jError extends Error { constructor(m: string, public code: string) { super(m) } },
}))
vi.mock('~/_lib/current-user.ts', () => ({ resolveUser: vi.fn() }))
vi.mock('~/_lib/working-names.ts', () => ({ decorateNames: vi.fn() }))
vi.mock('~/_queries/registry.ts', () => {
  const q: Record<string, NamedQuery> = {
    'test.pub': { name: 'test.pub', access: 'public', params: { id: 'string' }, cypher: 'RETURN $id, $drafts' },
    'test.names': { name: 'test.names', access: 'public', params: {}, cypher: 'RETURN 1', workingNames: { slug: 's', name: 'n' } },
    'test.ed': { name: 'test.ed', access: 'editor', params: {}, cypher: 'RETURN 1' },
    'test.small': { name: 'test.small', access: 'public', params: {}, cypher: 'RETURN 1', maxRows: 1, timeoutMs: 20 },
  }
  return { getQuery: (n: string) => q[n] }
})

import { onRequestPost } from './read.ts'
import { runCypher, Neo4jError } from '~/_lib/neo4j.ts'
import { resolveUser } from '~/_lib/current-user.ts'
import { decorateNames } from '~/_lib/working-names.ts'

const env = { NEO4J_URI: 'x', NEO4J_USERNAME: 'x', NEO4J_PASSWORD: 'x', SESSION_SECRET: 's' }

async function call(body: unknown, role?: string) {
  vi.mocked(resolveUser).mockResolvedValue(role ? { id: '1', email: 'e', name: 'n', role } : null)
  const request = new Request('https://x.test/api/neo4j/read', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  })
  const res = await (onRequestPost as unknown as (c: unknown) => Promise<Response>)({ request, env })
  return { res, json: await res.json<Record<string, unknown>>() }
}

beforeEach(() => {
  vi.mocked(runCypher).mockReset()
  vi.mocked(runCypher).mockResolvedValue([{ a: 1 }])
})

describe('POST /api/neo4j/read', () => {
  it('runs the registry Cypher, never the body\'s, in a read transaction', async () => {
    const { res, json } = await call({ name: 'test.pub', params: { id: 'a' }, query: 'MATCH (n) DETACH DELETE n' })
    expect(res.status).toBe(200)
    expect(json).toEqual({ rows: [{ a: 1 }] })
    expect(runCypher).toHaveBeenCalledWith(env, 'RETURN $id, $drafts', { id: 'a', drafts: false }, 'Read')
    expect(res.headers.get('Cache-Control')).toBe('private, no-store')
  })

  it('400 without a name or with a broken body, 404 for an unknown name', async () => {
    expect((await call('not json')).res.status).toBe(400)
    expect((await call({})).res.status).toBe(400)
    expect((await call({ name: 'test.nope' })).res.status).toBe(404)
    expect(runCypher).not.toHaveBeenCalled()
  })

  it('drafts is true for admin and editor, false for visitor, pending and denied', async () => {
    const seen: unknown[] = []
    for (const role of ['admin', 'editor', undefined, 'pending', 'denied']) {
      await call({ name: 'test.pub', params: { id: 'a' } }, role)
      seen.push((vi.mocked(runCypher).mock.calls.at(-1)![2] as Record<string, unknown>).drafts)
    }
    expect(seen).toEqual([true, true, false, false, false])
  })

  it('refuses a body that sends drafts, whoever asks', async () => {
    for (const role of [undefined, 'editor']) {
      const { res, json } = await call({ name: 'test.pub', params: { id: 'a', drafts: true } }, role)
      expect(res.status).toBe(400)
      expect(String(json.error)).toContain('drafts')
    }
    expect(runCypher).not.toHaveBeenCalled()
  })

  it('400 naming a bad or unknown parameter', async () => {
    const missing = await call({ name: 'test.pub', params: {} })
    expect(missing.res.status).toBe(400)
    expect(String(missing.json.error)).toContain('id')
    expect((await call({ name: 'test.pub', params: { id: 'a', extra: 1 } })).res.status).toBe(400)
  })

  it('an editor query is 401 signed out, 403 for a visitor role, 200 for an editor', async () => {
    expect((await call({ name: 'test.ed' })).res.status).toBe(401)
    expect((await call({ name: 'test.ed' }, 'pending')).res.status).toBe(403)
    expect((await call({ name: 'test.ed' }, 'denied')).res.status).toBe(403)
    expect((await call({ name: 'test.ed' }, 'editor')).res.status).toBe(200)
    expect((await call({ name: 'test.ed' }, 'admin')).res.status).toBe(200)
  })

  it('413 over the query\'s own row limit, 504 over its time limit', async () => {
    vi.mocked(runCypher).mockResolvedValue([{ a: 1 }, { a: 2 }])
    expect((await call({ name: 'test.small' })).res.status).toBe(413)
    vi.mocked(runCypher).mockReturnValue(new Promise(() => {}))
    expect((await call({ name: 'test.small' })).res.status).toBe(504)
  })

  it('reads working copies for an editor only, and only for a query that names people', async () => {
    for (const role of [undefined, 'pending', 'denied']) await call({ name: 'test.names' }, role)
    await call({ name: 'test.ed' }, 'editor')
    expect(decorateNames).not.toHaveBeenCalled()
    await call({ name: 'test.names' }, 'editor')
    expect(decorateNames).toHaveBeenCalledTimes(1)
  })

  it('a Neo4j client error is 400, a server error 502', async () => {
    vi.mocked(runCypher).mockRejectedValue(new Neo4jError('bad', 'Neo.ClientError.Statement.SyntaxError'))
    expect((await call({ name: 'test.ed' }, 'admin')).res.status).toBe(400)
    vi.mocked(runCypher).mockRejectedValue(new Neo4jError('down', 'Neo.TransientError.General'))
    expect((await call({ name: 'test.ed' }, 'admin')).res.status).toBe(502)
  })
})
