import { describe, expect, it } from 'vitest'
import { sha, type Doc } from './person-sync.ts'
import { LINK_KINDS, classifyLinks, sanityLinkSources, sanityValue, stampsFor, type GraphLinks } from './link-sync.ts'

const A = 'https://a.example/x', B = 'https://b.example/y'
const link = (url: string, title?: string) => ({ link: url, title })
const doc = (links: unknown[], at = '2026-10-04T14:13:19Z'): Doc => ({ _id: 't1', _updatedAt: at, links })
const node = (links: string[], stamp?: string): GraphLinks => ({ sanityId: 't1', slug: 't', links, stamp })

describe('values', () => {
  it('trims an address and keeps one entry per address, in any order', () => {
    expect(sanityValue(doc([link(` ${B}`), link(A), link(A)]))).toBe(`${A}\n${B}`)
  })

  it('makes the same Source for a padded address as for the trimmed one (#113)', () => {
    expect(sanityLinkSources(doc([link(` ${A}`, 'T')]))).toEqual(sanityLinkSources(doc([link(A, 'T')])))
  })

  it('stamps the hash of the set and the version it came from', () => {
    expect(stampsFor(doc([link(A)]))).toEqual({ links_sha: sha(A), links_sanityUpdatedAt: '2026-10-04T14:13:19Z' })
  })
})

describe('classifyLinks', () => {
  const stamp = stampsFor(doc([link(A)])).links_sha

  it('leaves out a node that holds Sanity\'s set and its stamp', () => {
    expect(classifyLinks(node([A], stamp), doc([link(A)]))).toBe('unchanged')
    expect(classifyLinks(node([A, B], stampsFor(doc([link(B), link(A)])).links_sha), doc([link(A), link(B)]))).toBe('unchanged')
  })

  it('moves only the stamp when the graph already holds the set', () => {
    expect(classifyLinks(node([A, B], stamp), doc([link(A), link(B)]))).toBe('already')
    expect(classifyLinks(node([]), doc([]))).toBe('already')
  })

  it('writes Sanity\'s set when the graph differs, a link added in the graph included', () => {
    expect(classifyLinks(node([A], stamp), doc([link(A), link(B)]))).toBe('clean')
    expect(classifyLinks(node([A, B], stamp), doc([link(A)]))).toBe('clean')
    expect(classifyLinks(node([B]), doc([link(A)]))).toBe('clean')
  })
})

describe('kinds', () => {
  it('has the graph label and Sanity type of each', () => {
    expect(Object.values(LINK_KINDS).map(k => [k.key, k.label, k.sanityType])).toEqual([
      ['transport', 'Transport', 'transport'], ['location', 'Location', 'location'], ['station', 'Station', 'station'],
      ['outline', 'Outline', 'outline'],
    ])
  })

  it('leaves the Linge members outline alone', () => {
    expect(LINK_KINDS.outline.skip?.has('917b8cb9-6a12-4a96-91eb-8444691d6797')).toBe(true)
  })
})
