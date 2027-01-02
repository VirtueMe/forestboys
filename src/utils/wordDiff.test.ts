import { describe, expect, it } from 'vitest'
import { wordDiff } from './wordDiff.ts'

const text = (parts: ReturnType<typeof wordDiff>, without: 'added' | 'removed') => parts.filter(p => p.kind !== without).map(p => p.text).join('')

describe('wordDiff', () => {
  it('marks the words put in and taken out, and gives both texts back', () => {
    const [before, after] = ['Han reiste til Oslo i mai.', 'Han reiste så til Bergen i mai.']
    const parts = wordDiff(before, after)
    expect([text(parts, 'added'), text(parts, 'removed')]).toEqual([before, after])
    expect(parts.filter(p => p.kind === 'removed').map(p => p.text)).toEqual(['Oslo'])
  })

  it('is one unchanged part for the same text, and nothing for two empty ones', () => {
    expect(wordDiff('a b', 'a b')).toEqual([{ kind: 'same', text: 'a b' }])
    expect(wordDiff('', '')).toEqual([])
  })

  it('shows a very long pair as one out and one in', () => {
    const long = 'ord '.repeat(2000)
    expect(wordDiff(long, `${long}nytt`).map(p => p.kind)).toEqual(['removed', 'added'])
  })
})
