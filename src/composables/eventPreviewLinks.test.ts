import { describe, expect, it } from 'vitest'
import {
  emptyEventLinks, linkedRefs, mergeEventLinks,
  type EventLinks, type EventLinkSlot, type PreviewBundleEntry,
} from './eventPreviewLinks.ts'
import type { RelationEntry } from '@/components/relation/RelationStrategy.ts'
import type { BundleOp, EntityStatus } from './useProposalBundle.ts'

const TRIP = 'Operation:tur-1'
const BUNDLE = 'bundle:test:2026-11-29T00:00:00Z'

const entry = (entityId: string, ops: BundleOp[], status: EntityStatus = 'pending'): PreviewBundleEntry =>
  ({ status, payload: { entityId, ops, derivedFrom: { source: { site: 'https://a.example', path: '/x' } }, source: 's', generatedAt: 'now' } })

const row = (slug: string): RelationEntry =>
  ({ targetSlug: slug, targetName: slug, startDate: null, endDate: null, sections: [], hasDescription: false })

const add = (type: string, from: string, to: string, props?: Record<string, unknown>): BundleOp => ({ op: 'add-edge', type, from, to, props })
const remove = (type: string, from: string, to: string): BundleOp => ({ op: 'remove-edge', type, from, to })
const create = (kind: string, slug: string, props: Record<string, unknown>, edges: { type: string; to: string; props?: Record<string, unknown> }[] = []): BundleOp =>
  ({ op: 'create-entity', kind, slug, props, edges })

function merge(entries: PreviewBundleEntry[], opts: { entityId?: string; live?: Partial<EventLinks>; graph?: Record<string, string> } = {}) {
  return mergeEventLinks({
    entityId: opts.entityId ?? TRIP, bundleId: BUNDLE,
    live: { ...emptyEventLinks(), ...opts.live },
    entries,
    graphNames: new Map(Object.entries(opts.graph ?? {})),
  })
}

/** [event kind, edge type, from, to, slot] — `E` is the previewed event. */
const CASES: [string, string, string, string, EventLinkSlot, Record<string, unknown>?][] = [
  ['Operation', 'FROM',            'E', 'Location:a',     'fromLocation'],
  ['Operation', 'TO',              'E', 'Location:a',     'toLocation'],
  ['Incident',  'AT',              'E', 'Location:a',     'atLocation'],
  ['Operation', 'FROM_STATION',    'E', 'Station:a',      'fromStation'],
  ['Operation', 'TO_STATION',      'E', 'Station:a',      'toStation'],
  ['Incident',  'AT_STATION',      'E', 'Station:a',      'atStation'],
  ['Operation', 'USED',            'E', 'Transport:a',    'transport'],
  ['Operation', 'ORCHESTRATED_BY', 'E', 'Organization:a', 'org'],
  ['Operation', 'IN_DISTRICT',     'E', 'Unit:a',         'district'],
  ['Operation', 'PARTICIPATED_IN', 'Unit:a',   'E',       'unit'],
  ['Operation', 'PARTICIPATED_IN', 'Person:a', 'E',       'person'],
  ['Incident',  'INVOLVED_IN',     'Person:a', 'E',       'person'],
  ['Operation', 'RELATED_TO',      'Operation:a', 'E',    'parent',       { kind: 'contains' }],
  ['Operation', 'RELATED_TO',      'E', 'Operation:a',    'subOperation', { kind: 'contains' }],
  ['Operation', 'RELATED_TO',      'E', 'Incident:a',     'subIncident',  { kind: 'contains' }],
  ['Operation', 'USED',            'E', 'EquipmentType:a', 'other'],
]

describe('mergeEventLinks', () => {
  describe.each(CASES)('%s %s %s → %s', (kind, type, from, to, slot, props) => {
    const id    = `${kind}:tur-1`
    const ends  = { from: from === 'E' ? id : from, to: to === 'E' ? id : to }
    const other = from === 'E' ? ends.to : ends.from

    it('shows a proposed link on an existing event', () => {
      const links = merge([entry(ends.from, [add(type, ends.from, ends.to, props)])], { entityId: id, graph: { [other]: 'Navn' } })
      expect(links[slot]).toMatchObject([{ targetSlug: 'a', targetName: 'Navn', pendingFromBundle: BUNDLE, targetState: null }])
    })

    it('shows it for a link carried by a create-entity', () => {
      const [fromKind, fromSlug] = ends.from.split(':')
      const links = merge([entry(ends.from, [create(fromKind, fromSlug, {}, [{ type, to: ends.to, props }])])], { entityId: id, graph: { [other]: 'Navn' } })
      expect(links[slot]).toMatchObject([{ targetSlug: 'a', pendingFromBundle: BUNDLE }])
    })

    it('marks a removal', () => {
      const live = slot === 'other' ? {} : { [slot]: [row('a')] }
      const links = merge([entry(ends.from, [remove(type, ends.from, ends.to)])], { entityId: id, live })
      expect(links[slot]).toMatchObject([{ targetSlug: 'a', pendingRemoval: true }])
    })
  })

  it('swaps an aircraft: the old one marked, the new one proposed, the live list untouched', () => {
    const live = [row('placeholder')]
    const links = merge(
      [entry(TRIP, [remove('USED', TRIP, 'Transport:placeholder'), add('USED', TRIP, 'Transport:nc1')])],
      { live: { transport: live }, graph: { 'Transport:nc1': 'NC1' } },
    )
    expect(links.transport.map(e => [e.targetSlug, !!e.pendingRemoval, !!e.pendingFromBundle]))
      .toEqual([['placeholder', true, false], ['nc1', false, true]])
    expect(live).toEqual([row('placeholder')])
  })

  it.each([
    ['transport', 'USED', 'Transport:nc1'],
    ['other', 'USED', 'EquipmentType:radio'],
  ] as const)('shows a %s link that is removed and added again as staying', (slot, type, to) => {
    const live = slot === 'other' ? {} : { [slot]: [row('nc1')] }
    const links = merge([entry(TRIP, [remove(type, TRIP, to), add(type, TRIP, to, { order: 1 })])], { live, graph: { [to]: 'Navn' } })
    expect(links[slot]).toHaveLength(1)
    expect(links[slot][0]).toMatchObject({ pendingFromBundle: BUNDLE })
    expect(links[slot][0].pendingRemoval).toBeUndefined()
  })

  it('names a target the bundle creates, and says so', () => {
    const links = merge([
      entry(TRIP, [add('USED', TRIP, 'Transport:nc1')]),
      entry('Transport:nc1', [create('Transport', 'nc1', { canonicalName: 'Dakota NC1' })]),
    ])
    expect(links.transport).toMatchObject([{ targetName: 'Dakota NC1', targetState: 'new' }])
  })

  it('marks a target that is neither in the graph nor in the bundle', () => {
    const links = merge([entry(TRIP, [add('TO_STATION', TRIP, 'Station:nowhere')])])
    expect(links.toStation).toMatchObject([{ targetName: 'nowhere', targetState: 'missing' }])
  })

  it('does not count a creation that was denied', () => {
    const links = merge([
      entry(TRIP, [add('USED', TRIP, 'Transport:nc1')]),
      entry('Transport:nc1', [create('Transport', 'nc1', {})], 'denied'),
    ])
    expect(links.transport).toMatchObject([{ targetState: 'missing' }])
  })

  it('reads links held in other entries, unless they are no longer pending', () => {
    const parent = 'Operation:etappe-1'
    const others = (status: EntityStatus) => [
      entry(TRIP, []),
      entry(parent, [add('RELATED_TO', parent, TRIP, { kind: 'contains' })], status),
    ]
    expect(merge(others('pending'), { graph: { [parent]: 'Etappe 1' } }).parent).toHaveLength(1)
    expect(merge(others('denied')).parent).toHaveLength(0)
  })

  it('does not double a link that is already there', () => {
    const links = merge([entry(TRIP, [add('USED', TRIP, 'Transport:nc1')])], { live: { transport: [row('nc1')] } })
    expect(links.transport).toEqual([row('nc1')])
  })

  it('puts proposed aircraft where their order says', () => {
    const links = merge(
      [entry(TRIP, [add('USED', TRIP, 'Transport:b', { order: 2 }), add('USED', TRIP, 'Transport:a', { order: 1 })])],
      { live: { transport: [row('c')] } },
    )
    expect(links.transport.map(e => e.targetSlug)).toEqual(['a', 'b', 'c'])
  })

  it('leaves out edges that do not touch the event', () => {
    const entries = [entry('Operation:other', [add('USED', 'Operation:other', 'Transport:a')])]
    expect(linkedRefs(entries, TRIP)).toEqual([])
    expect(merge(entries)).toEqual(emptyEventLinks())
  })
})
