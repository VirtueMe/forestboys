/**
 * npm run analysis:replay -- <runId> [--run]
 *
 * Prints the prompt of a recorded run (#338). With --run, runs Claude on it again; nothing is sent to the site.
 * Reads PROPOSAL_INGEST_URL and BOT_INGEST_SECRET from `.env`, like the local runner. MODEL_ID overrides the model.
 */

import 'dotenv/config'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { RunRecord } from '../../functions/_lib/analysis-run.ts'

const fail = (message: string): never => {
  console.error(message)
  process.exit(1)
}

const args  = process.argv.slice(2)
const runId = args.find((a) => !a.startsWith('--')) ?? fail('Usage: npm run analysis:replay -- <runId> [--run]')
const { PROPOSAL_INGEST_URL: ingestUrl, BOT_INGEST_SECRET: secret } = process.env
if (!ingestUrl || !secret) fail('Missing PROPOSAL_INGEST_URL or BOT_INGEST_SECRET')

const url = new URL('runs', ingestUrl)
url.searchParams.set('id', runId)
const resp = await fetch(url, { headers: { Authorization: `Bearer ${secret}` } })
if (!resp.ok) fail(`${url.origin}: ${resp.status} ${await resp.text()}`)
const run = await resp.json() as RunRecord
const prompt = run.prompt.text ?? fail(`${runId} died before its prompt was rendered`)

const template = readFileSync(run.prompt.file, 'utf8')
if (createHash('sha256').update(template).digest('hex') !== run.prompt.sha) {
  console.error(`Note: ${run.prompt.file} has changed since the run; this is the prompt as it was then.`)
}

if (!args.includes('--run')) {
  console.log(prompt)
} else {
  const model = process.env.MODEL_ID || run.model.requested
  const dir = mkdtempSync(path.join(os.tmpdir(), 'analysis-replay-'))
  const output = path.join(dir, 'output.json')
  // The recorded prompt names the file the first run wrote to.
  const recorded = `/tmp/bundle-${run.document.id}-${run.startedAt.replace(/:/g, '-')}.json`
  if (!prompt.includes(recorded)) fail(`The prompt does not name ${recorded}; not running it`)

  console.error(`Running ${model} (the run used ${run.model.used.join(', ') || 'no model'})…`)
  const claude = spawnSync('claude', ['-p', '--model', model, '--allowedTools', 'Read,Write'], {
    // From the repo root, as the run was: the prompt names files to read by their repo paths.
    input: prompt.replaceAll(recorded, output).replaceAll(`"${run.model.requested}"`, `"${model}"`), stdio: ['pipe', 'inherit', 'inherit'],
  })
  if (claude.status !== 0) fail(`claude exited with ${claude.status}`)
  if (!existsSync(output)) fail('Claude wrote no output file')
  console.log(output)
}
