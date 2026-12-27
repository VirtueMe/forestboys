/** One analysis run as the admin list shows it (#338): what `GET /api/admin/proposals/runs` answers. */
export interface RunSummary {
  runId:         string
  status:        'succeeded' | 'skipped' | 'failed'
  outline:       string
  model:         string
  inputTokens:   number | null  // fresh and cached together
  outputTokens:  number | null
  costUsd:       number | null  // Claude Code's list price, not what a subscription is charged
  startedAt:     string
  finishedAt:    string
  reason:        string | null  // why it failed or was skipped
  actionsRunUrl: string | null
}

export const runStatusLabel = (status: RunSummary['status']): string =>
  ({ succeeded: 'fullført', skipped: 'hoppet over', failed: 'feilet' })[status]

/** One analysed entity in the list: its latest run and how many it has. */
export interface RunGroup {
  outline: string
  latest:  RunSummary
  count:   number
}

/** `runs` is newest first, so the groups are too, by their latest run. */
export function groupRuns(runs: readonly RunSummary[]): RunGroup[] {
  const groups = new Map<string, RunGroup>()
  for (const run of runs) {
    const group = groups.get(run.outline)
    if (group) group.count++
    else groups.set(run.outline, { outline: run.outline, latest: run, count: 1 })
  }
  return [...groups.values()]
}

export const runCountLabel = (count: number): string => (count === 1 ? '1 kjøring' : `${count} kjøringer`)
