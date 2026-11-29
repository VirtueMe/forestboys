/**
 * Which registered persons may be Balder passengers (#470): the candidates, the list a person decides on, and the
 * decisions kept between runs.
 *
 * Nothing here confirms a match. A passenger is linked only where somebody has answered «ja» for that passenger and
 * that person; a name and a birth year that agree are still only a suggestion.
 *
 * Pure: the sheet and the persons are given. The list holds names and birth dates and is never committed.
 */

import { tidyName } from './balder.ts'
import { excelDate } from './xlsx.ts'

export interface SheetPassenger {
  nr:       number
  name:     string
  /** `YYYY-MM-DD`, or null when the sheet has no readable date. */
  born:     string | null
}

export interface ArchivePerson {
  slug:      string
  name:      string
  birthYear: number | null
  /** The person's descriptions as plain text. */
  text:      string
}

export interface Candidate {
  nr:     number
  slug:   string
  /** Why it is suggested, strongest first. In Norwegian: it is read by whoever decides. */
  why:    string[]
  /** Lower is stronger. */
  rank:   number
  /** Full birth dates found in the person's text, `YYYY-MM-DD`. */
  datesInText: string[]
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`

/** A birth date as the sheet writes it: a date cell, or `d/m-yy` as text. */
export function birthDate(raw: string): string | null {
  const m = clean(raw).match(/^(\d{1,2})[/.](\d{1,2})[-–/. ]+(\d{2}|\d{4})$/)
  if (m) {
    const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])]
    return day >= 1 && day <= 31 && month >= 1 && month <= 12 ? iso(year < 100 ? 1900 + year : year, month, day) : null
  }
  return excelDate(clean(raw))
}

export function readSheetPassengers(rows: string[][]): SheetPassenger[] {
  const [head, ...body] = rows
  const at = (name: string) => {
    const i = head.map(clean).indexOf(name)
    if (i < 0) throw new Error(`the passenger sheet has no column «${name}»`)
    return i
  }
  const [nr, name, born] = [at('Bnr'), at('Navn'), at('Født')]
  return body
    .map(r => ({ nr: Number(clean(r[nr])), name: tidyName(r[name] ?? ''), born: birthDate(r[born] ?? '') }))
    .filter(p => Number.isInteger(p.nr) && p.nr > 0 && p.name)
}

/* ───────────────────────── names ───────────────────────── */

/** Lower case, without accents and punctuation, and the Norwegian letters in one spelling. */
export const fold = (s: string) => s.toLowerCase()
  .replace(/å/g, 'aa').replace(/[øö]/g, 'o').replace(/[æä]/g, 'ae')
  .normalize('NFD').replace(/\p{M}/gu, '')
  .replace(/[^a-z]+/g, ' ').trim()

const words = (s: string) => fold(s).split(' ').filter(Boolean)

/** «SURNAME, Given» or «Given Surname» as the words of both parts. */
function nameParts(name: string, surnameWords = 1): { given: string[]; surname: string[] } {
  const comma = name.indexOf(',')
  if (comma >= 0) return { surname: words(name.slice(0, comma)), given: words(name.slice(comma + 1)) }
  const all = words(name)
  return { surname: all.slice(-surnameWords), given: all.slice(0, -surnameWords) }
}

/** True when one letter added, removed or changed makes the two equal. */
export function oneLetterApart(a: string, b: string): boolean {
  if (a === b || Math.abs(a.length - b.length) > 1) return false
  let i = 0
  while (i < a.length && a[i] === b[i]) i++
  const skipA = a.length >= b.length ? 1 : 0
  const skipB = b.length >= a.length ? 1 : 0
  return a.slice(i + skipA) === b.slice(i + skipB)
}

/* ───────────────────────── what the text says ───────────────────────── */

const MONTHS = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember']

/** The full dates written right after «født» or «f.». */
export function birthDatesInText(text: string): string[] {
  const found = new Set<string>()
  const re = new RegExp(`(?:\\bfødt|\\bf\\.)\\s*(\\d{1,2})(?:\\.?\\s*(${MONTHS.join('|')})\\s*|[./](\\d{1,2})[-./ ]+)(\\d{4}|\\d{2})(?!\\d)`, 'giu')
  for (const m of text.matchAll(re)) {
    const month = m[2] ? MONTHS.indexOf(m[2].toLowerCase()) + 1 : Number(m[3])
    const year = Number(m[4])
    if (month >= 1 && month <= 12) found.add(iso(year < 100 ? 1900 + year : year, month, Number(m[1])))
  }
  return [...found]
}

/** «Balder nr. 12» or «Balder 12»; «Balder tur 12» is a trip. A bare number can be either, so it only suggests. */
const mentionsNumber = (text: string, nr: number) =>
  new RegExp(`balder[\\s-]*(?:nr\\.?|nummer|no\\.?)?[\\s:]*${nr}(?!\\d)`, 'i').test(text)

/* ───────────────────────── candidates ───────────────────────── */

function candidate(p: SheetPassenger, person: ArchivePerson): Candidate | null {
  const mine = nameParts(p.name)
  const theirs = nameParts(person.name, mine.surname.length)
  const surname = mine.surname.join(' ') === theirs.surname.join(' ')
  const near = !surname && mine.surname.join('').length >= 5 && oneLetterApart(mine.surname.join(''), theirs.surname.join(''))
  const firstGiven = !!mine.given[0] && mine.given[0] === theirs.given[0]
  const otherGiven = !firstGiven && mine.given.some(g => g.length > 1 && theirs.given.includes(g))
  const numbered = mentionsNumber(person.text, p.nr)

  const datesInText = birthDatesInText(person.text)
  const year = p.born ? Number(p.born.slice(0, 4)) : null
  const sameDate = !!p.born && datesInText.includes(p.born)
  const sameYear = year !== null && person.birthYear === year

  const named = surname && (firstGiven || otherGiven)
  // A surname spelled otherwise is only worth a look when the rest agrees.
  const nearly = near && firstGiven && (sameYear || sameDate)
  if (!named && !nearly && !numbered) return null

  const why: string[] = []
  if (numbered) why.push(`Balder-nummeret står i teksten${surname ? '' : ', men etternavnet er et annet'}`)
  if (named) why.push(firstGiven ? 'samme for- og etternavn' : 'samme etternavn og et av de andre fornavnene')
  if (nearly) why.push('etternavnet skiller på én bokstav')
  if (sameDate) why.push('samme fødselsdato i teksten')
  else if (p.born && datesInText.length) why.push('ANNEN fødselsdato i teksten')
  if (sameYear) why.push('samme fødselsår')
  else if (person.birthYear === null) why.push('arkivet har ikke fødselsår')
  else if (year !== null) why.push(Math.abs(person.birthYear - year) === 1 ? 'fødselsåret skiller med ett år' : 'ANNET fødselsår')

  const born = sameDate ? 0 : p.born && datesInText.length ? 4 : sameYear ? 1 : person.birthYear === null ? 2 : Math.abs(person.birthYear - (year ?? 0)) === 1 ? 3 : 4
  const name = surname && firstGiven ? 0 : nearly ? 1 : numbered && surname ? 0 : 2
  return { nr: p.nr, slug: person.slug, why, rank: born * 3 + name, datesInText }
}

/** Every suggestion for every passenger. The passengers with the strongest come first, each one's rows together. */
export function findCandidates(passengers: SheetPassenger[], persons: ArchivePerson[]): Candidate[] {
  const found = passengers.flatMap(p => persons.map(person => candidate(p, person)).filter((c): c is Candidate => !!c))
  const best = new Map<number, number>()
  for (const c of found) best.set(c.nr, Math.min(c.rank, best.get(c.nr) ?? c.rank))
  return found.sort((a, b) => best.get(a.nr)! - best.get(b.nr)! || a.nr - b.nr || a.rank - b.rank || a.slug.localeCompare(b.slug))
}

/* ───────────────────────── decisions ───────────────────────── */

export interface Decision {
  nr:        number
  person:    string
  match:     boolean
  decidedAt: string
}

export interface Decisions { version: 1; decisions: Decision[] }

export const NO_DECISIONS: Decisions = { version: 1, decisions: [] }

export function parseDecisions(text: string | null): Decisions {
  if (text === null) return NO_DECISIONS
  const d = JSON.parse(text) as Partial<Decisions>
  const ok = d.version === 1 && Array.isArray(d.decisions)
    && d.decisions.every(x => Number.isInteger(x?.nr) && typeof x.person === 'string' && typeof x.match === 'boolean')
  if (!ok) throw new Error('the stored decisions are not in the expected form')
  return d as Decisions
}

const pair = (d: { nr: number; person: string }) => `${d.nr}|${d.person}`

export interface Merged { next: Decisions; added: Decision[]; changed: Decision[]; problems: string[] }

/**
 * The stored decisions with the new answers. A later answer for the same pair replaces the earlier one. One passenger
 * is one person, and one person one passenger: answers that would break that are not taken, any of them.
 */
export function mergeDecisions(stored: Decisions, answers: { nr: number; person: string; match: boolean }[], now: string): Merged {
  const all = new Map(stored.decisions.map(d => [pair(d), d]))
  const added: Decision[] = [], changed: Decision[] = []
  for (const a of answers) {
    const before = all.get(pair(a))
    if (before?.match === a.match) continue
    const d = { nr: a.nr, person: a.person, match: a.match, decidedAt: now }
    all.set(pair(a), d)
    ;(before ? changed : added).push(d)
  }
  const next: Decisions = { version: 1, decisions: [...all.values()].sort((a, b) => a.nr - b.nr || a.person.localeCompare(b.person)) }

  const problems: string[] = []
  const yes = next.decisions.filter(d => d.match)
  for (const nr of new Set(yes.map(d => d.nr))) {
    const n = yes.filter(d => d.nr === nr).length
    if (n > 1) problems.push(`Balder nr. ${nr} has «ja» for ${n} persons`)
  }
  for (const person of new Set(yes.map(d => d.person))) {
    const nrs = yes.filter(d => d.person === person).map(d => d.nr)
    if (nrs.length > 1) problems.push(`Balder nr. ${nrs.join(' and ')} have «ja» for the same person`)
  }
  return problems.length ? { next: stored, added: [], changed: [], problems } : { next, added, changed, problems }
}

/** The passengers who are a registered person: passenger number to slug. */
export const confirmed = (d: Decisions): Map<number, string> =>
  new Map(d.decisions.filter(x => x.match).map(x => [x.nr, x.person]))

/** The candidates nobody has answered. A passenger who has a «ja» needs no more answers, and nor does that person. */
export function undecided(candidates: Candidate[], d: Decisions): Candidate[] {
  const answered = new Set(d.decisions.map(pair))
  const yes = confirmed(d)
  const taken = new Set(yes.values())
  return candidates.filter(c => !answered.has(pair({ nr: c.nr, person: c.slug })) && !yes.has(c.nr) && !taken.has(c.slug))
}

/* ───────────────────────── the list ───────────────────────── */

export const LIST_HEAD = ['avgjørelse', 'nr', 'passasjer', 'født (arket)', 'person', 'navn i arkivet', 'fødselsår i arkivet', 'fødselsdato i teksten', 'hvorfor', 'side']

const cell = (v: string) => /[;"\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v

/** Semicolons and a byte order mark, as a spreadsheet program with Norwegian settings opens it. */
export const toCsv = (rows: string[][]) => `\uFEFF${rows.map(r => r.map(cell).join(';')).join('\r\n')}\r\n`

/** Reads what `toCsv` writes, also after a spreadsheet program has saved it with commas or tabs. */
export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, '')
  const first = body.slice(0, body.search(/[\r\n]|$/))
  const sep = [';', '\t', ','].find(s => first.includes(s)) ?? ';'
  const rows: string[][] = []
  let row: string[] = [], value = '', quoted = false
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (quoted) {
      if (ch !== '"') value += ch
      else if (body[i + 1] === '"') { value += '"'; i++ }
      else quoted = false
    } else if (ch === '"' && value === '') quoted = true
    else if (ch === sep) { row.push(value); value = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && body[i + 1] === '\n') i++
      rows.push([...row, value]); row = []; value = ''
    } else value += ch
  }
  if (value !== '' || row.length) rows.push([...row, value])
  return rows
}

export function listRows(candidates: Candidate[], passengers: SheetPassenger[], persons: ArchivePerson[], site: string, marks = new Map<string, string>()): string[][] {
  const passenger = new Map(passengers.map(p => [p.nr, p]))
  const person = new Map(persons.map(p => [p.slug, p]))
  return [LIST_HEAD, ...candidates.map(c => {
    const p = passenger.get(c.nr)!, x = person.get(c.slug)!
    return [
      marks.get(pair({ nr: c.nr, person: c.slug })) ?? '', String(c.nr), p.name, p.born ?? '', c.slug, x.name,
      x.birthYear === null ? '' : String(x.birthYear), c.datesInText.join(', '), c.why.join('; '), `${site}/person/${c.slug}`,
    ]
  })]
}

export interface Answers {
  answers:  { nr: number; person: string; match: boolean }[]
  /** What is written in the first column of every marked row, by pair, so a new list can carry it over. */
  marks:    Map<string, string>
  problems: string[]
}

/** The rows somebody has marked «ja» or «nei». A row can also be written by hand: only the first, `nr` and `person` are read. */
export function readAnswers(rows: string[][]): Answers {
  const head = (rows[0] ?? []).map(h => clean(h).toLowerCase())
  // By its start: a spreadsheet program can save the «ø» in another encoding.
  const mark = head.findIndex(h => h.startsWith('avgj'))
  const [nr, person] = ['nr', 'person'].map(h => head.indexOf(h))
  if (mark < 0 || nr < 0 || person < 0) throw new Error('the list needs the columns «avgjørelse», «nr» and «person»')
  const out: Answers = { answers: [], marks: new Map(), problems: [] }
  for (const row of rows.slice(1)) {
    const value = clean(row[mark])
    if (!value) continue
    const n = Number(clean(row[nr])), slug = clean(row[person])
    if (!Number.isInteger(n) || n < 1 || !slug) { out.problems.push(`a marked row has no number or person («${clean(row[nr])}»)`); continue }
    out.marks.set(pair({ nr: n, person: slug }), value)
    const answer = value.toLowerCase()
    if (answer !== 'ja' && answer !== 'nei') { out.problems.push(`Balder nr. ${n}: «${value}» is neither «ja» nor «nei»`); continue }
    out.answers.push({ nr: n, person: slug, match: answer === 'ja' })
  }
  return out
}
