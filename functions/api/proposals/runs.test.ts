import { describe, expect, it, vi } from 'vitest'
import type { RunRecord } from '~/_lib/analysis-run.ts'
import { onRequestGet, onRequestPost } from './runs.ts'

const SECRET = 'test-secret'
const run: RunRecord = {
  runId: 'run:some-outline:2026-12-27T10:00:00Z', status: 'succeeded', error: null,
  document: { kind: 'Outline', id: 'some-outline', rev: 'abc' }, model: { requested: 'model-a', used: ['model-a'] },
  prompt: { file: 'f', sha: 's', requestHash: 'h', text: null }, modelVersion: null, context: null, output: null,
  usage: null, costUsd: null, startedAt: '2026-12-27T10:00:00Z', finishedAt: '2026-12-27T10:01:00Z',
  issueNumber: null, actionsRunUrl: null,
}

async function send(body: unknown, secret = SECRET) {
  const raw = JSON.stringify(body)
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(raw)))].map(b => b.toString(16).padStart(2, '0')).join('')
  const request = new Request('https://site.example/api/proposals/runs', { method: 'POST', headers: { 'X-Hub-Signature-256': `sha256=${sig}` }, body: raw })
  const put = vi.fn()
  const response = await onRequestPost({ request, env: { PROPOSALS: { put }, BOT_INGEST_SECRET: SECRET } } as never)
  return { status: response.status, put }
}

describe('POST /api/proposals/runs', () => {
  it('stores a signed record under its run id', async () => {
    const { status, put } = await send(run)
    expect(status).toBe(200)
    expect(put).toHaveBeenCalledWith(`proposals/runs/${run.runId}.json`, JSON.stringify(run), expect.anything())
  })

  it('refuses a wrong signature', async () => {
    const { status, put } = await send(run, 'another-secret')
    expect(status).toBe(401)
    expect(put).not.toHaveBeenCalled()
  })

  it('refuses a run id that names another document', async () => {
    const { status, put } = await send({ ...run, runId: 'run:other:2026-12-27T10:00:00Z' })
    expect(status).toBe(400)
    expect(put).not.toHaveBeenCalled()
  })
})

describe('GET /api/proposals/runs', () => {
  async function read(id: string, secret = SECRET) {
    const get = vi.fn((key: string) => Promise.resolve(key === `proposals/runs/${run.runId}.json` ? { json: () => Promise.resolve(run) } : null))
    const request = new Request(`https://site.example/api/proposals/runs?id=${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${secret}` } })
    const response = await onRequestGet({ request, env: { PROPOSALS: { get }, BOT_INGEST_SECRET: SECRET } } as never)
    return { status: response.status, body: await response.json() }
  }

  it('returns one record', async () => {
    expect(await read(run.runId)).toEqual({ status: 200, body: run })
  })

  it('answers 404 for an unknown run and 401 for a wrong secret', async () => {
    expect((await read('run:other:2026-12-27T10:00:00Z')).status).toBe(404)
    expect((await read(run.runId, 'another-secret')).status).toBe(401)
  })
})
