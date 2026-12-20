/**
 * `PATCH /api/admin/person/:slug/<kind>-note/:target` — replace-all the note sections for one (person, target) pair:
 *
 *   (Person)-[:<noteEdge>]->(Description)-[:<aboutEdge>]->(<targetLabel>)
 *
 * Body: { sections: [{ order, content, citations?, sourcedFromId? }, ...] }; an empty list clears the note. The four endpoints
 * (membership, attendance, incident, operation) differ only in the names below. The write goes through the facade (#198): it
 * is an edit of the person, and a person or a target that is not there is a 404 that leaves the old note as it was.
 */

import { requireAdmin } from './require-admin.ts'
import { actorOf, updateEntity } from './entity-facade.ts'
import { SECTION_SOURCES, sectionRows } from './section-statements.ts'
import { parseSections } from './edge-note.ts'
import type { Neo4jEnv } from './neo4j.ts'

export interface PersonNoteKind {
  noteEdge:    string
  aboutEdge:   string
  targetLabel: string
  /** `membership` → the id `desc:membership:<person>:<target>:<order>`. */
  idKind:      string
  /** The route parameter holding the target's slug. */
  param:       string
}

interface Env extends Neo4jEnv { SESSION_SECRET: string }

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })

export const personNoteHandler = (kind: PersonNoteKind): PagesFunction<Env> => async ({ request, env, params }) => {
  const guard = await requireAdmin(request, env)
  if (guard instanceof Response) return guard

  const personSlug = String(params.slug)
  const target     = String(params[kind.param])
  const body = await request.json().catch(() => null)
  if (!body) return json({ error: 'Invalid JSON' }, 400)
  const sections = parseSections(body)
  if (typeof sections === 'string') return json({ error: sections }, 400)

  const parameters = { personSlug, target }
  // DETACH: the note may CITE / be SOURCED_FROM Sources, and a plain DELETE of `d` fails while those edges exist.
  const extra = [{
    statement:  `MATCH (:Person {slug: $personSlug})-[:${kind.noteEdge}]->(d:Description)-[:${kind.aboutEdge}]->(:\`${kind.targetLabel}\` {slug: $target}) DETACH DELETE d`,
    parameters,
  }, ...(sections.length ? [{
    statement: `
      MATCH (p:Person {slug: $personSlug})
      MATCH (t:\`${kind.targetLabel}\` {slug: $target})
      UNWIND $sections AS s
      CREATE (p)-[:${kind.noteEdge}]->(d:Description { id: s.id, order: s.order, content: s.content })
      CREATE (d)-[:${kind.aboutEdge}]->(t)${SECTION_SOURCES}
      RETURN count(d) AS n`,
    guard: true,
    parameters: { ...parameters, sections: sectionRows(`desc:${kind.idKind}:${personSlug}:${target}`, sections) },
  }] : [])]

  try {
    const res = await updateEntity(env, {
      labels: ['Person'], slug: personSlug, actor: actorOf(guard), via: 'editor', summary: [`note:${kind.noteEdge}`], extra,
    })
    if (res === 'missing') return json({ error: `Finnes ikke: person ${personSlug} eller ${kind.targetLabel} ${target}` }, 404)
    return json({ ok: true, count: sections.length })
  } catch (e) {
    return json({ error: (e as Error).message }, 502)
  }
}
