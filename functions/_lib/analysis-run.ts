/**
 * The record of one analysis run (#338): what Claude was given, what it wrote and what that used.
 * One object per run in the PROPOSALS bucket, written by the bot when the run ends, whatever the outcome.
 */

export const RUN_STATUSES = ['succeeded', 'skipped', 'failed'] as const
export type RunStatus = typeof RUN_STATUSES[number]

export interface RunRecord {
  runId:        string  // run:<document id>:<ISO time>
  status:       RunStatus
  error:        string | null  // why a failed run failed, or why a skipped one was skipped
  document:     { kind: 'Outline'; id: string; rev: string }
  model:        { requested: string; used: string[] }
  prompt:       { file: string; sha: string; requestHash: string; text: string | null }
  modelVersion: string | null  // the graph-model snapshot (#339)
  context:      Record<string, unknown> | null  // the variables the prompt was rendered from
  output:       string | null  // what Claude wrote, unparsed
  usage:        Record<string, unknown> | null
  costUsd:      number | null
  startedAt:    string
  finishedAt:   string
  issueNumber:  number | null
  actionsRunUrl: string | null
}

const RUN_ID_RE = /^run:[a-z0-9-]+:\d{4}-\d{2}-\d{2}T[0-9:.]+Z$/

export function runKey(runId: string): string {
  return `proposals/runs/${runId}.json`
}

/** The record, or what is wrong with it. */
export function validateRun(body: unknown): RunRecord | string {
  const run = body as Partial<RunRecord> | null
  if (!run || typeof run !== 'object') return 'body must be an object'
  if (typeof run.runId !== 'string' || !RUN_ID_RE.test(run.runId)) return 'runId must match run:<document>:<isoTimestamp>'
  if (!RUN_STATUSES.includes(run.status as RunStatus)) return `status must be one of ${RUN_STATUSES.join(', ')}`
  if (typeof run.document?.id !== 'string' || !run.runId.startsWith(`run:${run.document.id}:`)) return 'runId must name document.id'
  if (typeof run.model?.requested !== 'string') return 'model.requested required'
  if (typeof run.startedAt !== 'string' || typeof run.finishedAt !== 'string') return 'startedAt and finishedAt required'
  return run as RunRecord
}
