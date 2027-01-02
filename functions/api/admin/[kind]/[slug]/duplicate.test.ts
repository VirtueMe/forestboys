import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'u', role: 'admin' })) }))
vi.mock('~/_lib/entity-stub.ts', () => ({ duplicateStub: vi.fn() }))
vi.mock('~/_lib/sitemap.ts', () => ({ invalidateSitemap: vi.fn(() => Promise.resolve()) }))

const { requireAdmin } = await import('~/_lib/require-admin.ts')
const { duplicateStub } = await import('~/_lib/entity-stub.ts')
const route = await import('./duplicate.ts')

type Ctx = (c: never) => Promise<Response>
const post = (kind: string, slug: string, body: unknown = {}) =>
  (route.onRequestPost as unknown as Ctx)({
    request: new Request('https://x/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    env: {}, params: { kind, slug }, waitUntil: () => {},
  } as never)

beforeEach(() => {
  vi.mocked(duplicateStub).mockReset()
  vi.mocked(duplicateStub).mockResolvedValue({ ok: true, slug: 'berit-kopi', sections: 2 })
})

describe('POST /api/admin/<kind>/<slug>/duplicate', () => {
  it('returns the slug of the copy, made as a stub and a working copy (#542, #611)', async () => {
    const res = await post('outline', 'berit')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, slug: 'berit-kopi', sections: 2 })
    const [, , kind, slug, actor, wanted] = vi.mocked(duplicateStub).mock.calls[0]
    expect([kind, slug, wanted]).toEqual(['outline', 'berit', undefined])
    expect(actor).toMatchObject({ id: 'u' })   // who made the copy (#198)
  })

  it('passes on a slug the editor asked for', async () => {
    await post('unit', 'berit', { slug: 'berit-2' })
    expect(vi.mocked(duplicateStub).mock.calls[0][5]).toBe('berit-2')
  })

  it('answers with the status the copy failed with', async () => {
    vi.mocked(duplicateStub).mockResolvedValue({ ok: false, status: 404, error: 'Not found' })
    expect((await post('person', 'nobody')).status).toBe(404)
  })

  it('a kind that cannot be duplicated is a 404', async () => {
    expect((await post('source', 'berit')).status).toBe(404)
    expect(duplicateStub).not.toHaveBeenCalled()
  })

  it('refuses a bad slug and a bad body', async () => {
    expect((await post('person', 'Bad Slug')).status).toBe(400)
    expect((await post('person', 'berit', { slug: 5 })).status).toBe(400)
    expect(duplicateStub).not.toHaveBeenCalled()
  })

  it('stops at the guard', async () => {
    vi.mocked(requireAdmin).mockResolvedValueOnce(new Response('no', { status: 403 }))
    expect((await post('person', 'berit')).status).toBe(403)
    expect(duplicateStub).not.toHaveBeenCalled()
  })
})
