import { describe, expect, it } from 'vitest'
import { contentToIds, pageIndex, referredKeys, toIds, toSlugs } from './workingRefs.ts'
import type { BundleOp } from '../../functions/_lib/bundle-validate.ts'

const uid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
const ola  = { label: 'Person',    slug: 'ola',  id: uid(1) }
const kari = { label: 'Person',    slug: 'kari', id: uid(2) }
const raid = { label: 'Operation', slug: 'raid', id: uid(3) }
const ix = pageIndex([ola, kari, raid], [{ route: '/person/', slug: 'kari-old', id: kari.id }])

const block = (...hrefs: string[]) => JSON.stringify([{
  _type: 'block', _key: 'b',
  markDefs: hrefs.map((href, i) => ({ _key: `m${i}`, _type: 'link', href })),
  children: hrefs.map((_, i) => ({ _type: 'span', _key: `s${i}`, text: 'x', marks: [`m${i}`] })),
}])
const person = (slug: string) => JSON.stringify([{
  _type: 'block', _key: 'b', markDefs: [{ _key: 'm', _type: 'person', slug }], children: [{ _type: 'span', _key: 's', text: 'Kari', marks: ['m'] }],
}])
const edge = (to: string): BundleOp => ({ op: 'add-edge', type: 'PARTICIPATED_IN', from: 'Person:ola', to })

describe('working copy references', () => {
  it('stores the ends of an edge by id, and gives them back by slug', () => {
    const saved = toIds([edge('Operation:raid')], ix)
    expect(saved).toEqual({ value: [{ ...edge(''), from: `Person:${ola.id}`, to: `Operation:${raid.id}` }], missing: [] })
    expect(toSlugs(saved.value, ix)).toEqual({ value: [edge('Operation:raid')], missing: [] })
  })

  it('publishes with the slug and kind the page has now', () => {
    const saved = toIds([edge('Operation:raid')], ix).value
    const later = pageIndex([ola, { label: 'Incident', slug: 'raid-2', id: raid.id }])
    expect(toSlugs(saved, later).value).toEqual([edge('Incident:raid-2')])
  })

  it('leaves what is not a page as it is', () => {
    const ops: BundleOp[] = [{ op: 'add-edge', type: 'RANK', from: 'Person:ola', to: 'Rank:menig' }, { op: 'add-edge', type: 'CITES', from: 'Person:ola', to: 'Source:img:1' }]
    const saved = toIds(ops, ix)
    expect(saved.missing).toEqual([])
    expect(saved.value.map(o => o.op === 'add-edge' && o.to)).toEqual(['Rank:menig', 'Source:img:1'])
  })

  it('reports an edge end that names no page', () => {
    expect(toIds([edge('Operation:none')], ix).missing).toEqual(['Operation:none'])
    expect(toSlugs(toIds([edge('Operation:raid')], ix).value, pageIndex([ola])).missing).toEqual([`Operation:${raid.id}`])
  })

  it('drops the removal of a link to a page that is gone', () => {
    const saved = toIds([{ ...edge('Operation:raid'), op: 'remove-edge' } as BundleOp], ix).value
    expect(toSlugs(saved, pageIndex([ola]))).toEqual({ value: [], missing: [] })
  })

  it('stores links and person marks by id, an old address too', () => {
    expect(contentToIds(block('/person/kari-old', 'raid', 'https://example.org/x'), ix))
      .toBe(block(`/person/${kari.id}`, `/events/${raid.id}`, 'https://example.org/x'))
    expect(contentToIds(person('kari'), ix)).toBe(person(kari.id))
  })

  it('keeps a link that leads nowhere, but reports one whose page is gone since', () => {
    const op = (content: string): BundleOp => ({ op: 'set-description', order: 1, expectedSha: '', content })
    const saved = toIds([op(block('/person/nobody'))], ix)
    expect(saved).toEqual({ value: [op(block('/person/nobody'))], missing: [] })
    expect(toSlugs(saved.value, ix).missing).toEqual([])
    expect(toSlugs(toIds([op(block('/person/kari'))], ix).value, pageIndex([ola])).missing).toEqual([`/person/${kari.id}`])
  })

  it('names what has to be read', () => {
    expect(referredKeys([edge('Operation:raid')], [person('kari')]).sort()).toEqual(['kari', 'ola', 'raid'])
  })

  it('refuses an op a working copy does not hold', () => {
    expect(() => toIds([{ op: 'delete-entity' }], ix)).toThrow('delete-entity')
  })
})
