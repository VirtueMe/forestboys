import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('~/_lib/require-admin.ts', () => ({ requireAdmin: vi.fn() }))
vi.mock('~/_lib/activity-query.ts', () => ({ loadActivity: vi.fn() }))

const { requireAdmin } = await import('~/_lib/require-admin.ts')
const { loadActivity } = await import('~/_lib/activity-query.ts')
const { onRequestGet } = await import('./activity.ts')

const get = (query = '') => (onRequestGet as unknown as (c: never) => Promise<Response>)(
  { request: new Request(`https://x/api/admin/activity${query}`), env: {} } as never)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(requireAdmin).mockResolvedValue({ id: 'u', name: 'Jan', role: 'admin' } as never)
})

describe('GET /api/admin/activity', () => {
  it('passes the guard\'s refusal through and reads nothing', async () => {
    vi.mocked(requireAdmin).mockResolvedValue(new Response('{}', { status: 403 }))
    expect((await get()).status).toBe(403)
    expect(loadActivity).not.toHaveBeenCalled()
  })

  it('refuses a request it cannot read with 400, before it touches the graph', async () => {
    const res = await get('?from=2026-02-30')
    expect(res.status).toBe(400)
    expect(loadActivity).not.toHaveBeenCalled()
  })

  it('reads the range and the filters it was given', async () => {
    vi.mocked(loadActivity).mockResolvedValue({ from: '2026-05-04' } as never)
    const res = await get('?from=2026-05-04&days=7&kind=Person&via=bundle')
    expect(await res.json()).toEqual({ ok: true, from: '2026-05-04' })
    expect(vi.mocked(loadActivity).mock.calls[0][1]).toEqual({ from: '2026-05-04', days: 7, kind: 'Person', via: 'bundle' })
  })

  it('refuses a day that is not over, the way a hand-typed address could ask for one', async () => {
    const tomorrow = new Date(Date.now() + 36 * 3_600_000).toISOString().slice(0, 10)
    expect((await get(`?from=${tomorrow}`)).status).toBe(400)
    expect(loadActivity).not.toHaveBeenCalled()
  })

  it('answers 502 when the graph fails', async () => {
    vi.mocked(loadActivity).mockRejectedValue(new Error('down'))
    expect((await get()).status).toBe(502)
  })
})
