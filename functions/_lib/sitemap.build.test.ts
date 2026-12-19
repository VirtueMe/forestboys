import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/neo4j.ts', () => ({ runCypher: vi.fn() }))
const { runCypher } = await import('~/_lib/neo4j.ts')
const { buildSitemap, SITEMAP_KEY } = await import('./sitemap.ts')

const neo = { NEO4J_URI: 'bolt://x', NEO4J_USERNAME: 'u', NEO4J_PASSWORD: 'p' }

function kv(stored: { value: string; builtAt: number } | null) {
  return {
    getWithMetadata: vi.fn(() => Promise.resolve(stored ? { value: stored.value, metadata: { builtAt: stored.builtAt } } : { value: null, metadata: null })),
    put: vi.fn(() => Promise.resolve()),
  }
}

beforeEach(() => {
  vi.mocked(runCypher).mockReset()
  vi.mocked(runCypher).mockResolvedValue([])
})

describe('buildSitemap (#374)', () => {
  it('stores the list when nothing newer is stored', async () => {
    const k = kv({ value: '/old', builtAt: 1 })
    await buildSitemap({ ...neo, SITEMAP: k as unknown as KVNamespace })
    expect(k.put).toHaveBeenCalledWith(SITEMAP_KEY, expect.stringContaining('/people'), { metadata: { builtAt: expect.any(Number) } })
  })

  it('does not overwrite a list that was stored after this rebuild began, and answers with the newer one', async () => {
    // Publish then unpublish: the rebuild that read the graph first finishes last, and must not win.
    const k = kv({ value: '/person/newer', builtAt: Date.now() + 60_000 })
    const out = await buildSitemap({ ...neo, SITEMAP: k as unknown as KVNamespace })
    expect(k.put).not.toHaveBeenCalled()
    expect(out.paths).toEqual(['/person/newer'])
  })

  it('leaves drafts to the graph query: the filter is in the Cypher', async () => {
    await buildSitemap({ ...neo, SITEMAP: kv(null) as unknown as KVNamespace })
    const queries = vi.mocked(runCypher).mock.calls.map(c => c[1])
    expect(queries.every(q => q.includes(`coalesce(n.state, 'published') = 'published'`))).toBe(true)
  })
})
