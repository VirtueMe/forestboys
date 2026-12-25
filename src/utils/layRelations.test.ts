import { describe, expect, it } from 'vitest'
import { layMembers, layRelations } from './layRelations.ts'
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

describe('layMembers', () => {
  const member = (slug: string, role: string | null = null) =>
    ({ slug, name: slug, rank: 'Sjt', status: null, role, description: null, sourceRefs: null, startDate: null, endDate: null })

  it('applies what the own links changed, keeps a sub-unit\'s members, and puts own members in the new order', () => {
    const published = [entry('a'), entry('b'), entry('c')]
    const laid = layRelations(published, 'members', [
      change('b', { list: 'members', action: 'remove' }),
      change('c', { list: 'members', action: 'change', fields: { role: 'leader' } }),
      change('d', { list: 'members' }),
    ], [], ['d', 'c', 'a'])
    const out = layMembers([member('a', 'member'), member('b'), member('c'), member('sub')], published, laid, ['d', 'c', 'a'])
    expect(out.map(m => [m.slug, m.role, m.rank])).toEqual([['d', null, null], ['c', 'leader', 'Sjt'], ['a', 'member', 'Sjt'], ['sub', null, 'Sjt']])
  })

  it('leaves the list as the page had it when nothing was changed', () => {
    const published = [entry('a')]
    const members = [member('a', 'member'), member('sub')]
    expect(layMembers(members, published, layRelations(published, 'members', [], []))).toEqual(members)
  })
})
