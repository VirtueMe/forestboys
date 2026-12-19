import { describe, expect, it } from 'vitest'
import { applyDraftFilter } from './draftFilter.ts'

const rows = [{ n: 1, state: 'draft' as const }, { n: 2, state: 'published' as const }, { n: 3 }]

describe('applyDraftFilter', () => {
  it('all keeps every row', () => expect(applyDraftFilter(rows, 'all')).toHaveLength(3))
  it('draft keeps only the drafts', () => expect(applyDraftFilter(rows, 'draft').map(r => r.n)).toEqual([1]))
  it('published keeps the published, and a row without state', () => expect(applyDraftFilter(rows, 'published').map(r => r.n)).toEqual([2, 3]))
})
