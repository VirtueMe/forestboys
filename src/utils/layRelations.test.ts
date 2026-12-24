import { describe, expect, it } from 'vitest'
import { layRelations } from './layRelations.ts'
import type { LinkChange } from './relationChanges.ts'
import type { RelationEntry } from '../components/relation/RelationStrategy.ts'

const entry = (targetSlug: string, more: Partial<RelationEntry> = {}): RelationEntry =>
  ({ targetSlug, targetName: targetSlug, startDate: null, endDate: null, sections: [], hasDescription: false, ...more })
const change = (targetSlug: string, more: Partial<LinkChange>): LinkChange =>
  ({ list: 'memberships', action: 'add', targetSlug, targetName: targetSlug, edgeId: null, fields: {}, ...more })

describe('layRelations', () => {
  it('adds, changes and removes by target, and leaves the other lists alone', () => {
    const out = layRelations([entry('a', { role: 'member' }), entry('b')], 'memberships', [
      change('a', { action: 'change', fields: { role: 'leader' } }),
      change('b', { action: 'remove' }),
      change('c', { fields: { startDate: '1944' } }),
      change('d', { list: 'attendances' }),
    ], [])
    expect(out.map(e => [e.targetSlug, e.role, e.startDate])).toEqual([['a', 'leader', null], ['c', undefined, '1944']])
  })

  it('tells links with an id apart, and a moved one takes its new target', () => {
    const out = layRelations([entry('x', { edgeId: '1' }), entry('x', { edgeId: '2' })], 'stays', [
      change('y', { list: 'stays', action: 'change', edgeId: '2' }),
    ], [])
    expect(out.map(e => [e.edgeId, e.targetSlug])).toEqual([['1', 'x'], ['2', 'y']])
  })

  it('lays a note on its link', () => {
    const section = { order: 1, content: '[]', citations: [], sourcedFrom: null }
    const out = layRelations([entry('a')], 'memberships', [], [{ list: 'memberships', key: 'a', sections: [section] }])
    expect(out[0]).toMatchObject({ sections: [section], hasDescription: true })
  })
})
