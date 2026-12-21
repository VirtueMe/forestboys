import { describe, expect, it } from 'vitest'
import { addDays, dayRange, dayStart, eachDay, facetsOf, osloDay, parseParams, summarize, tally, yesterday, type ChangeRow } from './activity.ts'

const row = (over: Partial<ChangeRow> = {}): ChangeRow => ({
  at: '2026-05-10T10:00:00.000Z', entityId: 'Person:a', kind: 'Person', action: 'edited', actor: 'github:1', via: 'editor', ...over,
})

describe('the Norwegian day of an instant', () => {
  it('puts 23:30 in winter (UTC+1) on the same day and 00:30 on the next', () => {
    expect(osloDay('2026-01-14T22:30:00.000Z')).toBe('2026-01-14')
    expect(osloDay('2026-01-14T23:30:00.000Z')).toBe('2026-01-15')
  })

  it('puts 23:30 in summer (UTC+2) on the same day and 00:30 on the next', () => {
    expect(osloDay('2026-07-14T21:30:00.000Z')).toBe('2026-07-14')
    expect(osloDay('2026-07-14T22:30:00.000Z')).toBe('2026-07-15')
  })

  it('keeps 23:30 Oslo time on its own day across the change to summer time (29 March 2026)', () => {
    expect(osloDay('2026-03-28T22:30:00.000Z')).toBe('2026-03-28') // 23:30 CET
    expect(osloDay('2026-03-29T21:30:00.000Z')).toBe('2026-03-29') // 23:30 CEST
    expect(osloDay('2026-03-29T22:30:00.000Z')).toBe('2026-03-30') // 00:30 CEST
  })

  it('keeps 23:30 Oslo time on its own day across the change to winter time (25 October 2026)', () => {
    expect(osloDay('2026-10-24T21:30:00.000Z')).toBe('2026-10-24') // 23:30 CEST
    expect(osloDay('2026-10-24T22:30:00.000Z')).toBe('2026-10-25') // 00:30 CEST
    expect(osloDay('2026-10-25T22:30:00.000Z')).toBe('2026-10-25') // 23:30 CET
    expect(osloDay('2026-10-25T23:30:00.000Z')).toBe('2026-10-26') // 00:30 CET
  })
})

describe('the bounds of a day', () => {
  it('starts at 23:00 UTC the evening before in winter and 22:00 in summer', () => {
    expect(dayStart('2026-01-15')).toBe('2026-01-14T23:00:00.000Z')
    expect(dayStart('2026-07-15')).toBe('2026-07-14T22:00:00.000Z')
  })

  it('makes the day of the change to summer time 23 hours long', () => {
    const { start, end } = dayRange('2026-03-29', 1)
    expect(start).toBe('2026-03-28T23:00:00.000Z')
    expect(end).toBe('2026-03-29T22:00:00.000Z')
    expect((Date.parse(end) - Date.parse(start)) / 3_600_000).toBe(23)
  })

  it('makes the day of the change to winter time 25 hours long', () => {
    const { start, end } = dayRange('2026-10-25', 1)
    expect(start).toBe('2026-10-24T22:00:00.000Z')
    expect(end).toBe('2026-10-25T23:00:00.000Z')
    expect((Date.parse(end) - Date.parse(start)) / 3_600_000).toBe(25)
  })

  it('spans a week across the change to summer time', () => {
    expect(dayRange('2026-03-27', 7)).toEqual({ start: '2026-03-26T23:00:00.000Z', end: '2026-04-02T22:00:00.000Z' })
  })

  it('is half-open: the last instant of a day is inside it, the first of the next is not', () => {
    const { start, end } = dayRange('2026-03-29', 1)
    expect(osloDay(new Date(Date.parse(end) - 1).toISOString())).toBe('2026-03-29')
    expect(osloDay(end)).toBe('2026-03-30')
    expect(osloDay(start)).toBe('2026-03-29')
  })

  it('moves calendar days without a zone', () => {
    expect(addDays('2026-02-28', 1)).toBe('2026-03-01')
    expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
    expect(eachDay('2026-03-28', 3)).toEqual(['2026-03-28', '2026-03-29', '2026-03-30'])
  })
})

describe('yesterday', () => {
  it('is the Norwegian day before, not the UTC one', () => {
    // 00:30 on 30 March in Oslo is still 29 March in UTC.
    expect(yesterday(new Date('2026-03-29T22:30:00.000Z'))).toBe('2026-03-29')
    expect(yesterday(new Date('2026-03-29T21:30:00.000Z'))).toBe('2026-03-28')
  })
})

describe('the counts', () => {
  it('counts one entity edited five times as five changes on one entity', () => {
    const rows = Array.from({ length: 5 }, () => row())
    expect(tally(rows).edited).toEqual({ changes: 5, entities: 1 })
  })

  it('counts each action on its own', () => {
    const t = tally([
      row({ action: 'created', entityId: 'Person:a' }),
      row({ action: 'edited', entityId: 'Person:a' }),
      row({ action: 'edited', entityId: 'Person:b' }),
      row({ action: 'deleted', entityId: 'Person:c' }),
    ])
    expect(t.created).toEqual({ changes: 1, entities: 1 })
    expect(t.edited).toEqual({ changes: 2, entities: 2 })
    expect(t.deleted).toEqual({ changes: 1, entities: 1 })
  })

  it('groups by kind, the busiest first, and by day with the empty days kept', () => {
    const s = summarize([
      row({ kind: 'Station', entityId: 'Station:s', at: '2026-03-27T10:00:00.000Z' }),
      row({ kind: 'Person', entityId: 'Person:a', at: '2026-03-28T22:30:00.000Z' }), // 23:30 on the 28th
      row({ kind: 'Person', entityId: 'Person:b', at: '2026-03-28T23:30:00.000Z' }), // 00:30 on the 29th
      row({ kind: 'Person', entityId: 'Person:c', at: '2026-03-29T10:00:00.000Z' }),
    ], eachDay('2026-03-27', 4))
    expect(s.byKind.map(k => k.kind)).toEqual(['Person', 'Station'])
    expect(s.byDay.map(d => d.tally.edited.changes)).toEqual([1, 1, 2, 0])
    expect(s.total.edited.changes).toBe(4)
  })
})

describe('the request', () => {
  const q = (s: string) => new URLSearchParams(s)
  const now = new Date('2026-05-11T08:00:00.000Z')

  it('defaults to yesterday, one day, no filters', () => {
    expect(parseParams(q(''), now)).toEqual({ ok: true, params: { from: '2026-05-10', days: 1 } })
  })

  it('reads a week and the filters', () => {
    expect(parseParams(q('from=2026-05-04&days=7&kind=Person&action=edited&via=bundle&actor=github:1'), now)).toEqual({
      ok: true, params: { from: '2026-05-04', days: 7, kind: 'Person', action: 'edited', via: 'bundle', actor: 'github:1' },
    })
  })

  it.each([
    ['from=2026-02-30'], ['from=yesterday'], ['days=0'], ['days=32'], ['days=1.5'], ['days=x'],
    ['from=2026-05-11'], ['from=2026-05-05&days=7'], ['action=removed'], ['via=sync'], ['kind=Person%20)%20DETACH'], [`actor=${'a'.repeat(101)}`],
  ])('refuses %s', s => {
    expect(parseParams(q(s), now).ok).toBe(false)
  })

  it('accepts the last day that is over, as one day or as the end of a week', () => {
    expect(parseParams(q('from=2026-05-10'), now).ok).toBe(true)
    expect(parseParams(q('from=2026-05-04&days=7'), now).ok).toBe(true)
  })

  it('lists the choices once per kind, person and channel, with a name for a person who has none', () => {
    expect(facetsOf([
      { kind: 'Person', actor: 'a', actorName: 'Åse', via: 'editor' },
      { kind: 'Person', actor: 'a', actorName: 'Åse', via: 'bundle' },
      { kind: 'Unit',   actor: 'b', actorName: null,  via: 'bundle' },
    ])).toEqual({
      kinds: ['Person', 'Unit'], actors: [{ id: 'a', name: 'Åse' }, { id: 'b', name: 'b' }], vias: ['bundle', 'editor'],
    })
  })
})
