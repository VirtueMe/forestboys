/**
 * The crews of the events a transport was used in (#463), listed on its page. The same conditions as the event page
 * reads by (components/relation/eventCrew.ts): the event uses the transport and the person is among its people.
 * No imports, so the test against the local Neo4j can run the query.
 */
export const TRANSPORT_EVENT_CREW = `
  MATCH (p:Person)-[:SERVED_AS]->(a:CrewAssignment)-[:ABOARD]->(t:Transport {slug: $slug}), (a)-[:ON_EVENT]->(e)
  WHERE (e:Operation OR e:Incident) AND (e)-[:USED]->(t) AND (p)-[:PARTICIPATED_IN|INVOLVED_IN]->(e)
  RETURN e.slug AS eventSlug, p.slug AS personSlug, p.canonicalName AS personName, a.role AS role
  ORDER BY coalesce(a.order, 999), personName`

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
