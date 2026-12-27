import { describe, expect, it } from 'vitest'
import { groupRuns, runCountLabel, type RunSummary } from './analysisRun.ts'

const run = (outline: string, startedAt: string) => ({ runId: `run:${outline}:${startedAt}`, outline, startedAt }) as RunSummary

describe('the grouped list of runs', () => {
  it('has one row per entity, with its latest run and its count, newest first', () => {
    const groups = groupRuns([run('b', '3'), run('a', '2'), run('b', '1')])
    expect(groups.map(g => [g.outline, g.latest.startedAt, g.count])).toEqual([['b', '3', 2], ['a', '2', 1]])
  })

  it('counts in Norwegian', () => {
    expect([runCountLabel(1), runCountLabel(3)]).toEqual(['1 kjøring', '3 kjøringer'])
  })
})
