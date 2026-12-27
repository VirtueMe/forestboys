/**
 * POST /api/proposals/runs — the bot reports an analysis run (#338).
 * Signed like ingest (HMAC on the raw body), not admin-session-gated.
 */

import { runKey, validateRun } from '~/_lib/analysis-run.ts'
import { verifyHmac } from '~/_lib/hmac.ts'

interface Env {
  PROPOSALS:         R2Bucket
  BOT_INGEST_SECRET: string
}

export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  if (!env.PROPOSALS)         return json({ error: 'PROPOSALS R2 binding missing' }, 500)
  if (!env.BOT_INGEST_SECRET) return json({ error: 'BOT_INGEST_SECRET not configured' }, 500)

  const raw = await request.arrayBuffer()
  if (!await verifyHmac(raw, request.headers.get('X-Hub-Signature-256') ?? '', env.BOT_INGEST_SECRET)) {
    return json({ error: 'Invalid signature' }, 401)
  }

  let body: unknown
  try {
    body = JSON.parse(new TextDecoder().decode(raw))
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }

  const run = validateRun(body)
  if (typeof run === 'string') return json({ error: run }, 400)

  await env.PROPOSALS.put(runKey(run.runId), JSON.stringify(run), { httpMetadata: { contentType: 'application/json' } })
  return json({ ok: true, runId: run.runId })
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
}
