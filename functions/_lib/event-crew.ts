/**
 * Event crew — who served on a transport during one Operation or Incident:
 *
 *   (:Person)-[:SERVED_AS]->(:CrewAssignment {id, role, state, sourceRef})-[:ON_EVENT]->(event)
 *                           (:CrewAssignment)-[:ABOARD]->(:Transport)
 *
 * A node, because the assignment joins three things. `role` is a Role key of the `crew` scope, or null; `order` is the
 * 1-based place in the list the editor saved. The regular
 * crew of a transport is CREW_OF (functions/api/admin/transport/[slug]/crew.ts) and is not touched here.
 *
 * Adding someone as crew also makes them one of the event's people. Removing them from the crew leaves them there.
 *
 * The editors save to the event's working copy (working-crew.ts); publishing writes it with `crewStatements`.
 */

import type { CypherStatement, Neo4jEnv } from './neo4j.ts'
import { findInvalidRole } from './role-scopes.ts'
import { findMisfitRole } from './crew-kind.ts'
import { ADMIN_EDGE } from './edge-set.ts'

export interface EventCrewInput {
  id?:         string | null
  personSlug?: string
  role?:       string | null
}

const EVENT = `(e:Operation|Incident {slug: $event})`

export interface CrewItem {
  /** The assignment is this list's already, and this person's. */
  kept:       boolean
  id:         string
  personSlug: string
  role:       string | null
  order:      number
}

/** The statements that make the graph hold `items` as the crew of one transport on one event. */
export function crewStatements(params: { event: string; transport: string }, items: CrewItem[], personEdge: string): CypherStatement[] {
  return [
    {
      statement: `
        MATCH (a:CrewAssignment)-[:ON_EVENT]->${EVENT}, (a)-[:ABOARD]->(:Transport {slug: $transport})
        WHERE NOT a.id IN $keep
        DETACH DELETE a`,
      parameters: { ...params, keep: items.flatMap(i => i.kept ? [i.id] : []) },
    },
    {
      statement: `
        UNWIND [i IN $items WHERE i.kept] AS x
        MATCH (a:CrewAssignment {id: x.id})
        // A move alone is not a review of the claim; a changed role is. state is set while the old role is still there.
        SET a.state = CASE WHEN coalesce(a.role, '') = coalesce(x.role, '') THEN a.state ELSE 'verified' END
        SET a.role = x.role, a.order = x.order`,
      parameters: { items },
    },
    {
      statement: `
        MATCH ${EVENT}-[:USED]->(t:Transport {slug: $transport})
        UNWIND [i IN $items WHERE NOT i.kept] AS x
        MATCH (p:Person {slug: x.personSlug})
        CREATE (p)-[:SERVED_AS]->(a:CrewAssignment {id: x.id, role: x.role, order: x.order, state: 'verified', sourceRef: 'admin-edit'}),
               (a)-[:ON_EVENT]->(e), (a)-[:ABOARD]->(t)`,
      parameters: { ...params, items },
    },
    {
      // No `order`: someone added here sorts after the people the editor has placed.
      statement: `
        MATCH ${EVENT}
        UNWIND $slugs AS slug
        MATCH (p:Person {slug: slug})
        MERGE (p)-[r:\`${personEdge}\`]->(e)
          ON CREATE SET r = $created`,
      parameters: { event: params.event, slugs: [...new Set(items.map(i => i.personSlug))], created: ADMIN_EDGE },
    },
  ]
}

/** Why these rows cannot be the crew of this transport: a row's shape, a repeat or a role. */
export function crewShapeError(crew: EventCrewInput[]): string | null {
  for (const c of crew) {
    if (typeof c.personSlug !== 'string' || !c.personSlug) return 'Bad personSlug'
    if (c.id !== null && c.id !== undefined && (typeof c.id !== 'string' || !c.id)) return 'Ugyldig id'
  }
  const given = crew.flatMap(c => c.id ? [c.id] : [])
  if (new Set(given).size !== given.length) return 'Samme id på to rader'
  if (new Set(crew.map(c => `${c.personSlug}\n${c.role || ''}`)).size !== crew.length) return 'Samme person med samme rolle står to ganger'
  return null
}

/** `saved`: the transport's kind where one waits in its working copy (#626). */
export async function checkRoles(env: Neo4jEnv, transportSlug: string, crew: EventCrewInput[], saved?: unknown): Promise<string | null> {
  const bad = await findInvalidRole(env, 'crew', crew.map(c => c.role))
  if (bad) return `Ukjent rolle for mannskap: ${bad}`
  return await findMisfitRole(env, transportSlug, crew.map(c => c.role), saved)
}
