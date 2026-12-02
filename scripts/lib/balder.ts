/**
 * The Balder air transports (#467): the days' flights from Bromma to Leuchars, read from the passenger sheet
 * and the flight log, and the entity snapshots a review bundle is made of (docs/BUNDLE-FORMAT.md).
 *
 * Pure: the sheets and what the graph holds are given. scripts/bundles/balder-leg.ts reads both.
 *
 * Passengers are text in the day's description; no Person node is ever made for one. A passenger somebody has
 * confirmed to be a registered person (balder-match.ts) has the name linked and is added to the day's people.
 * A problem is reported by Balder number, so a report can be passed on without names.
 */

import { entityPath, sourceRefText, type EdgeSnapshot, type EntitySnapshot } from '../../functions/_lib/bundle-package.ts'
import { excelDate } from './xlsx.ts'

export const PASSENGER_SHEET = 'BALDER-NUMMER'
export const LOG_SHEET       = 'USAAF-Bromma'
export const FLEET_SHEET     = 'Balder-Fleet'

const FROM_STATION = 'Station:bromma'
const TO_STATION   = 'Station:raf-leuchars'
/** As the Balder events already in the archive have them. */
const ORGANIZATION = 'Organization:boac-balder'
const DISTRICT     = 'Unit:norge'
/** What a day links to and the script never makes. */
export const REQUIRED = [FROM_STATION, TO_STATION, ORGANIZATION, DISTRICT]

export const ROOT_SLUG = 'balder'
export const LEG_SLUG  = 'balder-etappe-1'
/** The blocks the script writes have keys with this prefix: a re-run replaces those and nothing else. */
export const BLOCK_PREFIX = 'balder-'
/**
 * The days whose event was made by hand before this import (#471): it is reused, never made. With each, the day's
 * other events, which are left alone.
 */
export const HAND_MADE: ReadonlyMap<string, readonly string[]> = new Map([
  ['1944-05-26', []],
  ['1944-06-27', ['boac-balder-xx12']],
  ['1944-08-10', ['balder-no-127']],
  ['1944-08-25', []],
])

export interface Passenger {
  nr:          number
  name:        string
  /** `YYYY-MM-DD`, or null when the sheet has no usable date. */
  toSweden:    string | null
  nights:      number | null
  /** The destination column that holds a date, or null. */
  destination: string | null
}

export interface Flight {
  /** The log's serial number, written «Balder tur nnn». */
  tour: string
  reg:  string
  /** The log's `Nr` column, as written. */
  nr:   string
}

export interface Day {
  date:       string
  passengers: Passenger[]
  flights:    Flight[]
  /** Everything that failed a check. Nothing here was used silently. */
  problems:   string[]
}

const clean = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()

/** Column positions by header text. The first of two equal headers counts. */
function headers(row: string[], wanted: string[], sheet: string): Record<string, number> {
  const names = row.map(clean)
  return Object.fromEntries(wanted.map(w => {
    const i = names.indexOf(w)
    if (i < 0) throw new Error(`sheet «${sheet}» has no column «${w}»`)
    return [w, i]
  }))
}

/** «SURNAME , Given» as «SURNAME, Given». */
export const tidyName = (name: string) => clean(name).replace(/ ?, ?/, ', ')

const days = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000)

export function readPassengers(rows: string[][], date: string): { passengers: Passenger[]; aircraft: string[]; problems: string[] } {
  const [head, ...body] = rows
  const col = headers(head, ['Bnr', 'Navn', 'Sverige', 'Avg Sverige', 'I.O.M', 'A', 'Fly nr', 'Direct', 'DatePick'], PASSENGER_SHEET)
  // The destinations are the columns from «Direct» up to «DatePick»: a passenger has a date in one of them.
  const destinations = head.slice(col.Direct, col.DatePick).map((name, i) => ({ name: clean(name), at: col.Direct + i }))

  const problems: string[] = []
  const passengers: Passenger[] = []
  const aircraft = new Set<string>()
  const seen = new Set<number>()

  for (const row of body) {
    if (excelDate(row[col['Avg Sverige']] ?? '') !== date) continue
    const rawNr = clean(row[col.Bnr])
    const nr = Number(rawNr)
    const name = tidyName(row[col.Navn] ?? '')
    if (!Number.isInteger(nr) || nr < 1) { problems.push(`a passenger row has no Balder number («${rawNr}»): left out`); continue }
    const at = `Balder nr. ${nr}`
    if (seen.has(nr)) problems.push(`${at}: the number is on two rows`)
    seen.add(nr)
    if (!name) problems.push(`${at}: no name`)
    else if (!name.includes(',')) problems.push(`${at}: the name has no comma, the surname for sorting is a guess`)

    for (const reg of clean(row[col['Fly nr']]).split(/[ ,;/&+]+/)) if (reg) aircraft.add(reg)

    const rawSweden = clean(row[col.Sverige])
    let toSweden = excelDate(rawSweden)
    if (!toSweden) { problems.push(`${at}: arrival in Sweden is no date («${rawSweden}»)`) }
    else if (toSweden < '1940-01-01' || toSweden > '1945-12-31') { problems.push(`${at}: arrival in Sweden is outside 1940–45 (${toSweden})`); toSweden = null }
    else if (toSweden > date) { problems.push(`${at}: arrival in Sweden is after the departure from Sweden (${toSweden})`); toSweden = null }

    const dated = destinations.map(d => ({ name: d.name, date: excelDate(row[d.at] ?? '') })).filter(d => d.date)
    if (dated.length !== 1) problems.push(`${at}: ${dated.length ? `dates for ${dated.map(d => d.name).join(' and ')}` : 'no destination'}`)
    const destination = dated.length === 1 ? dated[0].name : null

    const rawNights = clean(row[col.A])
    let nights = /^\d+$/.test(rawNights) ? Number(rawNights) : null
    if (nights === null) problems.push(`${at}: nights is no number («${rawNights}»)`)
    const arrived = excelDate(row[col['I.O.M']] ?? '')
    if (nights !== null && arrived && dated.length === 1) {
      const between = days(arrived, dated[0].date!)
      if (between !== nights) { problems.push(`${at}: ${nights} nights, but ${between} days from the Isle of Man to the destination`); nights = null }
    }

    passengers.push({ nr, name, toSweden, nights, destination })
  }
  return { passengers, aircraft: [...aircraft].sort(), problems }
}

/** The days anyone left Sweden, in order. */
export function departureDates(rows: string[][]): string[] {
  const [head, ...body] = rows
  const col = headers(head, ['Avg Sverige'], PASSENGER_SHEET)
  const dates = body.map(r => excelDate(r[col['Avg Sverige']] ?? '')).filter((d): d is string => !!d)
  return [...new Set(dates)].sort()
}

/** The log's departures from Bromma on a day that go to `to` (`P2`): the UK, or '' where the log does not say. */
export function readFlights(rows: string[][], date: string, to = 'UK'): Flight[] {
  const [head, ...body] = rows
  const col = headers(head, ['Date', 'Ser', 'Reg', 'P2', 'Nr'], LOG_SHEET)
  return body
    .filter(r => excelDate(r[col.Date] ?? '') === date && clean(r[col.P2]) === to)
    .map(r => ({ tour: clean(r[col.Ser]), reg: clean(r[col.Reg]), nr: clean(r[col.Nr]) }))
}

export function readDay(passengerRows: string[][], logRows: string[][], date: string): Day {
  const { passengers, aircraft, problems } = readPassengers(passengerRows, date)
  const regs = (list: Flight[]) => [...new Set(list.map(f => f.reg))].sort()
  let flights = readFlights(logRows, date)
  if (!flights.length) {
    // A destination left blank: the rows are the day's flights only when the passenger sheet names the same aircraft.
    const blank = readFlights(logRows, date, '')
    if (blank.length && regs(blank).join() === aircraft.join()) {
      flights = blank
      problems.push(`the log has no destination for tour ${blank.map(f => f.tour).join(', ')}: used, as the aircraft are the passenger sheet's`)
    }
  }
  if (!passengers.length) problems.push(`no passengers left Sweden on ${date}`)
  if (!flights.length) problems.push(`the log has no departure to the UK on ${date}`)
  const logged = regs(flights)
  if (flights.length && logged.join() !== aircraft.join()) {
    problems.push(`aircraft differ: the passenger sheet has ${aircraft.join(', ') || 'none'}, the log ${logged.join(', ')} (the log is used)`)
  }
  for (const f of flights) {
    if (flights.length === 1 && /^\d+$/.test(f.nr) && Number(f.nr) !== passengers.length) {
      problems.push(`the log's «Nr» is ${f.nr}, the passenger sheet has ${passengers.length} passengers`)
    }
  }
  return { date, passengers, flights, problems }
}

/* ───────────────────────── aircraft ───────────────────────── */

export interface Aircraft { reg: string; usaaf: string; model: string }

export function readAircraft(fleetRows: string[][], reg: string): Aircraft | null {
  const [head, ...body] = fleetRows
  const col = headers(head, ['NC-number', 'USAAF-nr', 'Type'], FLEET_SHEET)
  const row = body.find(r => clean(r[col['NC-number']]) === reg)
  return row ? { reg, usaaf: clean(row[col['USAAF-nr']]), model: clean(row[col.Type]) } : null
}

export interface KnownTransport { slug: string; canonicalName?: string | null; regser?: string | null }

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

/** The transports that are this aircraft: they name its registration or its USAAF serial. */
export function matchTransports(aircraft: Aircraft, transports: KnownTransport[]): string[] {
  const names = (t: KnownTransport) => `${t.slug} ${t.canonicalName ?? ''} ${t.regser ?? ''}`
  const serial = aircraft.usaaf ? new RegExp(`(?<![0-9])${aircraft.usaaf}(?![0-9])`) : null
  return transports
    .filter(t => squash(names(t)).includes(squash(aircraft.reg)) || !!serial?.test(names(t)))
    .map(t => t.slug)
}

export const aircraftSlug = (a: Aircraft) => `${a.model}-${a.reg}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

/* ───────────────────────── the description ───────────────────────── */

type Block = Record<string, unknown> & { _key: string }

function text(key: string, value: string, style = 'normal', marks: string[] = []): Block {
  return { _type: 'block', _key: key, style, markDefs: [], children: [{ _type: 'span', _key: `${key}-s`, marks, text: value }] }
}

/** `href` links the cell of that column. */
const row = (key: string, values: string[], marks: string[] = [], link?: { column: number; href: string }): Block => ({
  _type: 'row', _key: key,
  cells: values.map((v, i) => {
    const block = text(`${key}-c${i}-b`, v, 'normal', marks)
    return { _type: 'cell', _key: `${key}-c${i}`, content: [i === link?.column ? linked(block, link.href) : block] }
  }),
})

function linked(block: Block, href: string): Block {
  const _key = `${block._key}-l`
  const children = block.children as { marks: string[] }[]
  return { ...block, markDefs: [{ _type: 'link', _key, href }], children: children.map(c => ({ ...c, marks: [...c.marks, _key] })) }
}

/** `1944-04-19` as `19.04.44`. */
const shortDate = (date: string) => `${date.slice(8)}.${date.slice(5, 7)}.${date.slice(2, 4)}`

export function longDate(date: string): string {
  return new Intl.DateTimeFormat('nb-NO', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(date))
}

/** Without a comma, a first word in capitals is the surname, as the sheet mostly writes it; else the last word is. */
export function surname(name: string): string {
  if (name.includes(',')) return name.slice(0, name.indexOf(','))
  const words = name.split(' ')
  return /^\p{Lu}[\p{Lu}-]+$/u.test(words[0]) ? words[0] : words[words.length - 1]
}

const collator = new Intl.Collator('nb')
const listed = new Intl.ListFormat('nb')

/** By destination, then surname, then the whole name. Passengers without a destination come last. */
export function sortPassengers(passengers: Passenger[]): Passenger[] {
  return [...passengers].sort((a, b) =>
    Number(a.destination === null) - Number(b.destination === null)
    || collator.compare(a.destination ?? '', b.destination ?? '')
    || collator.compare(surname(a.name), surname(b.name))
    || collator.compare(a.name, b.name))
}

const UNKNOWN = 'Ukjent destinasjon'

/** Confirmed passengers: Balder number to the person's slug. */
export type PersonLinks = ReadonlyMap<number, string>

/** One heading and one table per destination, so a phone does not need a destination column. */
export function dayBlocks(day: Day, persons: PersonLinks = new Map()): Block[] {
  const tours = listed.format(day.flights.map(f => f.tour))
  const count = day.passengers.length
  const blocks: Block[] = [
    text(`${BLOCK_PREFIX}intro`, `${tours ? `Balder tur ${tours}. ` : ''}Bromma → Leuchars ${longDate(day.date)}. ${count} ${count === 1 ? 'passasjer' : 'passasjerer'}, sortert etter destinasjon fra Isle of Man. «Døgn» er antall døgn på Isle of Man.`),
  ]
  const groups = new Map<string, Passenger[]>()
  for (const p of sortPassengers(day.passengers)) {
    const key = p.destination ?? UNKNOWN
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  for (const [destination, group] of groups) {
    const key = `${BLOCK_PREFIX}${squash(destination)}`
    blocks.push(text(`${key}-h`, `${destination} (${group.length})`, 'h3'))
    blocks.push({
      _type: 'table', _key: `${key}-t`, frame: 'topBottom', width: 'full', rowLines: true,
      rows: [
        row(`${key}-head`, ['Nr.', 'Navn', 'Til Sverige', 'Døgn'], ['strong']),
        ...group.map(p => row(`${BLOCK_PREFIX}nr${p.nr}`, [
          String(p.nr), p.name, p.toSweden ? shortDate(p.toSweden) : '–', p.nights === null ? '–' : String(p.nights),
        ], [], persons.has(p.nr) ? { column: 1, href: `/person/${persons.get(p.nr)}` } : undefined)),
      ],
    })
  }
  return blocks
}

const isGenerated = (b: unknown) => String((b as Partial<Block> | null)?._key ?? '').startsWith(BLOCK_PREFIX)

/** The description with the generated blocks where the earlier ones were, else after what is there. */
export function mergeBlocks(live: unknown[], generated: Block[]): unknown[] {
  const first = live.findIndex(isGenerated)
  const kept = live.filter(b => !isGenerated(b))
  const at = first < 0 ? kept.length : first
  return [...kept.slice(0, at), ...generated, ...kept.slice(at)]
}

/* ───────────────────────── snapshots ───────────────────────── */

/** What the receiving graph holds that decides what the snapshots say. */
export interface GraphState {
  /** Which of the root and the leg exist already. */
  rootExists: boolean
  legExists:  boolean
  /** The days whose event exists, by date: its description of order 1 as stored, or null. */
  days: ReadonlyMap<string, string | null>
  /** Per aircraft registration: the slug of the transport that is it, or null when there is none. */
  transports: Map<string, string | null>
  /** The confirmed passengers whose person is in the graph. */
  persons?: PersonLinks
}

export const daySlug = (date: string) => `boac-balder-${date.slice(8)}${date.slice(5, 7)}${date.slice(2, 4)}`
const dayName = (date: string) => `BOAC/BALDER-${date.slice(8)}${date.slice(5, 7)}${date.slice(2, 4)}`

const contains = (slug: string): EdgeSnapshot => ({ type: 'RELATED_TO', to: `Operation:${slug}`, props: { kind: 'contains' } })

function snapshot(site: string, kind: 'Operation' | 'Transport' | 'Person' | 'Station', key: string, parts: Partial<EntitySnapshot>): EntitySnapshot {
  return {
    kind, key, props: {}, descriptions: [], edges: [],
    source: { site, path: entityPath(kind, key)! },
    ...parts,
  }
}

/** Where the day was imported from: what an accepted bundle stamps on it (`importedFrom`). */
export const dayRef = (site: string, date: string) => sourceRefText(snapshot(site, 'Operation', daySlug(date), {}).source)

/**
 * The entities of the days, in the order they must be accepted: an accept refuses a link to an entity that is not
 * there yet, so what is pointed at comes first (aircraft, days, persons, leg, root).
 *
 * An aircraft that exists is only linked to, and one that flew on several days is made once. A root or leg that
 * exists gets the links to what is under it and nothing else: its name and text are the editors'. A day that exists
 * keeps its name and type, and its text beside the generated blocks.
 * A confirmed person gets the links to their days and nothing else; a link leaves the person, so it is the person's.
 */
export function legSnapshots(days: Day[], aircraft: Aircraft[], graph: GraphState, site: string): EntitySnapshot[] {
  const out: EntitySnapshot[] = []
  const slugs = new Map<string, string>()
  for (const a of aircraft) {
    const there = graph.transports.get(a.reg)
    const slug = there ?? aircraftSlug(a)
    slugs.set(a.reg, slug)
    if (there) continue
    out.push(snapshot(site, 'Transport', slug, {
      props: { canonicalName: `${a.model} ${a.reg}`, type: 'Transport/Passenger', ...(a.usaaf ? { regser: a.usaaf } : {}) },
    }))
  }

  const flown = new Map<string, EdgeSnapshot[]>()
  for (const day of days) {
    const exists = graph.days.has(day.date)
    const description = graph.days.get(day.date) ?? null
    const live = description === null ? [] : JSON.parse(description) as unknown[]
    const used = [...new Set(day.flights.map(f => slugs.get(f.reg)!))]
    out.push(snapshot(site, 'Operation', daySlug(day.date), {
      // The date is the spreadsheet's; the name and type are where a new day starts, and the editors' after that.
      props: exists ? { date: day.date } : { codeName: dayName(day.date), date: day.date, type: 'unclassified' },
      descriptions: [{ order: 1, content: JSON.stringify(mergeBlocks(live, dayBlocks(day, graph.persons))) }],
      edges: [
        { type: 'FROM_STATION', to: FROM_STATION },
        { type: 'TO_STATION', to: TO_STATION },
        { type: 'ORCHESTRATED_BY', to: ORGANIZATION },
        { type: 'IN_DISTRICT', to: DISTRICT },
        ...used.map(slug => ({ type: 'USED', to: `Transport:${slug}` })),
      ],
    }))
    for (const p of sortPassengers(day.passengers)) {
      const person = graph.persons?.get(p.nr)
      if (person) flown.set(person, [...(flown.get(person) ?? []), { type: 'PARTICIPATED_IN', to: `Operation:${daySlug(day.date)}` }])
    }
  }
  for (const [person, edges] of flown) out.push(snapshot(site, 'Person', person, { edges }))

  const parent = (slug: string, exists: boolean, codeName: string, about: string, children: string[]) => snapshot(site, 'Operation', slug, {
    props: exists ? {} : { codeName, type: 'unclassified' },
    descriptions: exists ? [] : [{ order: 1, content: JSON.stringify([text(`${BLOCK_PREFIX}om`, about)]) }],
    edges: children.map(contains),
  })
  out.push(parent(LEG_SLUG, graph.legExists, 'Balder etappe 1: Bromma → Leuchars',
    'Flytransportene fra Bromma til Leuchars, én operasjon per avreisedag.', days.map(d => daySlug(d.date))))
  out.push(parent(ROOT_SLUG, graph.rootExists, 'Balder',
    'Flytransportene Balder, fra Sverige til Storbritannia, delt i etapper.', [LEG_SLUG]))
  return out
}

/* ───────────────────────── the stations of legs 2 and 3 ───────────────────────── */

export interface StationSpec {
  slug: string
  name: string
  lat:  number
  lng:  number
  about: string
}

/**
 * The airfields of the BOAC legs (Leuchars → Jurby → Croydon) that the graph lacks. The coordinates are
 * approximate and kept as `candidate`, as the other stations' are, until someone has checked them.
 */
export const NEW_STATIONS: readonly StationSpec[] = [
  {
    slug: 'raf-jurby', name: 'RAF Jurby', lat: 54.3475, lng: -4.5233,
    about: 'Flyplassen på Isle of Man. Balder-passasjerene fra Leuchars landet her og ble værende 10–30 døgn før flyturen videre til Croydon.',
  },
  {
    slug: 'croydon-airport', name: 'Croydon Airport', lat: 51.3606, lng: -0.1161,
    about: 'Flyplassen sør for London. Siste etappe for Balder (BOAC): fra RAF Jurby til Croydon.',
  },
]

/**
 * The stations that are not in the graph yet, as snapshots. A station that exists is left alone: its name and
 * text are the editors'. They go in a bundle of their own, accepted before the legs that link to them.
 */
export function stationSnapshots(site: string, existing: ReadonlySet<string>): EntitySnapshot[] {
  return NEW_STATIONS.filter(s => !existing.has(s.slug)).map(s => snapshot(site, 'Station', s.slug, {
    props: { canonicalName: s.name, type: 'Airfield', lat: s.lat, lng: s.lng, lat_state: 'candidate', lng_state: 'candidate' },
    descriptions: [{ order: 1, content: JSON.stringify([text(`${BLOCK_PREFIX}om`, s.about)]) }],
  }))
}
