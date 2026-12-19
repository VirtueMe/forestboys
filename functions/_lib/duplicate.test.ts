import { describe, expect, it } from 'vitest'
import { copiedDescriptionId, copiedProps, copyName, isCopiedProp, nameProp, suggestSlug } from './duplicate.ts'

describe('what a copy takes from the original', () => {
  it('keeps the scalar values and drops identity, state, Sanity bookkeeping and claim provenance', () => {
    const props = {
      slug: 'berit', state: 'published', sanityId: 'abc', sanityUpdatedAt: 't', canonicalName: 'Berit', birthYear: 1910,
      birthYear_sourceRef: 'admin-edit', birthYear_state: 'verified', name_sha: 'x', description_graphSha: 'y',
      description_sanityUpdatedAt: 'z', originOutline: 'o', originSha: 's', home: 'Oslo', status: 'alive', serviceClass: 'A', nothing: null,
    }
    expect(copiedProps(props)).toEqual({ canonicalName: 'Berit', birthYear: 1910, home: 'Oslo', status: 'alive', serviceClass: 'A' })
  })

  it('a value called state or status is not provenance', () => {
    expect(isCopiedProp('status')).toBe(true)
    expect(isCopiedProp('state')).toBe(false)
    expect(isCopiedProp('type_state')).toBe(false)
  })
})

describe('the name and the slug of the copy', () => {
  it('adds the suffix once', () => {
    expect(copyName('AX 13')).toBe('AX 13 (kopi)')
    expect(copyName('AX 13 (kopi)')).toBe('AX 13 (kopi)')
  })
  it('derives the slug from the name, not from the original', () => {
    expect(suggestSlug('Håkon Ørn (kopi)')).toBe('hakon-orn-kopi')
    expect(suggestSlug('(((')).toBe('kopi')
  })
  it('events are named by their code name, the rest by canonicalName', () => {
    expect(nameProp('Operation')).toBe('codeName')
    expect(nameProp('Incident')).toBe('codeName')
    expect(nameProp('Person')).toBe('canonicalName')
  })
})

describe('description ids', () => {
  it('follow the new slug', () => {
    expect(copiedDescriptionId('desc:person:berit:2', 'berit', 'berit-kopi', 'person', 2)).toBe('desc:person:berit-kopi:2')
  })
  it('an id of another shape gets the standard one', () => {
    expect(copiedDescriptionId('desc:event:1234', 'berit', 'berit-kopi', 'event', 1)).toBe('desc:event:berit-kopi:1')
    expect(copiedDescriptionId(null, 'berit', 'berit-kopi', 'person', 3)).toBe('desc:person:berit-kopi:3')
  })
})
