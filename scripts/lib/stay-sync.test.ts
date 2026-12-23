import { describe, expect, it } from 'vitest'
import { planStays, type GraphStays, type SanityPlace } from './stay-sync.ts'

const graph = (stays: GraphStays['stays'] = []): GraphStays => ({
  people: new Set(['ann', 'bo']),
  places: new Map([
    ['school', { slug: 'sts-1', category: null, type: 'SOE Training School' }],
    ['base',   { slug: 'base', category: 'base', type: null }],
  ]),
  stays,
})
const sanityPeople = new Set(['ann', 'bo', 'new'])
const plan = (docs: SanityPlace[], g = graph()) => planStays('station', docs, sanityPeople, g, new Set(), () => 'id')

describe('planStays', () => {
  it('links a person Sanity lists and the graph does not, with the default role', () => {
    const p = plan([{ _id: 'school', people: ['ann'] }, { _id: 'base', people: ['ann'] }])
    expect(p.create.map(c => [c.placeId, c.role, c.sourceRef])).toEqual([
      ['school', 'training', 'sanity-migration:school:ann'],
      ['base', 'stationed', 'sanity-migration:base:ann'],
    ])
    expect(p.remove).toEqual([])
  })

  it('makes one link for a person listed twice, and none for a pair that has stays', () => {
    const g = graph([{ id: 's1', personId: 'bo', placeId: 'base' }, { id: 's2', personId: 'bo', placeId: 'base' }])
    const p = plan([{ _id: 'base', people: ['ann', 'ann', 'bo', null] }], g)
    expect(p.create.map(c => c.personId)).toEqual(['ann'])
    expect(p.remove).toEqual([])
  })

  it('removes every stay of a pair Sanity no longer lists, also when the list is emptied', () => {
    const g = graph([{ id: 's1', personId: 'bo', placeId: 'base' }, { id: 's2', personId: 'bo', placeId: 'base' }])
    expect(plan([{ _id: 'base', people: null }], g).remove.map(s => s.id)).toEqual(['s1', 's2'])
  })

  it('keeps a link whose person or place has no Sanity document', () => {
    const g = graph([{ id: 's1', personId: 'gone', placeId: 'base' }, { id: 's2', personId: 'ann', placeId: 'gone-place' }])
    expect(plan([{ _id: 'base', people: [] }], g).remove).toEqual([])
  })

  it('counts, and does not report, what was deleted in the app', () => {
    const p = planStays('station', [{ _id: 'base', people: ['new'] }, { _id: 'binned', people: ['ann'] }], sanityPeople, graph(), new Set(['new', 'binned']))
    expect([p.create, p.unresolved, p.trashed]).toEqual([[], [], 2])
  })

  it('lists what the graph cannot take', () => {
    const p = plan([{ _id: 'base', people: ['new'] }, { _id: 'unknown', people: ['ann'] }])
    expect(p.create).toEqual([])
    expect(p.unresolved).toEqual(['person new at station base', 'person ann at station unknown'])
  })
})
