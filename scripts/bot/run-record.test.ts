import crypto from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildRun, sendRun } from './run-record.ts'

const input = { documentId: 'some-outline', documentRev: 'abc', requestHash: 'def', startedAt: '2026-12-27T10:00:00Z' }
const report = JSON.stringify([{ type: 'system' }, { type: 'result', total_cost_usd: 0.5, usage: { output_tokens: 4 }, modelUsage: { 'model-a': {} } }])

afterEach(() => { vi.unstubAllGlobals() })

describe('analysis run records', () => {
  it('takes the model, usage and cost from what Claude Code reports', () => {
    const run = buildRun({ ...input, status: 'succeeded', report }, 'template')
    expect(run.runId).toBe('run:some-outline:2026-12-27T10:00:00Z')
    expect(run.model.used).toEqual(['model-a'])
    expect(run.costUsd).toBe(0.5)
    expect(run.usage).toEqual({ output_tokens: 4 })
  })

  it('records a run that left no report', () => {
    const run = buildRun({ ...input, status: 'failed' }, 'template')
    expect(run).toMatchObject({ status: 'failed', output: null, usage: null, model: { used: [] } })
  })

  it('posts beside ingest, signed with the shared secret', async () => {
    const fetchMock = vi.fn<(url: URL, init: RequestInit) => Promise<Response>>().mockResolvedValue(new Response('{}'))
    vi.stubGlobal('fetch', fetchMock)
    await sendRun(buildRun({ ...input, status: 'skipped' }, 'template'), 'https://site.example/api/proposals/ingest', 'secret')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url.pathname).toBe('/api/proposals/runs')
    const want = crypto.createHmac('sha256', 'secret').update(init.body as string).digest('hex')
    expect((init.headers as Record<string, string>)['X-Hub-Signature-256']).toBe(`sha256=${want}`)
  })
})
