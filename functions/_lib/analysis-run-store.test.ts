import { describe, expect, it } from 'vitest'
import { listRuns, writeRun } from './analysis-run-store.ts'
import type { RunRecord } from './analysis-run.ts'
import { memoryR2 } from './memory-r2.ts'

const run = (outline: string, startedAt: string, rest: Partial<RunRecord> = {}): RunRecord => ({
  runId: `run:${outline}:${startedAt}`, status: 'succeeded', error: null,
  document: { kind: 'Outline', id: outline, rev: 'abc' }, model: { requested: 'model-a', used: [] },
  prompt: { file: 'f', sha: 's', requestHash: 'h', text: 'long' }, modelVersion: null, context: null, output: null,
  usage: null, costUsd: null, startedAt, finishedAt: startedAt, issueNumber: null, actionsRunUrl: null, ...rest,
})

describe('the list of analysis runs', () => {
  it('is newest first, whatever the outline is called', async () => {
    const bucket = memoryR2() as unknown as R2Bucket
    await writeRun(bucket, run('a', '2026-12-01T10:00:00Z'))
    await writeRun(bucket, run('b', '2026-11-01T10:00:00Z'))
    await writeRun(bucket, run('c', '2026-12-02T10:00:00Z'))
    expect((await listRuns(bucket)).map(r => r.outline)).toEqual(['c', 'a', 'b'])
  })

  it('lists one outline, and not one whose name only starts the same', async () => {
    const bucket = memoryR2() as unknown as R2Bucket
    await writeRun(bucket, run('a', '2026-12-01T10:00:00Z'))
    await writeRun(bucket, run('a-b', '2026-12-02T10:00:00Z'))
    expect((await listRuns(bucket, 'a')).map(r => r.outline)).toEqual(['a'])
  })

  it('puts the runs from before a rename under the present name', async () => {
    const bucket = memoryR2() as unknown as R2Bucket
    await writeRun(bucket, run('old', '2026-12-01T10:00:00Z'))
    await writeRun(bucket, run('new', '2026-12-02T10:00:00Z'))
    await writeRun(bucket, run('other', '2026-12-03T10:00:00Z'))
    const renamed = new Map([['old', 'new']])
    expect((await listRuns(bucket, undefined, renamed)).map(r => r.outline)).toEqual(['other', 'new', 'new'])
    expect((await listRuns(bucket, 'new', renamed)).map(r => r.runId)).toEqual(['run:new:2026-12-02T10:00:00Z', 'run:old:2026-12-01T10:00:00Z'])
  })

  it('adds up fresh and cached input, and shows the model asked for when none reported', async () => {
    const bucket = memoryR2() as unknown as R2Bucket
    await writeRun(bucket, run('a', '2026-12-01T10:00:00Z', { usage: { input_tokens: 2, cache_creation_input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 } }))
    expect((await listRuns(bucket))[0]).toMatchObject({ inputTokens: 17, outputTokens: 7, model: 'model-a' })
  })
})
