/**
 * The activity report (#199), the pure part: which Norwegian calendar day a `:Change` falls on, the UTC bounds of a
 * run of days, and the counts per kind, action and day. No database here, so the day boundary, which is the part that
 * goes wrong (the DST changes make a day 23 or 25 hours long), is tested without one. docs/ACTIVITY.md.
 *
 * `at` on a `:Change` is `toISOString()`, always `YYYY-MM-DDTHH:mm:ss.sssZ`, so the bounds returned here compare
 * correctly as plain strings in Cypher.
 */

import type { ChangeAction } from './entity-facade.ts'

export const ZONE = 'Europe/Oslo'

export const ACTIONS: readonly ChangeAction[] = ['created', 'edited', 'deleted']

const dayParts = new Intl.DateTimeFormat('en-CA', { timeZone: ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** The Norwegian calendar day (`YYYY-MM-DD`) an instant falls on. */
export function osloDay(iso: string): string {
  const parts = Object.fromEntries(dayParts.formatToParts(new Date(iso)).map(p => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** `day` moved by `n` days (negative goes back). A calendar day has no zone, so this is plain date arithmetic. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Every day from `from`, `days` of them. */
export function eachDay(from: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDays(from, i))
}

/**
 * The instant Oslo's `day` begins, as a UTC ISO string. Midnight in Oslo is 22:00 or 23:00 UTC the day before
 * (CEST or CET); the one of the two that is the first instant of `day` is the answer.
 */
export function dayStart(day: string): string {
  const [y, m, d] = day.split('-').map(Number)
  const midnightUtc = Date.UTC(y, m - 1, d)
  for (const hours of [2, 1]) {
    const t = new Date(midnightUtc - hours * 3_600_000)
    if (osloDay(t.toISOString()) === day && osloDay(new Date(t.getTime() - 1).toISOString()) !== day) return t.toISOString()
  }
  throw new Error(`Not a day: ${day}`)
}

/** `[start, end)` of `days` days from `from`: the first instant of `from` up to the first instant after the last day. */
export function dayRange(from: string, days: number): { start: string; end: string } {
  return { start: dayStart(from), end: dayStart(addDays(from, days)) }
}

/** The day before the one `now` falls on, in Oslo: what the report shows first. */
export function yesterday(now: Date = new Date()): string {
  return addDays(osloDay(now.toISOString()), -1)
}

export interface ChangeRow {
  at:         string
  entityId:   string
  kind:       string
  action:     ChangeAction
  actor:      string
  actorName?: string | null
  via:        string
  summary?:   string[]
}

/** Changes counts every `:Change`; entities counts each entity once, however many times it was written that day. */
export interface Count { changes: number; entities: number }
export type Tally = Record<ChangeAction, Count>

export const emptyTally = (): Tally => ({
  created: { changes: 0, entities: 0 },
  edited:  { changes: 0, entities: 0 },
  deleted: { changes: 0, entities: 0 },
})

export function tally(rows: readonly ChangeRow[]): Tally {
  const out = emptyTally()
  const seen: Record<ChangeAction, Set<string>> = { created: new Set(), edited: new Set(), deleted: new Set() }
  for (const r of rows) {
    out[r.action].changes++
    seen[r.action].add(r.entityId)
  }
  for (const a of ACTIONS) out[a].entities = seen[a].size
  return out
}

const total = (t: Tally) => ACTIONS.reduce((n, a) => n + t[a].changes, 0)

export interface KindRow { kind: string; tally: Tally }
export interface DayRow { day: string; tally: Tally }

export interface Summary {
  /** One row per kind that has a change, the busiest first, then by name. */
  byKind: KindRow[]
  /** One row per day of `days`, empty days included, so the week reads without gaps. */
  byDay:  DayRow[]
  total:  Tally
}

/** The counts of `rows`, which are already limited to the range and the filters. `days` are the days to list. */
export function summarize(rows: readonly ChangeRow[], days: readonly string[]): Summary {
  const kinds = new Map<string, ChangeRow[]>()
  const perDay = new Map<string, ChangeRow[]>(days.map(d => [d, []]))
  for (const r of rows) {
    ;(kinds.get(r.kind) ?? kinds.set(r.kind, []).get(r.kind)!).push(r)
    perDay.get(osloDay(r.at))?.push(r)
  }
  const byKind = [...kinds].map(([kind, rs]) => ({ kind, tally: tally(rs) }))
    .sort((a, b) => total(b.tally) - total(a.tally) || a.kind.localeCompare(b.kind))
  return {
    byKind,
    byDay: days.map(day => ({ day, tally: tally(perDay.get(day) ?? []) })),
    total: tally(rows),
  }
}
