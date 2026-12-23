import { describe, expect, it } from 'vitest'
import { snippetOf, termPattern } from './text-search.ts'

const finds = (term: string, text: string) => termPattern(term)!.test(text)

describe('termPattern', () => {
  it('does not care about dots, spaces or capitals between the parts', () => {
    for (const term of ['Avd.D', 'Avd D', 'AvdD', 'avd. d']) {
      for (const text of ['i Avd.D fra 1944', 'i Avd D.', 'AVD. D, Oslo', 'AvdD']) {
        expect(finds(term, text), `${term} in ${text}`).toBe(true)
      }
    }
  })

  it('takes a last part of one letter as a whole word', () => {
    expect(finds('Avd.D', 'sjef for avd den gang')).toBe(false)
    expect(finds('Avd', 'avdelingen')).toBe(true)
  })

  it('matches from the start of a word only', () => {
    expect(finds('Linge', 'for utviklingen')).toBe(false)
    expect(finds('Linge', 'Kyllingen')).toBe(false)
    expect(finds('Linge', 'Lingekompaniet')).toBe(true)
    expect(finds('Linge', 'Kompani-Linge')).toBe(true)
    expect(finds('linge', 'utviklingen i Kp Linge')).toBe(true)
    expect(finds('øy', 'Håøya')).toBe(false)
  })

  it('takes the characters of a term as they are', () => {
    expect(finds('(SOE)', 'en (SOE) agent')).toBe(true)
    expect(finds('a+b', 'aab')).toBe(false)
  })

  it('is null for a term with nothing in it', () => {
    expect(termPattern(' .- ')).toBeNull()
  })
})

describe('snippetOf', () => {
  it('cuts at whole words and keeps one line', () => {
    const text = `${'ord '.repeat(40)}var i\nAvd. D ${'mer '.repeat(40)}`
    const s = snippetOf(text, termPattern('Avd.D')!)!
    expect(s.match).toBe('Avd. D')
    expect(s.before.startsWith('…ord ')).toBe(true)
    expect(s.before.endsWith('var i ')).toBe(true)
    expect(s.after.endsWith('mer…')).toBe(true)
  })
})
