import { describe, expect, it } from 'vitest'
import { classifyEvent, stampsFor, type GraphEvent } from './event-sync.ts'
import type { Doc } from './person-sync.ts'
import type { Lookups } from './event-rule.ts'
import { linkArchiveBlocks } from '../../src/utils/archiveRefs.ts'

const lookups = (): Lookups => ({
  Organization: new Map(), Unit: new Map(), Location: new Map(),
  Station: new Map(), Transport: new Map(), Person: new Map(),
})

const doc = (over: Record<string, unknown> = {}): Doc =>
  ({ _id: 'e1', _updatedAt: '2026-05-01', title: 'Landing', slug: { current: 'landing' }, date: '1944-01-01', ...over })

const graphEvent = (over: Partial<GraphEvent> = {}): GraphEvent => ({
  sanityId: 'e1', sanityUpdatedAt: '2026-04-01', label: 'Incident', slug: 'landing', name: 'Landing', date: '1944-01-01',
  organization: [], district: [], locationFrom: [], locationTo: [], stationFrom: [], stationTo: [],
  people: [], transport: [], images: [], links: [], description: [], stamps: {}, ...over,
})

const verdictOf = (v: { field: string; verdict: string }[], field: string) => v.find(x => x.field === field)?.verdict

describe('classifyEvent', () => {
  const l = lookups()
  const stamped = (over: Partial<GraphEvent> = {}) => graphEvent({ stamps: stampsFor(doc(), l), ...over })

  it('leaves out what the graph holds and has stamped', () => {
    expect(classifyEvent(stamped(), doc(), l)).toEqual([])
  })

  it('only stamps what the graph holds with no stamp', () => {
    expect(classifyEvent(graphEvent(), doc(), l).every(v => v.verdict === 'already')).toBe(true)
  })

  it('writes Sanity\'s value when the graph differs, whether or not Sanity changed (#422)', () => {
    expect(verdictOf(classifyEvent(stamped(), doc({ title: 'Landing at dawn' }), l), 'title')).toBe('clean')
    expect(verdictOf(classifyEvent(stamped({ name: 'Landing (edited)' }), doc(), l), 'title')).toBe('clean')
    expect(verdictOf(classifyEvent(graphEvent({ name: 'Landing (edited)' }), doc(), l), 'title')).toBe('clean')
  })

  it('removes a participant, a transport and a link added in the graph', () => {
    const v = classifyEvent(stamped({ people: ['graph:ola'], transport: ['graph:boat'], links: ['https://a.example'] }), doc(), l)
    expect(v.map(x => x.field).sort()).toEqual(['links', 'people', 'transport'])
  })

  it('reads an empty description list in Sanity as no text', () => {
    expect(classifyEvent(stamped(), doc({ description: [] }), l)).toEqual([])
  })
})

describe('classifyEvent with archive references in the description (#106)', () => {
  const l = lookups()
  const raw = [{ _key: 'b1', _type: 'block', markDefs: [], children: [{ _key: 's1', _type: 'span', marks: [], text: 'Se AIR-27-1068-2 p13' }] }]
  const linked = linkArchiveBlocks(raw)
  const graphWith = (description: unknown) => graphEvent({ description: [JSON.stringify(description)], stamps: stampsFor(doc({ description: raw }), l) })

  it('writes the links into a graph that lacks them', () => {
    expect(verdictOf(classifyEvent(graphWith(raw), doc({ description: raw }), l), 'description')).toBe('clean')
  })

  it('leaves a graph that holds the links alone', () => {
    expect(classifyEvent(graphWith(linked), doc({ description: raw }), l)).toEqual([])
  })
})

describe('classifyEvent with a table block in the description (#260)', () => {
  const l = lookups()
  const table = { _key: 't', _type: 'block', style: 'normal', markDefs: [], children: [{ _key: 's', _type: 'span', marks: [], text: '1.\tOne' }] }
  const marked = [{ ...table, style: 'preformatted' }]

  it('takes a migrated description as the import', () => {
    const stamps = stampsFor(doc({ description: [table] }), l)
    const g = graphEvent({ description: [JSON.stringify(marked)], stamps })
    expect(classifyEvent(g, doc({ description: [table] }), l)).toEqual([])
  })
})

describe('a description split into sections (#259)', () => {
  const l = lookups()
  const block = (key: string, text: string) => ({ _key: key, _type: 'block', markDefs: [], children: [{ _key: `${key}s`, _type: 'span', marks: [], text }] })
  const raw = [block('a', 'The first part.'), block('b', 'The second part.')]
  const stamps = stampsFor(doc({ description: raw }), l)
  const sections = raw.map(b => JSON.stringify([b]))

  it('is left alone while the sections together are Sanity\'s text', () => {
    expect(classifyEvent(graphEvent({ description: sections, stamps }), doc({ description: raw }), l)).toEqual([])
  })

  it('is rewritten when they are not', () => {
    const g = graphEvent({ description: sections.slice(0, 1), stamps })
    expect(verdictOf(classifyEvent(g, doc({ description: raw }), l), 'description')).toBe('clean')
  })
})

describe('order, captions and unreadable text', () => {
  const l = lookups()
  l.Person.set('p1', 'ola').set('p2', 'kari')
  const two = doc({ people: [{ _ref: 'p1' }, { _ref: 'p2' }] })
  const stamped = (over: Partial<GraphEvent>) => graphEvent({ stamps: stampsFor(two, l), ...over })

  it('compares people in order', () => {
    expect(classifyEvent(stamped({ people: ['p1', 'p2'] }), two, l)).toEqual([])
    expect(verdictOf(classifyEvent(stamped({ people: ['p2', 'p1'] }), two, l), 'people')).toBe('clean')
  })

  it('compares photo captions', () => {
    const d = doc({ gallery: [{ asset: { _ref: `image-${'a'.repeat(40)}-10x10-png` }, caption: 'Båten' }] })
    const g = (caption: string) => graphEvent({ images: [`${'a'.repeat(40)}-10x10.png|${caption}`], stamps: stampsFor(d, l) })
    expect(classifyEvent(g('Båten'), d, l)).toEqual([])
    expect(verdictOf(classifyEvent(g('Endret'), d, l), 'gallery')).toBe('clean')
  })

  it('takes a section that is not JSON as a difference, not a crash', () => {
    const d = doc({ description: [{ _key: 'b', _type: 'block', markDefs: [], children: [{ _key: 's', _type: 'span', marks: [], text: 'x' }] }] })
    expect(verdictOf(classifyEvent(graphEvent({ description: ['not json'] }), d, l), 'description')).toBe('clean')
  })
})
