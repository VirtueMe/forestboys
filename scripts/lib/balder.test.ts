import { describe, expect, it } from 'vitest'
import { validatePackage, type BundlePackage, type EntitySnapshot } from '../../functions/_lib/bundle-package.ts'
import { buildBundleBody } from '../../functions/_lib/bundle-from-package.ts'
import { validateBundle } from '../../functions/_lib/bundle-validate.ts'
import { checkContentContainers } from '../../functions/_lib/description-blocks.ts'
import { checkHeadings } from '../../src/utils/headingOutline.ts'
import { diffPackage, type Match } from '../../functions/_lib/snapshot-diff.ts'
import {
  aircraftSlug, dayBlocks, departureDates, legSnapshots, matchTransports, NEW_STATIONS, stationSnapshots, mergeBlocks, readAircraft, readDay, sortPassengers, surname, REQUIRED,
  type GraphState,
} from './balder.ts'

// Every passenger here is invented: the real sheet holds personal data and the repository is public.
const DATE = '1944-04-19'
const serial = (date: string) => String((Date.parse(date) - Date.UTC(1899, 11, 30)) / 86_400_000)
const SITE = 'https://archive.example'

const HEAD = ['Bnr', 'Navn', 'Sverige', 'Avg Sverige', 'I.O.M', 'A', 'Fly nr', 'Direct', 'LRC', 'RNA', 'DatePick']

function passenger(nr: number, name: string, over: Partial<Record<(typeof HEAD)[number], string>> = {}): string[] {
  const values: Record<string, string> = {
    Bnr: String(nr), Navn: name, Sverige: serial('1943-02-01'), 'Avg Sverige': serial(DATE),
    'I.O.M': serial('1944-04-20'), A: '11', 'Fly nr': 'NC00001', LRC: serial('1944-05-01'), ...over,
  }
  return HEAD.map(h => values[h] ?? '')
}

const LOG = [
  ['Date', 'Ser', 'Reg', 'P2', 'Nr'],
  [serial(DATE), '7', 'NC00001', '', ''],
  [serial(DATE), '8', 'NC00001', 'Torslanda', ''],
  [serial(DATE), '9', 'NC00001', 'UK', '3'],
  [serial('1944-04-21'), '10', 'NC00002', 'UK', '1'],
]

const SHEET = [HEAD,
  passenger(1, 'ØVELSE , Test'),
  passenger(2, 'PRØVESEN , Prøve', { LRC: '', RNA: serial('1944-05-03'), A: '13' }),
  passenger(3, 'BLINDMANN , Eksempel'),
  passenger(4, 'ANNEN , Dag', { 'Avg Sverige': serial('1944-04-21') }),
]

const FLEET = [['NC-number', 'USAAF-nr', 'Type'], ['NC00001 ', ' 41-0001', 'Testfly C-1']]

const day = readDay(SHEET, LOG, DATE)
const aircraft = [readAircraft(FLEET, 'NC00001')!]
const empty: GraphState = { rootExists: false, legExists: false, days: new Map(), transports: new Map([['NC00001', null]]) }

const pkgOf = (entities: EntitySnapshot[]): BundlePackage => ({ schemaVersion: 1, origin: { site: SITE, madeAt: '2026-01-01T00:00:00Z' }, entities })

describe('reading a day', () => {
  it('takes the passengers who left that day and the departure to the UK', () => {
    expect(day.passengers.map(p => p.nr)).toEqual([1, 2, 3])
    expect(day.flights).toEqual([{ tour: '9', reg: 'NC00001', nr: '3' }])
    expect(day.passengers[0]).toMatchObject({ name: 'ØVELSE, Test', toSweden: '1943-02-01', nights: 11, destination: 'LRC' })
    expect(day.problems).toEqual([])
  })

  it('reports what fails a check and does not use it', () => {
    const bad = readDay([HEAD,
      passenger(1, 'UTEN Komma', { Sverige: '-' }),
      passenger(2, 'ETTER , Avreise', { Sverige: serial('1944-05-01') }),
      passenger(3, 'GAL , Natt', { A: '99' }),
      passenger(4, 'TO , Mål', { RNA: serial('1944-05-03') }),
      passenger(4, 'SAMME , Nummer', { Sverige: serial('1914-01-01'), 'Fly nr': 'NC00002' }),
    ], LOG, DATE)
    expect(bad.passengers.map(p => [p.toSweden === null, p.nights, p.destination])).toEqual([
      [true, 11, 'LRC'], [true, 11, 'LRC'], [false, null, 'LRC'], [false, 11, null], [true, 11, 'LRC'],
    ])
    expect(bad.problems.join('\n')).toContain('Balder nr. 4: the number is on two rows')
    expect(bad.problems.join('\n')).toContain('Balder nr. 4: dates for LRC and RNA')
    expect(bad.problems.join('\n')).toContain('aircraft differ')
    expect(bad.problems.join('\n')).toContain('the log\'s «Nr» is 3, the passenger sheet has 5')
    expect(bad.problems.join('\n')).not.toMatch(/Komma|Avreise|Natt/)
  })
})

describe('aircraft', () => {
  it('is matched by registration or USAAF serial, and not by a longer number', () => {
    expect(matchTransports(aircraft[0], [
      { slug: 'a', canonicalName: 'Fly NC 00001' },
      { slug: 'b', regser: '41-0001' },
      { slug: 'c', regser: '141-00012' },
      { slug: 'd', canonicalName: 'Noe annet' },
    ])).toEqual(['a', 'b'])
    expect(aircraftSlug(aircraft[0])).toBe('testfly-c-1-nc00001')
  })
})

describe('the description', () => {
  it('sorts by destination, then surname, in Norwegian order', () => {
    const p = (name: string, destination: string | null) => ({ nr: 1, name, destination, toSweden: null, nights: null })
    expect(sortPassengers([p('ÅS, A', 'LRC'), p('ØY, B', 'LRC'), p('ZED, C', 'LRC'), p('AA, D', null), p('BO, E', 'RNA')]).map(x => x.name))
      .toEqual(['ZED, C', 'ØY, B', 'ÅS, A', 'BO, E', 'AA, D'])
  })

  it('takes the surname first when a name without a comma starts in capitals', () => {
    expect(['ØVELSE Test', 'Test Øvelse', 'BLIND-MANN Test', 'Å Test'].map(surname)).toEqual(['ØVELSE', 'Øvelse', 'BLIND-MANN', 'Test'])
  })

  it('has one heading and table per destination, with headings the page accepts', () => {
    const blocks = dayBlocks(day)
    expect(blocks.map(b => b._type)).toEqual(['block', 'block', 'table', 'block', 'table'])
    expect((blocks[2] as unknown as { rows: unknown[] }).rows).toHaveLength(3)
    expect(checkHeadings(blocks)).toEqual([])
    expect(blocks.every(b => b._key.startsWith('balder-'))).toBe(true)
  })

  it('replaces its own blocks and leaves the others where they were', () => {
    const before = { _key: 'a1' }, after = { _key: 'a2' }
    expect(mergeBlocks([before, { _key: 'balder-old' }, after], [{ _key: 'balder-new' }]))
      .toEqual([before, { _key: 'balder-new' }, after])
    expect(mergeBlocks([before], [{ _key: 'balder-new' }])).toEqual([before, { _key: 'balder-new' }])
  })
})

describe('the bundle', () => {
  const snapshots = legSnapshots([day], aircraft, empty, SITE)

  it('creates in the order to accept, links parents downwards and holds no person when none is confirmed', async () => {
    expect(snapshots.map(s => `${s.kind}:${s.key}`)).toEqual([
      'Transport:testfly-c-1-nc00001', 'Operation:boac-balder-190444', 'Operation:balder-etappe-1', 'Operation:balder',
    ])
    expect(validatePackage(pkgOf(snapshots))).toEqual([])
    const diff = await diffPackage(pkgOf(snapshots), () => ({ live: null, linked: false }))
    const body = buildBundleBody(pkgOf(snapshots), diff, '2026-01-01T00:00:00Z')!
    expect(typeof validateBundle(body)).not.toBe('string')
    expect(JSON.stringify(body)).not.toContain('Person:')
    // Every link inside the bundle points at an entity listed before it.
    const made: string[] = []
    for (const s of snapshots) {
      for (const e of s.edges.filter(e => !REQUIRED.includes(e.to))) expect(made).toContain(e.to)
      made.push(`${s.kind}:${s.key}`)
    }
  })

  it('links the day to its stations, organisation and district', () => {
    expect(snapshots[1].edges.map(e => `${e.type} ${e.to}`)).toEqual([
      'FROM_STATION Station:bromma', 'TO_STATION Station:raf-leuchars',
      'ORCHESTRATED_BY Organization:boac-balder', 'IN_DISTRICT Unit:norge',
      'USED Transport:testfly-c-1-nc00001',
    ])
  })

  it('is empty the second time, once the first is in the graph', async () => {
    const live = new Map<string, Match>(snapshots.map(s => [s.key, { linked: true, live: { props: s.props, descriptions: s.descriptions, edges: s.edges } }]))
    const again = legSnapshots([day], aircraft, {
      rootExists: true, legExists: true,
      days: new Map([[DATE, snapshots[1].descriptions[0].content]]),
      transports: new Map([['NC00001', 'testfly-c-1-nc00001']]),
    }, SITE)
    const diff = await diffPackage(pkgOf(again), s => live.get(s.key)!)
    expect(diff.entities).toEqual([])
  })

  it('leaves the name and type an editor has given an existing day', async () => {
    const [, made] = snapshots
    const edited: Match = { linked: true, live: { props: { ...made.props, codeName: 'Nytt navn', type: 'transport' }, descriptions: made.descriptions, edges: made.edges } }
    const again = legSnapshots([day], aircraft, { ...empty, days: new Map([[DATE, made.descriptions[0].content]]) }, SITE)
      .find(s => s.key === made.key)!
    expect((await diffPackage(pkgOf([again]), () => edited)).entities).toEqual([])
  })

  it('only adds the link to a root and a leg that exist', () => {
    const [, , leg, root] = legSnapshots([day], aircraft, { ...empty, rootExists: true, legExists: true }, SITE)
    for (const s of [leg, root]) {
      expect(s.props).toEqual({})
      expect(s.descriptions).toEqual([])
      expect(s.edges).toHaveLength(1)
    }
  })
})

describe('confirmed persons', () => {
  const graph: GraphState = { ...empty, persons: new Map([[2, 'proeve-proevesen'], [99, 'another-day']]) }
  const snapshots = legSnapshots([day], aircraft, graph, SITE)
  const live = { props: {}, descriptions: [], edges: [] }

  it('links the name in the table, and only that one', () => {
    const description = snapshots.find(s => s.key === 'boac-balder-190444')!.descriptions[0].content
    expect(description.match(/"href":"[^"]*"/g)).toEqual(['"href":"/person/proeve-proevesen"'])
    expect(checkContentContainers(description, 'description')).toBeNull()
  })

  it('adds the person to the day, after the day, and changes nothing else about them', async () => {
    expect(snapshots.map(s => `${s.kind}:${s.key}`)).toEqual([
      'Transport:testfly-c-1-nc00001', 'Operation:boac-balder-190444', 'Person:proeve-proevesen', 'Operation:balder-etappe-1', 'Operation:balder',
    ])
    expect(validatePackage(pkgOf(snapshots))).toEqual([])
    const diff = await diffPackage(pkgOf(snapshots), s => ({ live: s.kind === 'Person' ? live : null, linked: s.kind === 'Person' }))
    const entry = diff.entities.find(e => e.entityId === 'Person:proeve-proevesen')!
    expect(entry.ops).toEqual([{ op: 'add-edge', type: 'PARTICIPATED_IN', from: 'Person:proeve-proevesen', to: 'Operation:boac-balder-190444' }])
    expect(entry.note).toBeUndefined()
    expect(typeof validateBundle(buildBundleBody(pkgOf(snapshots), diff, '2026-01-01T00:00:00Z')!)).not.toBe('string')
  })
})

describe('several days', () => {
  const NEXT = '1944-04-23'
  const sheet = [HEAD, passenger(1, 'PROEVE, Proeve'), passenger(2, 'PROEVE, Proeva', { 'Avg Sverige': serial(NEXT) })]
  const log = [LOG[0], [serial(DATE), '7', 'NC00001', 'UK', ''], [serial(NEXT), '8', 'NC00001', '', '']]
  const days = departureDates(sheet).map(d => readDay(sheet, log, d))

  it('finds the departure days, and uses a log row without destination when the aircraft are the sheet\'s', () => {
    expect(days.map(d => [d.date, d.flights.map(f => f.tour)])).toEqual([[DATE, ['7']], [NEXT, ['8']]])
    expect(days[1].problems.join('\n')).toContain('no destination for tour 8')
    const other = readDay(sheet, [LOG[0], [serial(NEXT), '8', 'NC00009', '', '']], NEXT)
    expect(other.flights).toEqual([])
  })

  it('makes an aircraft and the parents once, and a person once with every day', () => {
    const graph: GraphState = { ...empty, persons: new Map([[1, 'proeve-proevesen'], [2, 'proeve-proevesen']]) }
    const snapshots = legSnapshots(days, aircraft, graph, SITE)
    expect(snapshots.map(s => `${s.kind}:${s.key}`)).toEqual([
      'Transport:testfly-c-1-nc00001', 'Operation:boac-balder-190444', 'Operation:boac-balder-230444',
      'Person:proeve-proevesen', 'Operation:balder-etappe-1', 'Operation:balder',
    ])
    expect(snapshots[3].edges.map(e => e.to)).toEqual(['Operation:boac-balder-190444', 'Operation:boac-balder-230444'])
    expect(snapshots[4].edges.map(e => e.to)).toEqual(['Operation:boac-balder-190444', 'Operation:boac-balder-230444'])
    expect(validatePackage(pkgOf(snapshots))).toEqual([])
  })

  it('keeps the hand-written text of an existing day before the table', () => {
    const hand = { _type: 'block', _key: 'hand', style: 'normal', markDefs: [], children: [{ _type: 'span', _key: 's', marks: [], text: 'Håndskrevet' }] }
    const [, day] = legSnapshots([days[0]], aircraft, { ...empty, days: new Map([[DATE, JSON.stringify([hand])]]) }, SITE)
    const blocks = JSON.parse(day.descriptions[0].content) as { _key: string }[]
    expect(blocks[0]).toEqual(hand)
    expect(blocks.length).toBeGreaterThan(1)
    expect(day.props).toEqual({ date: DATE })
  })
})

describe('the report', () => {
  it('says a name has no comma without repeating any of it', () => {
    const { problems } = readDay([HEAD, passenger(1, 'PROEVESEN Proeve')], LOG, DATE)
    expect(problems.join('\n')).toContain('Balder nr. 1: the name has no comma')
    expect(problems.join('\n')).not.toMatch(/proeve/i)
  })
})

describe('stationSnapshots', () => {
  it('makes the two stations of legs 2 and 3, as airfields with candidate coordinates', () => {
    const made = stationSnapshots(SITE, new Set())
    expect(made.map(s => `${s.kind}:${s.key}`)).toEqual(['Station:raf-jurby', 'Station:croydon-airport'])
    for (const s of made) {
      expect(s.props).toMatchObject({ type: 'Airfield', lat_state: 'candidate', lng_state: 'candidate' })
      expect(s.source.path).toBe(`/station/${s.key}`)
      expect(s.descriptions).toHaveLength(1)
    }
  })

  it('leaves a station that exists alone', () => {
    expect(stationSnapshots(SITE, new Set(['raf-jurby'])).map(s => s.key)).toEqual(['croydon-airport'])
    expect(stationSnapshots(SITE, new Set(NEW_STATIONS.map(s => s.slug)))).toEqual([])
  })

  it('makes a package that validates, becomes a bundle and passes ingest', () => {
    const pkg: BundlePackage = { schemaVersion: 1, origin: { site: SITE, madeAt: '2026-12-02T00:00:00Z', filter: 'test' }, entities: stationSnapshots(SITE, new Set()) }
    expect(validatePackage(pkg)).toEqual([])
    const diff = diffPackage(pkg, () => ({ live: null, linked: false }))
    return diff.then(d => {
      const body = buildBundleBody(pkg, d, '2026-12-02T00:00:00Z')
      expect(body).not.toBeNull()
      expect(typeof validateBundle(body!)).not.toBe('string')
    })
  })
})
