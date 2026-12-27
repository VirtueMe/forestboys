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
