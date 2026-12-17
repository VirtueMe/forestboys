/** The crews of the events a transport was used in (#463), listed on its page: the query is `transport.eventCrew` on the server. */
export interface TransportEventCrewRow {
  eventSlug:  string
  personSlug: string
  personName: string
  role:       string | null
}

/** Each event's crew rows, in the order they came. */
export function crewByEvent(rows: readonly TransportEventCrewRow[]): Map<string, TransportEventCrewRow[]> {
  const out = new Map<string, TransportEventCrewRow[]>()
  for (const r of rows) out.set(r.eventSlug, [...(out.get(r.eventSlug) ?? []), r])
  return out
}
