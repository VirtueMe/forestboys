/**
 * The last step of `.github/workflows/bot-task.yml`: record the run, whatever became of it.
 * Reads the files the earlier steps left in /tmp; a step that never ran has left none.
 */

import { readFileSync } from 'node:fs'
import { buildRun, PROMPT_FILE, sendRun } from './run-record.ts'

const read = (file: string | undefined): string | null => {
  try { return file ? readFileSync(file, 'utf8') : null } catch { return null }
}
const env = process.env

const request = JSON.parse(read('/tmp/req.json') ?? 'null') as { outlineId: string; outlineRev: string; promptHash: string } | null
if (!request) {
  console.log('No request was parsed, so there is no run to record.')
  process.exit(0)
}

const fixture = JSON.parse(read('/tmp/fixture.json') ?? 'null') as { vars: Record<string, unknown> } | null
const status = env.JOB_STATUS !== 'success' ? 'failed' : env.SKIPPED === 'true' ? 'skipped' : 'succeeded'

// A run that did its work must not turn red over its record: running it again would pay twice and bundle twice.
await sendRun(buildRun({
  documentId:    request.outlineId,
  documentRev:   request.outlineRev,
  requestHash:   request.promptHash,
  startedAt:     (fixture?.vars.CREATED_AT as string | undefined) ?? new Date().toISOString(),
  status,
  error:         status === 'failed' ? `Jobben stoppet (${env.JOB_STATUS}). Se GitHub-kjøringen.` : env.SKIP_REASON || null,
  context:       fixture?.vars ?? null,
  promptText:    read('/tmp/prompt.txt'),
  output:        read(env.OUTPUT_PATH),
  report:        read(env.EXECUTION_FILE),
  issueNumber:   Number(env.ISSUE_NUMBER) || null,
  actionsRunUrl: env.ACTIONS_RUN_URL ?? null,
}, readFileSync(PROMPT_FILE, 'utf8')), env.INGEST_URL!, env.BOT_INGEST_SECRET!)
  .catch((e: Error) => console.log(`::warning::Run not recorded: ${e.message}`))
