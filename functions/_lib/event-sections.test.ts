import { describe, expect, it } from 'vitest'
import { validateSections } from './event-sections.ts'

const block = JSON.stringify([{ _type: 'block', children: [{ _type: 'span', text: 'x' }] }])
describe('validateSections', () => {
  it('accepts sections, fills defaults and sorts by order', () => {
    const r = validateSections([{ order: 2, content: block }, { order: 1, content: block, sourcedFromId: 's1', citations: [{ inline: true, sourceId: 'a' }] }])
    expect(r).toEqual({ sections: [
      { order: 1, content: block, citations: [{ inline: true, sourceId: 'a' }], sourcedFromId: 's1' },
      { order: 2, content: block, citations: [], sourcedFromId: null },
    ] })
  })

  it('accepts an empty list (removes the description)', () => {
    expect(validateSections([])).toEqual({ sections: [] })
  })

  it.each([
    ['not an array', 'x', /array/],
    ['a bad order', [{ order: 0, content: block }], /order/],
    ['a fractional order', [{ order: 1.5, content: block }], /order/],
    ['a repeated order', [{ order: 1, content: block }, { order: 1, content: block }], /twice/],
    ['content that is not a string', [{ order: 1, content: 3 }], /content/],
    ['content that is not JSON', [{ order: 1, content: '{nope' }], /JSON/],
    ['citations that are not a list', [{ order: 1, content: block, citations: 'a' }], /citations/],
    ['a citation without a source', [{ order: 1, content: block, citations: [{ inline: true, sourceId: '' }] }], /sourceId/],
    ['a citation without inline', [{ order: 1, content: block, citations: [{ sourceId: 'a' }] }], /inline/],
    ['a bad sourcedFromId', [{ order: 1, content: block, sourcedFromId: 7 }], /sourcedFromId/],
  ])('rejects %s', (_name, input, message) => {
    const r = validateSections(input)
    expect('error' in r && r.error).toMatch(message)
  })
})
