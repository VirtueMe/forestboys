import { beforeEach, describe, expect, it, vi } from 'vitest'
import { authFetch } from './useAuth.ts'
import { useWorkingCopy } from './useWorkingCopy.ts'

vi.mock('./useAuth.ts', () => ({ authFetch: vi.fn() }))

const view = (etag: string) => ({ etag, pending: true, editors: [], changes: [], props: {} })
const answer = (body: object, status = 200) => new Response(JSON.stringify(body), { status })

describe('useWorkingCopy', () => {
  beforeEach(() => vi.mocked(authFetch).mockReset())

  /** Asks on station a, opens station b, and only then lets a's answer arrive. */
  async function late(act: (w: ReturnType<typeof useWorkingCopy>) => Promise<unknown>, res: Response) {
    const working = useWorkingCopy('station')
    let arrive!: (r: Response) => void
    vi.mocked(authFetch).mockResolvedValueOnce(answer(view('a1')))
    await working.load('a')
    vi.mocked(authFetch).mockReturnValueOnce(new Promise<Response>(r => { arrive = r }))
    const asked = act(working)
    vi.mocked(authFetch).mockResolvedValueOnce(answer(view('b1')))
    await working.load('b')
    arrive(res)
    return { working, out: await asked }
  }

  const answers = {
    done:    () => answer({ etag: null }),
    refused: () => answer({ etag: 'a2', code: 'conflict' }, 409),
  }

  for (const [name, res] of Object.entries(answers)) {
    it.each(['publish', 'discard'] as const)(`a late %s answer (${name}) leaves the next page's version`, async (action) => {
      const { working, out } = await late(w => w.finish(action), res())
      expect(working.state.etag).toBe('b1')
      expect(out ?? {}).not.toHaveProperty('error', expect.stringMatching(/./))
    })

    it(`a late undo answer (${name}) leaves the next page's version`, async () => {
      const { working, out } = await late(w => w.undo('k'), res())
      expect(working.state.etag).toBe('b1')
      expect(out ?? {}).not.toHaveProperty('error', expect.stringMatching(/./))
    })
  }

  it('a refusal for the open page is told', async () => {
    const working = useWorkingCopy('station')
    vi.mocked(authFetch).mockResolvedValueOnce(answer(view('a1'))).mockResolvedValueOnce(answer({ error: 'Nei' }, 400))
    await working.load('a')
    expect(await working.finish('publish')).toEqual({ error: 'Nei', moved: false })
  })

  it('an answer for the open page moves its version', async () => {
    const working = useWorkingCopy('station')
    vi.mocked(authFetch).mockResolvedValueOnce(answer(view('a1'))).mockResolvedValueOnce(answer({ etag: 'a2' }))
    await working.load('a')
    await working.undo('k')
    expect(working.state.etag).toBe('a2')
  })
})
