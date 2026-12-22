import { describe, expect, it } from 'vitest'
import { hasSourcePage, referrerPath, sourcePagePath } from './sourcePath.ts'

describe('sourcePath', () => {
  it('gives every Source but a photograph a page', () => {
    expect(hasSourcePage('archive')).toBe(true)
    expect(hasSourcePage(null)).toBe(true)
    expect(hasSourcePage('photograph')).toBe(false)
  })

  it('encodes an id that is not a slug', () => {
    expect(sourcePagePath('a b/c')).toBe('/source/a%20b%2Fc')
  })

  it('links a citing page, a Unit at /district, and nothing for a kind without a page', () => {
    expect(referrerPath({ kind: 'Operation', key: 'am-064' })).toBe('/events/am-064')
    expect(referrerPath({ kind: 'Unit', key: 'd-13' })).toBe('/district/d-13')
    expect(referrerPath({ kind: 'Article', key: 'x' })).toBeNull()
  })
})
