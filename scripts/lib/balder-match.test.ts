import { describe, expect, it } from 'vitest'
import {
  NO_DECISIONS, birthDate, birthDatesInText, confirmed, findCandidates, listRows, mergeDecisions, oneLetterApart,
  parseCsv, parseDecisions, readAnswers, readSheetPassengers, shortlist, toCsv, undecided, type ArchivePerson,
} from './balder-match.ts'

// Every passenger and person here is invented: the real ones are personal data and the repository is public.
const NOW = '2026-01-01T00:00:00Z'

const person = (slug: string, name: string, birthYear: number | null = null, text = ''): ArchivePerson => ({ slug, name, birthYear, text })
const passengers = readSheetPassengers([
  ['Bnr', 'Navn', 'Født'],
  ['1', 'ØVELSE , Test Prøve', '2/3-20'],
  ['2', 'PRØVESEN , Eksempel', '5.6.1918'],
  ['', 'Sum', ''],
])

describe('the sheet', () => {
  it('reads birth dates written as text, and skips rows that are no passenger', () => {
    expect(passengers).toEqual([
      { nr: 1, name: 'ØVELSE, Test Prøve', born: '1920-03-02' },
      { nr: 2, name: 'PRØVESEN, Eksempel', born: '1918-06-05' },
    ])
    expect(birthDate('-99')).toBeNull()
    expect(birthDate('2/13-20')).toBeNull()
  })
})

describe('what a text says', () => {
  it('finds a birth date after «født» or «f.»', () => {
    expect(birthDatesInText('Født 2. mars 1920 i Prøveby.')).toEqual(['1920-03-02'])
    expect(birthDatesInText('(f. 5/6-18)')).toEqual(['1918-06-05'])
    expect(birthDatesInText('Reiste 2. mars 1944. f. 1918.')).toEqual([])
  })

  it('knows names one letter apart', () => {
    expect(['ovelse', 'ovelsen', 'ovelst'].map(x => oneLetterApart('ovelse', x))).toEqual([false, true, true])
    expect(oneLetterApart('ovelse', 'ovlese')).toBe(false)
  })
})

describe('candidates', () => {
  const found = (...persons: ArchivePerson[]) => findCandidates(passengers, persons).map(c => `${c.nr}:${c.slug}`)

  it('needs the surname and the first given name, whatever the order and the spelling of ø', () => {
    expect(found(person('a', 'Test Ovelse'), person('b', 'Øvelse, Test'), person('c', 'Annen Øvelse'), person('d', 'Prøve Øvelse')))
      .toEqual(['1:a', '1:b'])
  })

  it('reads a name without a comma in both orders', () => {
    const bare = readSheetPassengers([['Bnr', 'Navn', 'Født'], ['3', 'ØVELSE TEST', ''], ['4', 'Prøve Eksempel', '']])
    expect(findCandidates(bare, [person('a', 'Test Øvelse'), person('b', 'Prøve Eksempel')]).map(c => `${c.nr}:${c.slug}`))
      .toEqual(['3:a', '4:b'])
  })

  it('takes a surname one letter off only when the year agrees too', () => {
    expect(found(person('a', 'Eksempel Prøvsen', 1918))).toEqual(['2:a'])
    expect(found(person('a', 'Eksempel Prøvsen', 1900))).toEqual([])
  })

  it('suggests on the passenger number in a text, and not on a trip number', () => {
    expect(found(person('a', 'Helt Annen', null, 'Kom med Balder nr. 2.'))).toEqual(['2:a'])
    expect(found(person('a', 'Helt Annen', null, 'Balder tur 2, og Balder nr. 25.'))).toEqual([])
  })

  it('knows what the birth data speaks against', () => {
    const against = (year: number | null, text = '') => findCandidates(passengers, [person('a', 'Test Øvelse', year, text)])[0].contradicted
    expect([against(null), against(1920), against(1921), against(1922)]).toEqual([false, false, false, true])
    // Another full date speaks against even when the year agrees; one wrong digit does not, whatever the year says.
    expect(against(1920, 'Født 9. mai 1920.')).toBe(true)
    expect(against(1920, 'Født 3. mars 1920.')).toBe(false)
    expect(against(1930, 'Født 2. mars 1930.')).toBe(false)
    // Only the year differs, but by two digits: another person's date.
    expect(against(null, 'Født 2. mars 1942.')).toBe(true)
  })

  it('puts the strongest first and says why', () => {
    const c = findCandidates(passengers, [
      person('a', 'Test Øvelse', 1921),
      person('b', 'Test Øvelse', null, 'Født 2. mars 1920.'),
      person('c', 'Test Øvelse', 1920),
    ])
    expect(c.map(x => x.slug)).toEqual(['b', 'c', 'a'])
    expect(c[0].why).toContain('samme fødselsdato i teksten')
    expect(c[2].why).toContain('fødselsåret skiller med ett år')
  })
})

describe('the shortlist', () => {
  const born = 'Født 2. mars 1920.'
  const short = (...persons: ArchivePerson[]) => shortlist(findCandidates(passengers, persons))
  const slugs = (list: { slug: string }[]) => list.map(c => c.slug)

  it('fills in «ja» for the same name and birth date, and hides the namesakes beside it', () => {
    const s = short(person('a', 'Test Øvelse', 1920, born), person('b', 'Test Øvelse'), person('c', 'Test Øvelse', 1900))
    expect([slugs(s.list), slugs(s.hidden), slugs(s.contradicted), [...s.prefill]]).toEqual([['a'], ['b'], ['c'], ['1|a']])
  })

  it('fills in nothing when two persons are perfect, or on a name and year alone', () => {
    const two = short(person('a', 'Test Øvelse', 1920, born), person('b', 'Test Øvelse', 1920, born))
    expect([slugs(two.list), two.prefill.size]).toEqual([['a', 'b'], 0])
    expect(short(person('a', 'Test Øvelse', 1920)).prefill.size).toBe(0)
  })

  it('brings the others back when the perfect one is answered «nei»', () => {
    const all = findCandidates(passengers, [person('a', 'Test Øvelse', 1920, born), person('b', 'Test Øvelse')])
    const { next } = mergeDecisions(NO_DECISIONS, [{ nr: 1, person: 'a', match: false }], NOW)
    expect(slugs(shortlist(undecided(all, next)).list)).toEqual(['b'])
  })
})

describe('answers', () => {
  const people = [person('a', 'Test Øvelse', 1920), person('b', 'Test Øvelse'), person('c', 'Eksempel Prøvesen')]
  const candidates = findCandidates(passengers, people)

  it('confirms nothing by itself', () => {
    expect(confirmed(NO_DECISIONS).size).toBe(0)
    expect(undecided(candidates, NO_DECISIONS)).toHaveLength(3)
  })

  it('does not ask again, and not about the others when one is «ja»', () => {
    const { next } = mergeDecisions(NO_DECISIONS, [{ nr: 1, person: 'a', match: true }, { nr: 2, person: 'c', match: false }], NOW)
    expect([...confirmed(next)]).toEqual([[1, 'a']])
    expect(undecided(candidates, next)).toEqual([])
    expect(mergeDecisions(next, [{ nr: 1, person: 'a', match: true }], NOW)).toMatchObject({ added: [], changed: [] })
    expect(mergeDecisions(next, [{ nr: 1, person: 'a', match: false }], NOW).changed).toHaveLength(1)
  })

  it('refuses two persons for a passenger, and two passengers for a person', () => {
    const two = mergeDecisions(NO_DECISIONS, [{ nr: 1, person: 'a', match: true }, { nr: 1, person: 'b', match: true }], NOW)
    expect(two.problems).toHaveLength(1)
    expect(two.next).toBe(NO_DECISIONS)
    expect(mergeDecisions(NO_DECISIONS, [{ nr: 1, person: 'a', match: true }, { nr: 2, person: 'a', match: true }], NOW).problems).toHaveLength(1)
  })

  it('reads the marks from the list, also after it is saved with commas', () => {
    const rows = listRows(candidates, passengers, people, 'https://archive.example', new Map([['1|a', 'Ja']]))
    expect(parseCsv(toCsv(rows))).toEqual(rows)
    expect(readAnswers(rows).answers).toEqual([{ nr: 1, person: 'a', match: true }])
    expect(readAnswers(parseCsv('avgjørelse,nr,person,hvorfor\nnei,1,b,"x, ""y"""\nkanskje,2,c,\n,2,d,\n'))).toMatchObject({
      answers: [{ nr: 1, person: 'b', match: false }],
      problems: ['Balder nr. 2: «kanskje» is neither «ja» nor «nei»'],
    })
  })

  it('does not take a stored file it does not understand', () => {
    expect(parseDecisions(null)).toBe(NO_DECISIONS)
    expect(() => parseDecisions('{"version":2,"decisions":[]}')).toThrow()
  })
})
