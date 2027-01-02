import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'u', role: 'admin' })) }))
vi.mock('~/_lib/neo4j.ts', () => ({ runCypher: vi.fn() }))
vi.mock('~/_lib/entity-working-relations.ts', () => ({ saveRelations: vi.fn() }))

const { requireAdmin } = await import('~/_lib/require-admin.ts')
const { runCypher } = await import('~/_lib/neo4j.ts')
const { saveRelations } = await import('~/_lib/entity-working-relations.ts')
const people = await import('./people.ts')

const call = (body: unknown, slug = 'linge-medlemmer') =>
  (people.onRequestPatch as unknown as (c: never) => Promise<Response>)({
    request: new Request('https://x.example/api/admin/outline/x/people', { method: 'PATCH', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    env: { SESSION_SECRET: 's' },
    params: { slug },
  } as never)

/** What the check query answers: whether the outline exists, and which of the asked slugs are people. */
const graphHas = (found: boolean, known: string[]) => vi.mocked(runCypher).mockResolvedValue([{ found, known }])

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAdmin).mockResolvedValue({ id: 'u', role: 'admin' } as never)
})

describe('PATCH /api/admin/outline/:slug/people', () => {
  it('refuses a non-admin and touches nothing', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(new Response('{}', { status: 403 }))
    expect((await call({ people: ['a'] })).status).toBe(403)
    expect(runCypher).not.toHaveBeenCalled()
    expect(saveRelations).not.toHaveBeenCalled()
  })

  it('refuses a body that is not a list of slugs', async () => {
    expect((await call('{nope')).status).toBe(400)
    expect((await call({})).status).toBe(400)
    expect((await call({ people: 'a' })).status).toBe(400)
    expect((await call({ people: ['a', ''] })).status).toBe(400)
    expect((await call({ people: [1] })).status).toBe(400)
    expect(saveRelations).not.toHaveBeenCalled()
  })

  it('is a 404 for an outline that does not exist', async () => {
    graphHas(false, [])
    expect((await call({ people: ['a'] })).status).toBe(404)
    expect(saveRelations).not.toHaveBeenCalled()
  })

  it('names the slugs that are no person, and saves nothing', async () => {
    graphHas(true, ['a'])
    const res = await call({ people: ['a', 'ghost'] })
    expect(res.status).toBe(400)
    expect((await res.json<{ error: string }>()).error).toContain('ghost')
    expect(saveRelations).not.toHaveBeenCalled()
  })

})
