import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-editor.ts', () => ({ requireEditor: vi.fn(() => Promise.resolve({ id: 'u', role: 'editor' })) }))
vi.mock('~/_lib/entity-facade.ts', async (orig) => ({ ...(await orig<typeof import('~/_lib/entity-facade.ts')>()), updateEntity: vi.fn() }))
vi.mock('~/_lib/entity-working.ts', async (orig) => ({
  ...(await orig<typeof import('~/_lib/entity-working.ts')>()), hasWaitingCopy: vi.fn(() => Promise.resolve(false)), findEntity: vi.fn(() => Promise.resolve(null)),
}))
vi.mock('~/_lib/sitemap.ts', () => ({ invalidateSitemap: vi.fn(() => Promise.resolve()) }))

const { requireEditor } = await import('~/_lib/require-editor.ts')
const { updateEntity } = await import('~/_lib/entity-facade.ts')
const { invalidateSitemap } = await import('~/_lib/sitemap.ts')
const { findEntity } = await import('~/_lib/entity-working.ts')
const route = await import('./state.ts')

type Ctx = (c: never) => Promise<Response>
const put = (kind: string, slug: string, body: unknown) =>
  (route.onRequestPut as unknown as Ctx)({
    request: new Request('https://x/api', { method: 'PUT', body: typeof body === 'string' ? body : JSON.stringify(body) }),
    env: {}, params: { kind, slug }, waitUntil: () => {},
  } as never)

beforeEach(() => {
  vi.mocked(updateEntity).mockReset().mockResolvedValue('edited')
  vi.mocked(invalidateSitemap).mockClear()
})

describe('PUT /api/admin/<kind>/<slug>/state', () => {
  it('publishes and unpublishes', async () => {
    for (const state of ['published', 'draft']) {
      const res = await put('person', 'berit', { state })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({ ok: true, state })
    }
    expect(vi.mocked(updateEntity).mock.calls[0][1]).toMatchObject({ labels: ['Person'], slug: 'berit', props: { state: 'published' }, via: 'editor', actor: { id: 'u' } })
  })

  it('rebuilds the list of pages, so a draft leaves it and a published entity enters it (#374)', async () => {
    await put('person', 'berit', { state: 'draft' })
    await put('person', 'berit', { state: 'published' })
    expect(invalidateSitemap).toHaveBeenCalledTimes(2)
  })

  it('does not rebuild when nothing changed or the request was refused', async () => {
    vi.mocked(updateEntity).mockResolvedValue('missing')
    await put('person', 'nobody', { state: 'draft' })
    await put('source', 'x', { state: 'draft' })
    expect(invalidateSitemap).not.toHaveBeenCalled()
  })

  it('an event is an Operation or an Incident', async () => {
    await put('event', 'x', { state: 'draft' })
    expect(vi.mocked(updateEntity).mock.calls[0][1].labels).toEqual(['Operation', 'Incident'])
  })

  it('does not publish a person that has no name yet (#542)', async () => {
    vi.mocked(findEntity).mockResolvedValueOnce({ kind: 'person' as const, label: 'Person', id: '1', slug: 'berit', props: { state: 'draft' } })
    expect((await put('person', 'berit', { state: 'published' })).status).toBe(409)
    expect(updateEntity).not.toHaveBeenCalled()
  })

  it('refuses a visitor', async () => {
    vi.mocked(requireEditor).mockResolvedValueOnce(new Response('{}', { status: 403 }))
    expect((await put('person', 'berit', { state: 'draft' })).status).toBe(403)
    expect(updateEntity).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown kind',  'source', 'berit', { state: 'draft' }],
    ['a kind from the prototype chain', 'constructor', 'berit', { state: 'draft' }],
    ['a bad slug',       'person', 'Be rit', { state: 'draft' }],
    ['a bad state',      'person', 'berit', { state: 'archived' }],
    ['no state',         'person', 'berit', {}],
    ['a body that is not JSON', 'person', 'berit', 'nope'],
  ])('refuses %s', async (_n, kind, slug, body) => {
    expect((await put(kind, slug, body)).status).toBe(400)
    expect(updateEntity).not.toHaveBeenCalled()
  })

  it('answers 404 when there is no such entity', async () => {
    vi.mocked(updateEntity).mockResolvedValue('missing')
    expect((await put('person', 'nobody', { state: 'draft' })).status).toBe(404)
  })
})
