/** The run records in the PROPOSALS bucket. Apart from `analysis-run.ts`, which the bot's Node script reads too. */

import { runKey, type RunRecord } from './analysis-run.ts'
import type { RunSummary } from '../../src/utils/analysisRun.ts'

const RUNS_PREFIX = 'proposals/runs/'
const REASON_LENGTH = 300  // R2 allows 2 KB of metadata

function summarize(run: RunRecord): RunSummary {
  const usage = run.usage as Record<string, number> | null
  return {
    runId:         run.runId,
    status:        run.status,
    outline:       run.document.id,
    model:         run.model.used?.join(', ') || run.model.requested,
    inputTokens:   usage ? (usage.input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0) : null,
    outputTokens:  usage?.output_tokens ?? null,
    costUsd:       run.costUsd,
    startedAt:     run.startedAt,
    finishedAt:    run.finishedAt,
    reason:        run.error?.slice(0, REASON_LENGTH) ?? null,
    actionsRunUrl: run.actionsRunUrl,
  }
}

/** The record, with its row for the list in the metadata, so the list reads no record. */
export async function writeRun(bucket: R2Bucket, run: RunRecord): Promise<void> {
  await bucket.put(runKey(run.runId), JSON.stringify(run), {
    httpMetadata:   { contentType: 'application/json' },
    customMetadata: { summary: JSON.stringify(summarize(run)) },
  })
}

/**
 * Every run, or one outline's, newest first. A record keeps the slug it was made with: `renamed` (old slug → the slug
 * now) puts the runs from before a rename under the outline's present name.
 */
export async function listRuns(bucket: R2Bucket, outline?: string, renamed: ReadonlyMap<string, string> = new Map()): Promise<RunSummary[]> {
  if (outline) {
    const slugs = [outline, ...[...renamed].flatMap(([from, to]) => (to === outline ? [from] : []))]
    return newestFirst((await Promise.all(slugs.map(s => readRows(bucket, `${RUNS_PREFIX}run:${s}:`)))).flat(), renamed)
  }
  return newestFirst(await readRows(bucket, RUNS_PREFIX), renamed)
}

const newestFirst = (runs: RunSummary[], renamed: ReadonlyMap<string, string>): RunSummary[] =>
  runs.map(r => ({ ...r, outline: renamed.get(r.outline) ?? r.outline })).sort((a, b) => b.startedAt.localeCompare(a.startedAt))

async function readRows(bucket: R2Bucket, prefix: string): Promise<RunSummary[]> {
  const runs: RunSummary[] = []
  let cursor: string | undefined
  do {
    const page = await bucket.list({ prefix, cursor, include: ['customMetadata'] })
    for (const o of page.objects) {
      if (o.customMetadata?.summary) runs.push(JSON.parse(o.customMetadata.summary) as RunSummary)
    }
    cursor = page.truncated ? page.cursor : undefined
  } while (cursor)
  return runs
}
