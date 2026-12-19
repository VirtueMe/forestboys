import { afterEach, describe, expect, it, vi } from 'vitest'
import { storeToken as setToken } from './authToken.ts'
import { readQuery } from './useNeo4j.ts'

afterEach(() => { vi.unstubAllGlobals(); setToken(null) })

function stubFetch() {
  const calls: { headers: Headers }[] = []
  vi.stubGlobal('fetch', (_url: string, init: { headers: Record<string, string> }) => {
    calls.push({ headers: new Headers(init.headers) })
    return Promise.resolve(new Response(JSON.stringify({ rows: [{ a: 1 }] }), { status: 200 }))
  })
  return calls
}

describe('readQuery', () => {
  it('sends the bearer token of a direct login, so an editor-only query is not read as a visitor', async () => {
    const calls = stubFetch()
    setToken('jwt-123')
    await readQuery('picker.personSearch', { q: 'x' })
    expect(calls[0].headers.get('Authorization')).toBe('Bearer jwt-123')
  })

  it('sends no Authorization header for a visitor', async () => {
    const calls = stubFetch()
    await readQuery('person.bySlug', { slug: 'x' })
    expect(calls[0].headers.has('Authorization')).toBe(false)
  })
})
