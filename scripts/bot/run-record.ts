/**
 * Builds and sends the record of one analysis run (#338). Used by the bot workflow, as a command, and by the local
 * runner. Node built-ins only: the workflow runs it without `npm ci`.
 */

import crypto from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { RunRecord, RunStatus } from '../../functions/_lib/analysis-run.ts'

export const PROMPT_FILE = 'scripts/prompts/proposal-bundle.txt'

/** The one place the model is named: it is passed to the run and written into the record. */
export function analysisModel(): string {
  return process.env.MODEL_ID || readFileSync(new URL('./model.txt', import.meta.url), 'utf8').trim()
}

export interface Report {
  model:    string[]
  usage:    Record<string, unknown> | null
  costUsd:  number | null
}

interface ResultMessage {
  type?: string
  usage?: Record<string, unknown>
  total_cost_usd?: number
  modelUsage?: Record<string, unknown>
}

/** What Claude Code reports: one result object (`--output-format json`) or the Action's list of messages. */
export function readReport(text: string | null): Report {
  let parsed: unknown = null
  try { parsed = JSON.parse(text ?? '') } catch { /* no report: the run died before it wrote one */ }
  const messages = (Array.isArray(parsed) ? parsed : [parsed]) as (ResultMessage | null)[]
  const result = messages.findLast((m) => m?.type === 'result')
  return {
    model:   Object.keys(result?.modelUsage ?? {}),
    usage:   result?.usage ?? null,
    costUsd: result?.total_cost_usd ?? null,
  }
}

export interface RunInput {
  documentId:   string
  documentRev:  string
  requestHash:  string
  startedAt:    string
  status:       RunStatus
  error?:       string | null
  context?:     Record<string, unknown> | null
  promptText?:  string | null
  output?:      string | null
  report?:      string | null
  issueNumber?: number | null
  actionsRunUrl?: string | null
}

export function buildRun(input: RunInput, template: string, now = new Date()): RunRecord {
  const report = readReport(input.report ?? null)
  return {
    runId:        `run:${input.documentId}:${input.startedAt}`,
    status:       input.status,
    error:        input.error ?? null,
    document:     { kind: 'Outline', id: input.documentId, rev: input.documentRev },
    model:        { requested: analysisModel(), used: report.model },
    prompt:       {
      file:        PROMPT_FILE,
      sha:         crypto.createHash('sha256').update(template).digest('hex'),
      requestHash: input.requestHash,
      text:        input.promptText ?? null,
    },
    modelVersion: null,
    context:      input.context ?? null,
    output:       input.output ?? null,
    usage:        report.usage,
    costUsd:      report.costUsd,
    startedAt:    input.startedAt,
    finishedAt:   now.toISOString(),
    issueNumber:  input.issueNumber ?? null,
    actionsRunUrl: input.actionsRunUrl ?? null,
  }
}

/** `…/api/proposals/ingest` → `…/api/proposals/runs`. */
export async function sendRun(run: RunRecord, ingestUrl: string, secret: string): Promise<void> {
  const body = JSON.stringify(run)
  const resp = await fetch(new URL('runs', ingestUrl), {
    method:  'POST',
    headers: {
      'Content-Type':        'application/json',
      'X-Hub-Signature-256': 'sha256=' + crypto.createHmac('sha256', secret).update(body).digest('hex'),
      'User-Agent':          'milorg-bot-task/1.0',
    },
    body,
  })
  if (!resp.ok) throw new Error(`run record ${resp.status}: ${await resp.text()}`)
}
