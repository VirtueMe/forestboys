import { describe, expect, it } from 'vitest'
import {
  CAP_ROWS, capNamedRows, describeNamed, namedRequestKey, recordedKey, stableStringify,
} from './replay-key.ts'

describe('stableStringify', () => {
  it('gives equal text for equal values, whatever the order of the keys, at any depth', () => {
    expect(stableStringify({ b: 1, a: { d: [1, { z: 1, y: 2 }], c: null } })).toBe(stableStringify({ a: { c: null, d: [1, { y: 2, z: 1 }] }, b: 1 }))
  })
  it('keeps the order of arrays, which matters', () => {
    expect(stableStringify([1, 2])).not.toBe(stableStringify([2, 1]))
  })
  it('writes undefined as null instead of failing', () => {
    expect(stableStringify(undefined)).toBe('null')
    expect(stableStringify({ a: 1 })).toBe('{"a":1}')
  })
})

describe('named queries (#377)', () => {
  it('are found by name and parameters, whatever the order of the keys', () => {
    expect(namedRequestKey('source.byId', { id: 'a', n: 1 })).toBe(namedRequestKey('source.byId', { n: 1, id: 'a' }))
    expect(namedRequestKey('source.byId', { id: 'a' })).not.toBe(namedRequestKey('source.byId', { id: 'b' }))
    expect(namedRequestKey('source.byId', { id: 'a' })).not.toBe(namedRequestKey('article.bySlug', { id: 'a' }))
    expect(namedRequestKey('source.byId')).toBe(namedRequestKey('source.byId', {}))
  })

  it('recordedKey is the key of the recorded name and parameters', () => {
    expect(recordedKey({ name: 'source.byId', params: { id: 'a' }, rows: [] })).toBe(namedRequestKey('source.byId', { id: 'a' }))
  })

  it('describeNamed shows the name and the parameters', () => {
    expect(describeNamed('source.byId', { id: 'a' })).toBe('source.byId  {"id":"a"}')
  })
})

describe('capNamedRows', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ slug: `row-${String(i).padStart(4, '0')}` }))

  it('cuts a registry-wide query (no parameters) to its first rows and says how many there were', () => {
    const r = capNamedRows('person.all', {}, rows(4000))
    expect(r.name).toBe('person.all')
    expect(r.rows).toHaveLength(CAP_ROWS)
    expect(r.truncatedFrom).toBe(4000)
  })

  it('leaves a short registry query alone, and does not claim a cut', () => {
    const r = capNamedRows('person.all', {}, rows(CAP_ROWS))
    expect(r.rows).toHaveLength(CAP_ROWS)
    expect('truncatedFrom' in r).toBe(false)
  })

  it('never cuts a query that has parameters: it is about the page', () => {
    const r = capNamedRows('person.byId', { id: 'a' }, rows(500))
    expect(r.rows).toHaveLength(500)
    expect('truncatedFrom' in r).toBe(false)
  })

  it('keeps the same rows however the graph happened to order them, so a recording does not change by itself', () => {
    const forwards = rows(300)
    const shuffled = [...forwards].sort((a, b) => (a.slug.charCodeAt(5) * 7 + a.slug.length) - (b.slug.charCodeAt(5) * 7 + b.slug.length) || (a.slug < b.slug ? 1 : -1))
    expect(capNamedRows('q', {}, shuffled).rows).toEqual(capNamedRows('q', {}, forwards).rows)
  })

  it('also keeps the rows that mention the page itself, wherever they were, so the page can find itself', () => {
    const r = capNamedRows('q', {}, rows(300), 'row-0250')
    expect(r.rows).toHaveLength(CAP_ROWS + 1)
    expect(r.rows).toContainEqual({ slug: 'row-0250' })
  })
})
