import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn(() => Promise.resolve({ id: 'u', name: 'Jan', role: 'admin' })) }))
vi.mock('~/_lib/sitemap.ts', () => ({ invalidateSitemap: vi.fn(() => Promise.resolve()) }))
vi.mock('~/_lib/entity-working.ts', () => ({ KINDS: { person: {} }, findEntity: vi.fn(() => Promise.resolve(null)), isStub: (p: { state?: string; canonicalName?: string }) => p.state === 'draft' && !p.canonicalName }))
vi.mock('~/_lib/entity-stub.ts', () => ({ deleteStub: vi.fn(), stubName: vi.fn(() => Promise.resolve('Berit')) }))
vi.mock('~/_lib/trash.ts', async () => {
  const real = await vi.importActual<typeof import('~/_lib/trash.ts')>('~/_lib/trash.ts')
  return { ...real, planDelete: vi.fn(), deleteToTrash: vi.fn(), restoreFromTrash: vi.fn(), purgeFromTrash: vi.fn(), listTrash: vi.fn() }
})

const { requireAdmin } = await import('~/_lib/require-admin.ts')
const trash = await import('~/_lib/trash.ts')
const del   = await import('../[kind]/[slug]/delete.ts')
const list  = await import('./index.ts')
const restore = await import('./[kind]/[slug]/[at]/restore.ts')
const purge   = await import('./[kind]/[slug]/[at]/index.ts')

type Ctx = (c: never) => Promise<Response>
const call = (h: unknown, params: Record<string, string>, method = 'GET', query = '') =>
  (h as Ctx)({ request: new Request(`https://x/api${query}`, { method }), env: { PROPOSALS: {} }, params, waitUntil: () => {} } as never)

const { findEntity } = await import('~/_lib/entity-working.ts')
const { deleteStub } = await import('~/_lib/entity-stub.ts')
const stub = { kind: 'person' as const, label: 'Person', id: '1', slug: 'berit', props: { state: 'draft' } }

beforeEach(() => { vi.clearAllMocks(); vi.mocked(requireAdmin).mockResolvedValue({ id: 'u', name: 'Jan', role: 'admin' } as never) })

describe('/api/admin/<kind>/<slug>/delete', () => {
  it('GET answers with the plan', async () => {
    vi.mocked(trash.planDelete).mockResolvedValue({ slug: 'berit', blockers: ['published'] } as never)
    const res = await call(del.onRequestGet, { kind: 'person', slug: 'berit' })
    expect(await res.json()).toEqual({ ok: true, plan: { slug: 'berit', blockers: ['published'] } })
  })

  it('POST deletes as the signed-in admin', async () => {
    vi.mocked(trash.deleteToTrash).mockResolvedValue({ slug: 'berit' } as never)
    const res = await call(del.onRequestPost, { kind: 'person', slug: 'berit' }, 'POST')
    expect(res.status).toBe(200)
    expect(vi.mocked(trash.deleteToTrash).mock.calls[0].slice(1)).toEqual(['person', 'berit', { id: 'u', name: 'Jan' }])
  })

  it('a person never published goes without the trash, and the dialog is told so (#542)', async () => {
    vi.mocked(trash.planDelete).mockResolvedValue({ kind: 'person', name: 'berit', blockers: [] } as never)
    vi.mocked(findEntity).mockResolvedValueOnce(stub).mockResolvedValueOnce(stub)
    vi.mocked(deleteStub).mockResolvedValueOnce(true)
    expect(await (await call(del.onRequestGet, { kind: 'person', slug: 'berit' })).json()).toMatchObject({ plan: { name: 'Berit', neverPublished: true } })
    expect(await (await call(del.onRequestPost, { kind: 'person', slug: 'berit' }, 'POST')).json()).toEqual({ ok: true, trash: null })
    expect(deleteStub).toHaveBeenCalledTimes(1)
    expect(trash.deleteToTrash).not.toHaveBeenCalled()
  })

  it('a refusal keeps its status', async () => {
    vi.mocked(trash.deleteToTrash).mockRejectedValue(new trash.TrashError(409, 'En publisert side må avpubliseres'))
    const res = await call(del.onRequestPost, { kind: 'person', slug: 'berit' }, 'POST')
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: 'En publisert side må avpubliseres' })
  })

  it('refuses a bad slug and a non-admin', async () => {
    expect((await call(del.onRequestPost, { kind: 'person', slug: 'Bad Slug' }, 'POST')).status).toBe(400)
    vi.mocked(requireAdmin).mockResolvedValueOnce(new Response('no', { status: 403 }))
    expect((await call(del.onRequestPost, { kind: 'person', slug: 'berit' }, 'POST')).status).toBe(403)
    expect(trash.deleteToTrash).not.toHaveBeenCalled()
  })
})

describe('the trash', () => {
  it('lists', async () => {
    vi.mocked(trash.listTrash).mockResolvedValue([{ slug: 'berit' }] as never)
    expect(await (await call(list.onRequestGet, {})).json()).toEqual({ ok: true, deleted: [{ slug: 'berit' }] })
  })

  it('restores and deletes for good', async () => {
    vi.mocked(trash.restoreFromTrash).mockResolvedValue({ ok: true, slug: 'berit', nodes: 3, rels: 4, skipped: [] })
    vi.mocked(trash.purgeFromTrash).mockResolvedValue({})
    const params = { kind: 'person', slug: 'berit', at: '20261220T181500Z' }
    expect((await call(restore.onRequestPost, params, 'POST')).status).toBe(200)
    expect((await call(purge.onRequestDelete, params, 'DELETE')).status).toBe(200)
    expect(vi.mocked(trash.restoreFromTrash).mock.calls[0].slice(1, 4)).toEqual(['person', 'berit', '20261220T181500Z'])
    expect(vi.mocked(trash.restoreFromTrash).mock.calls[0][4]).toMatchObject({ id: expect.anything() as unknown })   // who restored it (#198)
  })

  it('delete for good leaves the photos unless they are asked for, and reports what went (#524)', async () => {
    const params = { kind: 'person', slug: 'berit', at: '20261220T181500Z' }
    vi.mocked(trash.purgeFromTrash).mockResolvedValue({})
    await call(purge.onRequestDelete, params, 'DELETE')
    expect(vi.mocked(trash.purgeFromTrash).mock.calls[0][4]).toEqual({ images: false })

    vi.mocked(trash.purgeFromTrash).mockResolvedValue({ images: { deleted: 2, kept: 1, files: 6 } })
    const res = await call(purge.onRequestDelete, params, 'DELETE', '?images=1')
    expect(vi.mocked(trash.purgeFromTrash).mock.calls[1][4]).toEqual({ images: true })
    expect(await res.json()).toEqual({ ok: true, images: { deleted: 2, kept: 1, files: 6 } })
  })

  it('a slug that is taken is a 409', async () => {
    vi.mocked(trash.restoreFromTrash).mockRejectedValue(new trash.TrashError(409, 'Slug finnes allerede: berit'))
    expect((await call(restore.onRequestPost, { kind: 'person', slug: 'berit', at: 'x' }, 'POST')).status).toBe(409)
  })
})
