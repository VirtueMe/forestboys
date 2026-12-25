import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'u', role: 'admin' })) }))
vi.mock('~/_lib/duplicate.ts', () => ({ duplicateEntity: vi.fn() }))
vi.mock('~/_lib/person-stub.ts', () => ({ duplicatePerson: vi.fn() }))
vi.mock('~/_lib/sitemap.ts', () => ({ invalidateSitemap: vi.fn(() => Promise.resolve()) }))

const { requireAdmin } = await import('~/_lib/require-admin.ts')
const { duplicateEntity } = await import('~/_lib/duplicate.ts')
const { duplicatePerson } = await import('~/_lib/person-stub.ts')
const route = await import('./duplicate.ts')

type Ctx = (c: never) => Promise<Response>
const post = (kind: string, slug: string, body: unknown = {}) =>
  (route.onRequestPost as unknown as Ctx)({
    request: new Request('https://x/api', { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    env: {}, params: { kind, slug }, waitUntil: () => {},
  } as never)

beforeEach(() => {
  vi.mocked(duplicateEntity).mockReset()
  vi.mocked(duplicateEntity).mockResolvedValue({ ok: true, slug: 'berit-kopi', sections: 2 })
})

describe('POST /api/admin/<kind>/<slug>/duplicate', () => {
  it('returns the slug of the copy', async () => {
    const res = await post('unit', 'berit')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ ok: true, slug: 'berit-kopi', sections: 2 })
    expect(vi.mocked(duplicateEntity).mock.calls[0].slice(1, 3)).toEqual(['unit', 'berit'])
    expect(vi.mocked(duplicateEntity).mock.calls[0][3]).toMatchObject({ via: 'editor' })   // who made the copy (#198)
    expect(vi.mocked(duplicateEntity).mock.calls[0][4]).toBeUndefined()
  })

  it('passes on a slug the editor asked for', async () => {
    await post('unit', 'berit', { slug: 'berit-2' })
    expect(vi.mocked(duplicateEntity).mock.calls[0][4]).toBe('berit-2')
  })

  it('answers with the status the copy failed with', async () => {
    vi.mocked(duplicateEntity).mockResolvedValue({ ok: false, status: 404, error: 'Not found' })
    expect((await post('unit', 'nobody')).status).toBe(404)
  })

  it('a person goes by its own path, as a stub and a working copy (#542)', async () => {
    vi.mocked(duplicatePerson).mockResolvedValue({ ok: true, slug: 'berit-kopi', sections: 1 })
    const res = await post('person', 'berit')
    expect(await res.json()).toEqual({ ok: true, slug: 'berit-kopi', sections: 1 })
    expect(vi.mocked(duplicatePerson).mock.calls[0][2]).toBe('berit')
    expect(duplicateEntity).not.toHaveBeenCalled()
  })

  it('refuses a bad slug and a bad body', async () => {
    expect((await post('person', 'Bad Slug')).status).toBe(400)
    expect((await post('person', 'berit', { slug: 5 })).status).toBe(400)
    expect(duplicateEntity).not.toHaveBeenCalled()
  })

  it('stops at the guard', async () => {
    vi.mocked(requireAdmin).mockResolvedValueOnce(new Response('no', { status: 403 }))
    expect((await post('person', 'berit')).status).toBe(403)
    expect(duplicateEntity).not.toHaveBeenCalled()
  })
})
